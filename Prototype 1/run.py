"""Convenience launcher for CivicLoop v1 Web Dashboard & Mobile Share-Companion PWA."""

from __future__ import annotations

import os
import sys
from pathlib import Path

import uvicorn

ROOT_DIR = Path(__file__).resolve().parent
if str(ROOT_DIR) not in sys.path:
    sys.path.insert(0, str(ROOT_DIR))


def main() -> None:
    host = os.environ.get("CIVICLOOP_HOST", "127.0.0.1")
    port = int(os.environ.get("CIVICLOOP_PORT", "8000"))
    print(f"Starting CivicLoop v1 at http://{host}:{port}  (Mobile PWA at http://{host}:{port}/mobile)")
    uvicorn.run("backend.main:app", host=host, port=port, reload=False)


if __name__ == "__main__":
    main()
