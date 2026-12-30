"""Run the whole app on this computer: one server for the page and its data.

The `rehedge` command and the desktop app both start here.
"""

from __future__ import annotations

import argparse
import contextlib
import json
import logging
import os
import socket
import sys
import threading
import time
import urllib.request
import webbrowser
from logging.handlers import RotatingFileHandler
from pathlib import Path
from typing import IO

from app.version import APP_ID, APP_VERSION

HOST = "127.0.0.1"
DEFAULT_PORT = 8733
LOG_NAME = "rehedge.log"
DATABASE_NAME = "captures.db"
LOCK_NAME = "server.lock"
ADDRESS_NAME = "server.address"
PACKAGE_DIR = Path(__file__).resolve().parent


def default_data_dir() -> Path:
    """Where captures and settings live, following each system's own convention."""
    if sys.platform == "win32":
        base = Path(os.environ.get("LOCALAPPDATA") or Path.home() / "AppData" / "Local")
    elif sys.platform == "darwin":
        base = Path.home() / "Library" / "Application Support"
    else:
        base = Path(os.environ.get("XDG_DATA_HOME") or Path.home() / ".local" / "share")
    return base / APP_ID


def _first_existing(*candidates: Path) -> Path:
    for candidate in candidates:
        if candidate.exists():
            return candidate
    raise SystemExit(f"This install is incomplete: {candidates[0]} is missing. Install it again.")


def web_dir() -> Path:
    """The built page: packaged beside the code, or fresh from a source checkout."""
    return _first_existing(PACKAGE_DIR / "web", PACKAGE_DIR.parents[1] / "frontend" / "out")


def migrations_dir() -> Path:
    return _first_existing(PACKAGE_DIR / "migrations", PACKAGE_DIR.parent / "alembic")


def own(data_dir: Path) -> IO[bytes] | None:
    """Claim the data folder, or None while another copy has it.

    The system releases the claim when the process ends, even after a crash.
    """
    lock = (data_dir / LOCK_NAME).open("a+b")
    try:
        if sys.platform == "win32":
            import msvcrt

            lock.seek(0)
            msvcrt.locking(lock.fileno(), msvcrt.LK_NBLCK, 1)
        else:
            import fcntl

            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except OSError:
        lock.close()
        return None
    return lock


def answering_address(data_dir: Path) -> str | None:
    """Where the copy that has this data folder can be reached, once it is ready."""
    try:
        address = (data_dir / ADDRESS_NAME).read_text().strip()
        # A proxy meant for the internet can't reach this computer's own address.
        direct = urllib.request.build_opener(urllib.request.ProxyHandler({}))
        with direct.open(f"{address}/health", timeout=2) as response:
            return address if json.load(response).get("app") == APP_ID else None
    except (OSError, ValueError, AttributeError):
        return None


def own_or_join(data_dir: Path, timeout: float = 120) -> IO[bytes] | str:
    """Claim the data folder, or give the address of the copy already using it.

    Two servers on one folder would both record captures into the same database.
    """
    deadline = time.monotonic() + timeout
    while True:
        if lock := own(data_dir):
            (data_dir / ADDRESS_NAME).unlink(missing_ok=True)
            return lock
        if address := answering_address(data_dir):
            return address
        if time.monotonic() > deadline:
            raise SystemExit(f"Another copy is using {data_dir} but is not ready. Wait for it, or close it.")
        time.sleep(0.5)


def open_socket(port: int) -> socket.socket:
    """Hold the port, or any free one when another program has it."""
    for candidate in (port, 0):
        listener = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
        if sys.platform != "win32":
            listener.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        try:
            listener.bind((HOST, candidate))
            listener.listen()  # Until this, another copy starting now could take the same port.
        except OSError:
            listener.close()
            continue
        return listener
    raise SystemExit("No free port on this computer.")


