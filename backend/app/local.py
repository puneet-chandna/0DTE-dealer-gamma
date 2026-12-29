"""Run the whole app on this computer: one server for the page and its data.

The `odte` command and the desktop app both start here.
"""

from __future__ import annotations

import argparse
import json
import logging
import os
import socket
import sys
import threading
import urllib.request
import webbrowser
from logging.handlers import RotatingFileHandler
from pathlib import Path

from app.version import APP_ID, APP_VERSION

HOST = "127.0.0.1"
DEFAULT_PORT = 8733
LOG_NAME = "odte.log"
DATABASE_NAME = "captures.db"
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


def running_app(port: int) -> bool:
    """Whether this app, and not some other program, already answers on the port."""
    try:
        with urllib.request.urlopen(f"http://{HOST}:{port}/health", timeout=2) as response:
            return json.load(response).get("app") == APP_ID
    except (OSError, ValueError, AttributeError):
        return False


def open_socket(port: int) -> socket.socket:
    """Hold the port, or any free one when another program has it."""
    for candidate in (port, 0):
        listener = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
        if sys.platform != "win32":
            listener.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        try:
            listener.bind((HOST, candidate))
        except OSError:
            listener.close()
            continue
        return listener
    raise SystemExit("No free port on this computer.")


def configure(data_dir: Path) -> None:
    """Point the server at this user's files. Must run before app.main is imported."""
    data_dir.mkdir(parents=True, exist_ok=True)
    os.chdir(data_dir)  # An optional .env here holds provider keys.
    os.environ.setdefault("ENVIRONMENT", "local")
    os.environ.setdefault("DEBUG", "false")
    os.environ["DATABASE_URL"] = f"sqlite+aiosqlite:///{(data_dir / DATABASE_NAME).as_posix()}"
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


def stop_with_parent(server) -> None:
    """Stop when the program that started this one goes away, even if it crashed."""

    def wait() -> None:
        while sys.stdin.buffer.read(1):
            pass
        server.should_exit = True

    threading.Thread(target=wait, daemon=True).start()


def main(argv: list[str] | None = None) -> None:
    parser = argparse.ArgumentParser(
        prog="odte", description="0DTE Research: dealer gamma for same-day options."
    )
    parser.add_argument("--port", type=int, default=DEFAULT_PORT, help="default: %(default)s")
    parser.add_argument("--no-open", action="store_true", help="do not open the browser")
    parser.add_argument("--data-dir", type=Path, default=default_data_dir(), help="default: %(default)s")
    parser.add_argument("--with-parent", action="store_true", help=argparse.SUPPRESS)
    parser.add_argument("--version", action="version", version=APP_VERSION)
    options = parser.parse_args(argv)

    address = f"http://{HOST}:{options.port}"
    if running_app(options.port):
        print(f"Already running at {address}", flush=True)
        if not options.no_open:
            webbrowser.open(address)
        return

    data_dir = options.data_dir.expanduser().resolve()
    first = "" if (data_dir / DATABASE_NAME).exists() else ". The first start can take a minute"
    print(f"Starting 0DTE Research{first}", flush=True)
    configure(data_dir)
    migrate()

    import uvicorn

    from app.main import app

    listener = open_socket(options.port)
    address = f"http://{HOST}:{listener.getsockname()[1]}"

    class Server(uvicorn.Server):
        async def startup(self, sockets=None) -> None:
            await super().startup(sockets=sockets)
            print(f"Ready at {address}", flush=True)
            if options.with_parent:
                return
            print(f"Captures, settings and the log are in {data_dir}", flush=True)
            print("Press Ctrl+C to stop.", flush=True)
            if not options.no_open:
                webbrowser.open(address)

    server = Server(uvicorn.Config(app, log_config=None, access_log=False))
    if options.with_parent:
        stop_with_parent(server)
    server.run(sockets=[listener])


if __name__ == "__main__":
    main()
