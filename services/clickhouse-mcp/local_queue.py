"""One queue for the local model: semantic and metadata draft jobs run one at a time, later requests wait in order.

Every admin sees the same queue (Admin Panel → Antrean model). Bulk row labelling from chat and the OpenMetadata
draft worker stay outside it (a chat user never waits behind an hours-long draft job; the worker is another
container); the page lists them beside the queue.
ponytail: the queue lives in process memory like the job state; an MCP restart drops waiting entries (saved drafts
stay). Persist it in kai-metadata if restarts during long queues become a problem.
"""

import asyncio
import logging
import uuid
from collections import deque
from datetime import datetime, timezone

from starlette.responses import JSONResponse

from integration_settings import SettingsError, _authorized

MAX_WAITING = 20
LABELS = {"semantic": "Draf semantic layer", "metadata": "Draf metadata"}
_waiting = []
_recent = deque(maxlen=10)


def _now():
    return datetime.now(timezone.utc).isoformat()


def _jobs():
    """kind -> (module job dict, public view function). Lazy: both modules import this one."""
    import metadata_catalog
    import semantic_drafts

    return {"semantic": (semantic_drafts._job, semantic_drafts._public, semantic_drafts.start),
            "metadata": (metadata_catalog._job, metadata_catalog._job_public, metadata_catalog.start)}


def _running():
    return next((kind for kind, (job, _, _) in _jobs().items() if job.get("status") == "running"), None)


def busy():
    return _running() is not None


def submit(kind, databases, admin, name):
    """Start now when the local model is free, otherwise queue. Returns the waiting position (0 = started now)."""
    if not busy() and not _waiting:
        _jobs()[kind][2](databases, admin, name)
        return 0
    if len(_waiting) >= MAX_WAITING:
        raise SettingsError(f"Antrean penuh ({MAX_WAITING} job). Tunggu hingga sebagian selesai.")
    _waiting.append({"id": uuid.uuid4().hex, "kind": kind, "label": LABELS[kind], "databases": databases,
                     "started_by": admin, "started_by_name": name, "queued_at": _now()})
    return len(_waiting)


def finished(kind, job):
    """Called by a job's runner when it ends: record it and start the next waiting job."""
    _recent.appendleft({"id": job.get("id"), "kind": kind, "label": LABELS[kind],
                        "databases": [e["database"] for e in job.get("queue", [])], "status": job.get("status"),
                        "started_by_name": job.get("started_by_name"), "started_at": job.get("started_at"),
                        "finished_at": job.get("finished_at"), "drafts_saved": job.get("drafts_saved", 0),
                        "message": job.get("message")})
    asyncio.get_running_loop().call_soon(advance)


def advance():
    while _waiting and not busy():
        entry = _waiting.pop(0)
        try:
            _jobs()[entry["kind"]][2](entry["databases"], entry["started_by"], entry["started_by_name"])
        except Exception as error:
            logging.getLogger(__name__).warning("queued local model job could not start: %s", type(error).__name__)
            _recent.appendleft({**{k: entry[k] for k in ("id", "kind", "label", "databases", "started_by_name")},
                                "status": "failed", "started_at": None, "finished_at": _now(), "drafts_saved": 0,
                                "message": str(error) if isinstance(error, SettingsError) else "Job tidak dapat dimulai."})


def cancel(entry_id):
    for i, entry in enumerate(_waiting):
        if entry["id"] == entry_id:
            del _waiting[i]
            return True
    return False


def state():
    kind = _running()
    running = None
    if kind:
        job, public, _ = _jobs()[kind]
        view = public() or {}
        running = {"kind": kind, "label": LABELS[kind], "id": job.get("id"), "databases": [e["database"] for e in job["queue"]],
                   "started_by_name": job.get("started_by_name"), "started_at": job.get("started_at"),
                   "tables_done": job.get("tables_done", 0), "tables_total": job.get("tables_total", 0),
                   "eta_seconds": view.get("eta_seconds")}
    public_entry = lambda e: {k: v for k, v in e.items() if k != "started_by"}
    return {"running": running, "waiting": [public_entry(e) for e in _waiting], "recent": list(_recent)}


async def queue_request(request):
    if not _authorized(request):
        return JSONResponse({"message": "Unauthorized."}, status_code=401)
    if request.method == "DELETE":
        entry_id = request.query_params.get("id", "")
        if not cancel(entry_id):
            return JSONResponse({"message": "Job tidak ditemukan di antrean."}, status_code=400)
    return JSONResponse({**state(), "outside": await asyncio.to_thread(outside)}, headers={"Cache-Control": "no-store"})


def outside():
    """Local-model work that does not wait in this queue: the OpenMetadata draft worker and labelling from chat."""
    import batch_jobs
    import metadata_catalog

    return {"catalog": metadata_catalog.draft_status(), "labelling": batch_jobs.active()}


if __name__ == "__main__":
    # Self-check with stand-in jobs: a second request queues, finishing the first starts it, cancel removes one.
    import sys
    import types

    started = []

    def fake(kind):
        module = types.SimpleNamespace(_job={}, _public=lambda: {}, _job_public=lambda: {})

        def start(databases, admin, name):
            module._job.update(status="running", queue=[{"database": d} for d in databases], id=kind)
            started.append(kind)
        module.start = start
        return module

    sys.modules["semantic_drafts"], sys.modules["metadata_catalog"] = fake("semantic"), fake("metadata")

    async def demo():
        assert submit("semantic", ["a"], "u1", "Ana") == 0
        assert submit("metadata", ["b"], "u2", "Budi") == 1
        assert submit("semantic", ["c"], "u1", "Ana") == 2
        assert cancel(state()["waiting"][1]["id"]) and len(_waiting) == 1
        sys.modules["semantic_drafts"]._job["status"] = "done"
        finished("semantic", sys.modules["semantic_drafts"]._job)
        await asyncio.sleep(0)
        assert started == ["semantic", "metadata"] and not _waiting
        assert state()["running"]["kind"] == "metadata" and state()["recent"][0]["kind"] == "semantic"
        print("ok")

    asyncio.run(demo())
