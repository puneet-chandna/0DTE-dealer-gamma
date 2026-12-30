"""The single server behind the installed app."""

import contextlib
import json
import os
import socket
import subprocess
import sys
import threading
import urllib.error
import urllib.request
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path

import pytest

from app import local

BACKEND_DIR = Path(__file__).resolve().parents[1]


def _get(address: str, host: str | None = None) -> tuple[int, str]:
    request = urllib.request.Request(address, headers={"Host": host} if host else {})
    try:
        with urllib.request.urlopen(request, timeout=10) as response:
            return response.status, response.read().decode()
    except urllib.error.HTTPError as error:
        return error.code, error.read().decode()


def _ask(address: str) -> None:
    with contextlib.suppress(OSError):
        _get(address)


@pytest.mark.parametrize(
    ("platform", "expected"),
    [
        ("linux", ".local/share/rehedge"),
        ("darwin", "Library/Application Support/rehedge"),
        ("win32", "AppData/Local/rehedge"),
    ],
)
def test_data_folder_follows_the_system(monkeypatch, tmp_path, platform, expected):
    monkeypatch.setattr(local.sys, "platform", platform)
    monkeypatch.setattr(local.Path, "home", lambda: tmp_path)
    monkeypatch.delenv("XDG_DATA_HOME", raising=False)
    monkeypatch.delenv("LOCALAPPDATA", raising=False)
    assert local.default_data_dir() == tmp_path / expected


def test_a_taken_port_falls_back_to_a_free_one():
    with socket.socket() as taken:
        taken.bind((local.HOST, 0))
        taken.listen()
        port = taken.getsockname()[1]
        with local.open_socket(port) as listener:
            assert listener.getsockname()[1] != port


def test_two_copies_starting_together_get_different_ports():
    with local.open_socket(0) as first:
        port = first.getsockname()[1]
        with local.open_socket(port) as second:
            assert second.getsockname()[1] != port


def test_a_silent_copy_is_reported_instead_of_joined(tmp_path):
    with local.own(tmp_path):
        assert local.own(tmp_path) is None
        (tmp_path / local.ADDRESS_NAME).write_text("http://127.0.0.1:9")
        with pytest.raises(SystemExit, match="is not ready"):
            local.own_or_join(tmp_path, timeout=0)


def test_a_running_copy_is_found_behind_a_proxy(monkeypatch, tmp_path):
    class Health(BaseHTTPRequestHandler):
        def do_GET(self):  # noqa: N802
            self.send_response(200)
            self.end_headers()
            self.wfile.write(json.dumps({"app": local.APP_ID}).encode())

        def log_message(self, *_):
            pass

    monkeypatch.setenv("http_proxy", "http://127.0.0.1:9")
    monkeypatch.delenv("no_proxy", raising=False)
    monkeypatch.delenv("NO_PROXY", raising=False)
    with HTTPServer((local.HOST, 0), Health) as server:
        threading.Thread(target=server.handle_request, daemon=True).start()
        address = f"http://{local.HOST}:{server.server_port}"
        (tmp_path / local.ADDRESS_NAME).write_text(address)
        assert local.answering_address(tmp_path) == address


def test_serves_the_page_and_the_data_then_stops_with_its_parent(tmp_path):
    web = tmp_path / "web"
    (web / "dashboard").mkdir(parents=True)
    (web / "dashboard" / "index.html").write_text("the page")
    # Characters that mean something in a URL. Windows does not allow ? in a name.
    data = tmp_path / ("100% mine #1" if sys.platform == "win32" else "100% mine? #1")
    program = (
        "import sys; from pathlib import Path; from app import local; "
        f"local.web_dir = lambda: Path({str(web)!r}); local.main(sys.argv[1:])"
    )
    command = [sys.executable, "-c", program, "--with-parent", "--data-dir", str(data)]
    market = socket.create_server((local.HOST, 0))  # Market data that never answers.
    environment = {**os.environ, "HTTPS_PROXY": f"http://{local.HOST}:{market.getsockname()[1]}"}

    with market, subprocess.Popen(
        [*command, "--port", "0"],
        cwd=BACKEND_DIR,
        env=environment,
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
        text=True,
    ) as server:
        try:
            address = next(line for line in server.stdout if line.startswith("Ready at")).split()[-1]

            assert _get(f"{address}/dashboard/") == (200, "the page")
            status, health = _get(f"{address}/health")
            assert status == 200 and json.loads(health)["app"] == local.APP_ID
            assert _get(f"{address}/api/data/providers")[0] == 200
            assert _get(f"{address}/health", host="evil.example")[0] == 400
            assert (data / "captures.db").exists()

            second = subprocess.run(
                # A different port must not start a second recorder on the same captures.
                [*command, "--port", "0", "--no-open"],
                cwd=BACKEND_DIR,
                env=environment,
                capture_output=True,
                text=True,
                timeout=60,
            )
            assert second.stdout.strip() == f"Already running at {address}"

            # Closing must not wait for data that is still on its way.
            threading.Thread(target=_ask, args=(f"{address}/api/data/spot-price",), daemon=True).start()
            market.settimeout(20)
            connection, _ = market.accept()
            with connection:
                assert _get(f"{address}/health")[0] == 200
                server.stdin.close()
                assert server.wait(timeout=8) == 0
            assert not (data / local.ADDRESS_NAME).exists()
            with local.own(data) as released:
                assert released
        finally:
            server.kill()
