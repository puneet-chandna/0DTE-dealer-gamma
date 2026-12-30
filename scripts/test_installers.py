"""Tests the installers in a real terminal, the way people meet them.

  python3 scripts/test_installers.py looks
      Which picture each kind of terminal gets. Linux and macOS.
  python3 scripts/test_installers.py record FILE.cast install|update [NAME=VALUE ...] -- command ...
      Runs an installer in a pseudo terminal, keeps the recording, and fails unless it drew that picture
      from start to end. On Windows it needs `pip install pywinpty`. Play it with `asciinema play FILE.cast`.
"""

import codecs
import json
import os
import re
import select
import signal
import subprocess
import sys
import tempfile
import threading
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
FULL, FEW = 16777216, 256

# name, rows by columns, what the terminal sets, what we expect: pixels in a cell and colours, or None for plain lines.
LOOKS = [
    ("Terminal.app before macOS 26", "24x80", {"TERM": "xterm-256color", "TERM_PROGRAM": "Apple_Terminal", "TERM_PROGRAM_VERSION": "455.1", "LANG": "en_US.UTF-8"}, (2, FEW)),
    ("Terminal.app in macOS 26", "24x80", {"TERM": "xterm-256color", "TERM_PROGRAM": "Apple_Terminal", "TERM_PROGRAM_VERSION": "470", "LANG": "en_US.UTF-8"}, (2, FULL)),
    ("iTerm2", "25x80", {"TERM": "xterm-256color", "TERM_PROGRAM": "iTerm.app", "COLORTERM": "truecolor", "LANG": "en_US.UTF-8"}, (2, FULL)),
    ("iTerm2 over ssh", "25x80", {"TERM": "xterm-256color", "LC_TERMINAL": "iTerm2"}, (2, FULL)),
    ("Ghostty", "24x80", {"TERM": "xterm-ghostty", "TERM_PROGRAM": "ghostty", "COLORTERM": "truecolor"}, (2, FULL)),
    ("Ghostty over ssh", "24x80", {"TERM": "xterm-ghostty", "LANG": "C"}, (2, FULL)),
    ("cmux started from the Dock", "50x90", {"TERM": "xterm-ghostty", "TERM_PROGRAM": "ghostty", "COLORTERM": "truecolor"}, (2, FULL)),
    ("Warp", "40x120", {"TERM": "xterm-256color", "TERM_PROGRAM": "WarpTerminal", "COLORTERM": "truecolor"}, (2, FULL)),
    ("VS Code, a low panel", "10x100", {"TERM": "xterm-256color", "TERM_PROGRAM": "vscode", "COLORTERM": "truecolor", "LANG": "en_US.UTF-8"}, (2, FULL)),
    ("kitty", "24x80", {"TERM": "xterm-kitty", "COLORTERM": "truecolor", "LANG": "en_GB.UTF-8"}, (2, FULL)),
    ("WezTerm", "24x80", {"TERM": "xterm-256color", "TERM_PROGRAM": "WezTerm", "COLORTERM": "truecolor"}, (2, FULL)),
    ("Alacritty", "24x80", {"TERM": "alacritty", "COLORTERM": "truecolor"}, (2, FULL)),
    ("GNOME Terminal in Indian English", "24x80", {"TERM": "xterm-256color", "COLORTERM": "truecolor", "VTE_VERSION": "8400", "LANG": "en_IN"}, (2, FULL)),
    ("WSL in Windows Terminal", "30x120", {"TERM": "xterm-256color", "WT_SESSION": "1", "LANG": "C.UTF-8"}, (2, FULL)),
    ("ssh with LANG=C", "24x80", {"TERM": "xterm-256color", "LANG": "C"}, (2, FEW)),
    ("no LANG", "24x80", {"TERM": "xterm-256color"}, (2, FEW)),
    ("ssh from a Mac", "24x80", {"TERM": "xterm-256color", "LC_CTYPE": "UTF-8"}, (2, FEW)),
    ("a Latin-1 terminal", "24x80", {"TERM": "xterm-256color", "LANG": "de_DE.ISO-8859-1"}, (1, FEW)),
    ("a Chinese GBK terminal", "24x80", {"TERM": "xterm-256color", "LC_ALL": "zh_CN.GBK", "LANG": "en_US.UTF-8"}, (1, FEW)),
    ("tmux", "24x80", {"TERM": "tmux-256color", "TMUX": "1", "TERM_PROGRAM": "tmux", "tmux": "1 256,RGB,title"}, (2, FULL)),
    ("tmux in a terminal with 256 colours", "24x80", {"TERM": "tmux-256color", "TMUX": "1", "COLORTERM": "truecolor", "tmux": "1 256,title"}, (2, FEW)),
    ("tmux that thinks it cannot show UTF-8", "24x80", {"TERM": "tmux-256color", "TMUX": "1", "LANG": "en_IN", "tmux": "0 256,RGB"}, (1, FULL)),
    ("an old tmux that says nothing", "24x80", {"TERM": "screen-256color", "TMUX": "1", "COLORTERM": "truecolor", "tmux": ""}, (2, FULL)),
    ("screen without UTF-8", "24x80", {"TERM": "screen.xterm-256color", "STY": "1", "COLORTERM": "truecolor", "LC_ALL": "C"}, (1, FEW)),
    ("the smallest picture", "8x40", {"TERM": "xterm-256color"}, (2, FEW)),
    ("a terminal that does not know its size", "0x0", {"TERM": "xterm-256color"}, (2, FEW)),
    ("too small", "7x80", {"TERM": "xterm-256color"}, None),
    ("the Linux console", "25x80", {"TERM": "linux", "LANG": "en_US.UTF-8"}, None),
    ("vt220", "24x80", {"TERM": "vt220"}, None),
    ("dumb", "24x80", {"TERM": "dumb"}, None),
    ("no TERM", "24x80", {}, None),
    ("NO_COLOR", "24x80", {"TERM": "xterm-256color", "COLORTERM": "truecolor", "NO_COLOR": "1"}, None),
    ("CI", "24x80", {"TERM": "xterm-256color", "CI": "true"}, None),
    ("piped", None, {"TERM": "xterm-256color", "COLORTERM": "truecolor"}, None),
]


