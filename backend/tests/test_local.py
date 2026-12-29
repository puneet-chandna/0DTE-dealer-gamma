"""The single server behind the installed app."""

import json
import os
import socket
import subprocess
import sys
import urllib.error
import urllib.request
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


@pytest.mark.parametrize(
    ("platform", "expected"),
    [
        ("linux", ".local/share/0dte-research"),
        ("darwin", "Library/Application Support/0dte-research"),
        ("win32", "AppData/Local/0dte-research"),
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


def test_serves_the_page_and_the_data_then_stops_with_its_parent(tmp_path):
    web = tmp_path / "web"
    (web / "dashboard").mkdir(parents=True)
    (web / "dashboard" / "index.html").write_text("the page")
    data = tmp_path / "data"
    program = (
        "import sys; from pathlib import Path; from app import local; "
        f"local.web_dir = lambda: Path({str(web)!r}); local.main(sys.argv[1:])"
    )
    command = [sys.executable, "-c", program, "--with-parent", "--data-dir", str(data)]
    environment = {**os.environ, "HTTPS_PROXY": "http://127.0.0.1:9"}  # No market data from here.

    with subprocess.Popen(
        [*command, "--port", "0"],
        cwd=BACKEND_DIR,
        env=environment,
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
        text=True,
    ) as server:
        try:
            address = next(line for line in server.stdout if line.startswith("Ready at")).split()[-1]
            port = address.rsplit(":", 1)[1]

            assert _get(f"{address}/dashboard/") == (200, "the page")
            status, health = _get(f"{address}/health")
            assert status == 200 and json.loads(health)["app"] == local.APP_ID
            assert _get(f"{address}/api/data/providers")[0] == 200
            assert _get(f"{address}/health", host="evil.example")[0] == 400
            assert (data / "captures.db").exists()

            second = subprocess.run(
                [*command, "--port", port, "--no-open"],
                cwd=BACKEND_DIR,
                env=environment,
                capture_output=True,
                text=True,
                timeout=60,
            )
            assert second.stdout.strip() == f"Already running at {address}"

            server.stdin.close()
            assert server.wait(timeout=20) == 0
        finally:
            server.kill()