def configure(data_dir: Path) -> None:
    """Point the server at this user's files. Must run before app.main is imported."""
    os.chdir(data_dir)  # An optional .env here holds provider keys.
    os.environ.setdefault("ENVIRONMENT", "local")
    os.environ.setdefault("DEBUG", "false")
    # Relative to the data folder, whose own name could hold characters that mean something in a URL.
    os.environ["DATABASE_URL"] = f"sqlite+aiosqlite:///{DATABASE_NAME}"
    os.environ["WEB_DIR"] = str(web_dir())
    os.environ.setdefault("NUMBA_CACHE_DIR", str(data_dir / "cache"))
    logging.basicConfig(
        level=logging.INFO,
        format="%(asctime)s - %(name)s - %(levelname)s - %(message)s",
        handlers=[
            RotatingFileHandler(
                data_dir / LOG_NAME, maxBytes=2_000_000, backupCount=2, encoding="utf-8"
            )
        ],
    )


def migrate() -> None:
    from alembic import command
    from alembic.config import Config

    config = Config()
    config.set_main_option("script_location", str(migrations_dir()).replace("%", "%%"))
    command.upgrade(config, "head")


def leave_soon(data_dir: Path) -> None:
    """Market data can take half a minute to answer. Once asked to stop, nobody needs it."""

    def leave() -> None:
        (data_dir / ADDRESS_NAME).unlink(missing_ok=True)
        os._exit(0)

    limit = threading.Timer(3, leave)
    limit.daemon = True
    limit.start()


def stop_with_parent(server, data_dir: Path) -> None:
    """Stop when the program that started this one goes away, even if it crashed."""

    def wait() -> None:
        while sys.stdin.buffer.read(1):
            pass
        leave_soon(data_dir)
        server.should_exit = True

    threading.Thread(target=wait, daemon=True).start()


def _styled(code: str, text: str) -> str:
    """Colour for people at a terminal. Programs that read this output get plain text."""
    plain = not sys.stdout.isatty() or "NO_COLOR" in os.environ or sys.platform == "win32"
    return text if plain else f"\033[{code}m{text}\033[0m"


def main(argv: list[str] | None = None) -> None:
    parser = argparse.ArgumentParser(
        prog="rehedge", description="Rehedge: dealer gamma for same-day options."
    )
    parser.add_argument("--port", type=int, default=DEFAULT_PORT, help="default: %(default)s")
    parser.add_argument("--no-open", action="store_true", help="do not open the browser")
    parser.add_argument("--data-dir", type=Path, default=default_data_dir(), help="default: %(default)s")
    parser.add_argument("--with-parent", action="store_true", help=argparse.SUPPRESS)
    parser.add_argument("--version", action="version", version=APP_VERSION)
    options = parser.parse_args(argv)

    data_dir = options.data_dir.expanduser().resolve()
    data_dir.mkdir(parents=True, exist_ok=True)
    claim = own_or_join(data_dir)
    if isinstance(claim, str):
        print(f"Already running at {_styled('1', claim)}", flush=True)
        if not options.no_open:
            webbrowser.open(claim)
        return

    first = "" if (data_dir / DATABASE_NAME).exists() else ". The first start can take a minute"
    print(f"Starting {_styled('1', 'Rehedge')}{first}", flush=True)
    configure(data_dir)
    migrate()

    import uvicorn

    from app.main import app

    listener = open_socket(options.port)
    address = f"http://{HOST}:{listener.getsockname()[1]}"

    class Server(uvicorn.Server):
        async def startup(self, sockets=None) -> None:
            await super().startup(sockets=sockets)
            (data_dir / ADDRESS_NAME).write_text(address)
            print(f"Ready at {_styled('1;33', address)}", flush=True)
            if options.with_parent:
                return
            print(_styled("2", f"Captures, settings and the log are in {data_dir}"), flush=True)
            print(_styled("2", "Press Ctrl+C to stop."), flush=True)
            if not options.no_open:
                webbrowser.open(address)

        def handle_exit(self, sig, frame) -> None:
            leave_soon(data_dir)
            super().handle_exit(sig, frame)

    server = Server(
        uvicorn.Config(app, log_config=None, access_log=False, timeout_graceful_shutdown=1)
    )
    if options.with_parent:
        stop_with_parent(server, data_dir)
    with claim:
        with contextlib.suppress(KeyboardInterrupt):  # Ctrl+C is how people stop it.
            server.run(sockets=[listener])
        (data_dir / ADDRESS_NAME).unlink(missing_ok=True)


if __name__ == "__main__":
    main()