def run_in_terminal(command, size, env, limit=240):
    """Runs a command in a pseudo terminal. Returns its exit code and what it printed, with the times."""
    rows, columns = map(int, size.split("x"))
    start = time.time()
    events = []
    if os.name == "nt":
        from winpty import PtyProcess  # Windows' own pseudo console, the one Windows Terminal uses.

        process = PtyProcess.spawn(command, dimensions=(rows, columns), env=env)

        def read():
            while True:
                try:
                    events.append((time.time() - start, process.read(65536)))
                except EOFError:
                    return

        reader = threading.Thread(target=read, daemon=True)
        reader.start()
        while reader.is_alive() and process.isalive() and time.time() - start < limit:
            reader.join(0.2)
        if process.isalive():
            process.terminate(force=True)
            return "nothing, because it took too long", events
        reader.join(2)
        return process.exitstatus, events

    import fcntl
    import pty
    import struct
    import termios

    child, terminal = pty.fork()
    if child == 0:
        fcntl.ioctl(1, termios.TIOCSWINSZ, struct.pack("HHHH", rows, columns, 0, 0))
        os.execvpe(command[0], command, env)
    text = codecs.getincrementaldecoder("utf-8")("replace")
    while True:
        left = start + limit - time.time()
        if left <= 0 or not select.select([terminal], [], [], left)[0]:
            os.killpg(child, signal.SIGKILL)
            os.waitpid(child, 0)
            return "nothing, because it took too long", events
        try:
            data = os.read(terminal, 65536)
        except OSError:  # Linux says it this way when the last program has gone.
            break
        if not data:
            break
        events.append((time.time() - start, text.decode(data)))
    os.close(terminal)
    return os.waitstatus_to_exitcode(os.waitpid(child, 0)[1]), events


