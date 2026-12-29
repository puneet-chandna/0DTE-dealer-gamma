# Bundles the server with its own Python, so the desktop app needs nothing else installed.
from pathlib import Path

from PyInstaller.utils.hooks import collect_data_files, collect_submodules

ROOT = Path(SPECPATH).parent
BACKEND = ROOT / "backend"
# Numba stores what it compiles beside a file's timestamp, so these must stay real files.
ON_DISK = ["vectorbt", "pandas_ta", "app"]

analysis = Analysis(
    [str(Path(SPECPATH) / "server.py")],
    pathex=[str(BACKEND)],
    datas=[
        (str(ROOT / "frontend" / "out"), "app/web"),
        (str(BACKEND / "alembic" / "env.py"), "app/migrations"),
        (str(BACKEND / "alembic" / "versions" / "*.py"), "app/migrations/versions"),
        (str(ROOT / "LICENSE"), "."),
        (str(ROOT / "NOTICE"), "."),
        *collect_data_files("vectorbt"),
        *collect_data_files("plotly", includes=["package_data/**/*.json", "validators/**/*.json"]),
    ],
    hiddenimports=[
        "aiosqlite",
        "logging.config",
        *collect_submodules("app"),
        *collect_submodules("vectorbt"),
        *collect_submodules("pandas_ta"),
        *collect_submodules("uvicorn"),
    ],
    excludes=["tkinter", "pytest", "PyQt5", "PySide6"],
    module_collection_mode={name: "py" for name in ON_DISK},
)
bundle = PYZ(analysis.pure)
program = EXE(bundle, analysis.scripts, exclude_binaries=True, name="rehedge-server", console=True)
COLLECT(program, analysis.binaries, analysis.datas, name="server")
