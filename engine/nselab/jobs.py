"""Tiny background job runner for downloads and backtests (single local user)."""
from __future__ import annotations

import datetime as dt
import threading
import traceback
import uuid
from concurrent.futures import ThreadPoolExecutor

_pool = ThreadPoolExecutor(max_workers=2)
_jobs: dict[str, dict] = {}
_lock = threading.Lock()


def submit(kind: str, fn, *args, label: str = "", **kwargs) -> str:
    jid = uuid.uuid4().hex[:10]
    job = {"id": jid, "kind": kind, "label": label, "status": "queued", "progress": 0.0, "message": "",
           "result": None, "error": None, "created": dt.datetime.now().isoformat(timespec="seconds")}
    with _lock:
        _jobs[jid] = job

    def progress(i, n, msg=""):
        job["progress"] = round(i / max(n, 1), 3)
        job["message"] = str(msg)

    def run():
        job["status"] = "running"
        try:
            job["result"] = fn(*args, progress=progress, **kwargs)
            job["status"], job["progress"] = "done", 1.0
        except Exception as e:  # surfaced to the UI
            job["status"], job["error"] = "error", str(e)
            traceback.print_exc()

    _pool.submit(run)
    return jid


def get(jid: str) -> dict | None:
    return _jobs.get(jid)


def recent(n: int = 20) -> list[dict]:
    return sorted(_jobs.values(), key=lambda j: j["created"], reverse=True)[:n]