def looks():
    script = (HERE / "install.sh").read_text()
    assert script.endswith('\nmain "$@"\n')
    script = script.removesuffix('main "$@"\n') + "look\n[ $columns = 0 ] && echo plain || echo $dots $colours\n"
    wrong = 0
    with tempfile.TemporaryDirectory() as folder:
        Path(folder, "look.sh").write_text(script)
        tmux = Path(folder, "tmux")
        for name, size, env, expected in LOOKS:
            env = dict(env)
            tmux.write_text(f"#!/bin/sh\necho '{env.pop('tmux', '')}'\n")
            tmux.chmod(0o755)
            env["PATH"] = f"{folder}:{os.environ['PATH']}"
            command = ["sh", f"{folder}/look.sh"]
            if size:
                got = "".join(text for _, text in run_in_terminal(command, size, env)[1]).strip()
            else:
                got = subprocess.run(command, env=env, capture_output=True, text=True).stdout.strip()
            right = got == (f"{expected[0]} {expected[1]}" if expected else "plain")
            wrong += not right
            print(f"{'ok   ' if right else 'WRONG'} {name}: {got}")
    return wrong


def record(file, picture, options, command):
    env = {name: value for name, value in os.environ.items() if name not in ("CI", "NO_COLOR", "LANG", "LC_ALL", "LC_CTYPE")}
    env.update({"TERM": "xterm-256color", "COLORTERM": "truecolor"} if os.name != "nt" else {})
    env.update(option.split("=", 1) for option in options)
    size = env.pop("SIZE", "30x110")
    code, events = run_in_terminal(command, size, env)
    rows, columns = map(int, size.split("x"))
    with open(file, "w", encoding="utf-8") as cast:
        cast.write(json.dumps({"version": 2, "width": columns, "height": rows}) + "\n")
        cast.writelines(json.dumps([round(when, 3), "o", text]) + "\n" for when, text in events)

    seen = "".join(text for _, text in events)
    colours = len(set(re.findall(r"[34]8;[25];[\d;]+", seen)))
    problems = []
    if code != 0:
        problems.append(f"it ended with {code}")
    if seen.count("\u2580") < 1000 or colours < 40:
        problems.append(f"no picture was drawn, only {seen.count(chr(0x2580))} half blocks in {colours} colours")
    if re.search(r"Downloading rehedge-|> Downloading|> Setting up", seen):
        problems.append("it fell back to plain lines")
    if ("4:00 PM" in seen, "Updating from" in seen) != (picture == "install", picture == "update"):
        problems.append(f"it did not draw the picture of an {picture}")
    if not re.search(r"Rehedge \S+ is installed\." if picture == "install" else r"Updated Rehedge \S+ to \S+\.", seen):
        problems.append("it did not say that it finished")
    if seen.rfind("\x1b[?25h") < seen.rfind("\x1b[?25l"):
        problems.append("it left the cursor hidden")
    frames = [when for when, text in events if "\u2580" in text]
    print(f"{file}: {events[-1][0]:.0f} s, {len(seen) // 1024} KB, {colours} colours, drawing for {frames[-1] - frames[0]:.0f} s" if frames else f"{file}: nothing drawn")
    if problems:
        print(re.sub(r"\x1b\[[\d;?]*[A-Za-z]|\x1b[78]", "", seen)[-3000:])
    for problem in problems:
        print(f"WRONG {problem}")
    return len(problems)


if __name__ == "__main__":
    if sys.argv[1:] == ["looks"]:
        sys.exit(bool(looks()))
    split = sys.argv.index("--")
    sys.exit(bool(record(sys.argv[2], sys.argv[3], sys.argv[4:split], sys.argv[split + 1 :])))
