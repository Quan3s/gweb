#!/usr/bin/env python3
# gweb server — local web UI for the Playwright Google account checker.
# Spawns checker.py as a subprocess and streams JSONL events to the browser via SSE.

from __future__ import annotations

import argparse
import atexit
import json
import os
import queue
import secrets
import signal
import subprocess
import sys
import threading
import time
from datetime import datetime

from flask import Flask, Response, jsonify, request, send_from_directory

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
RUNS_DIR = os.path.join(BASE_DIR, "runs")
CHECKER = os.path.join(BASE_DIR, "checker.py")

app = Flask(__name__, static_folder=os.path.join(BASE_DIR, "static"), static_url_path="/static")

jobs: dict[str, "Job"] = {}
jobs_lock = threading.Lock()


def now_iso() -> str:
    return datetime.now().isoformat(timespec="seconds")


class Job:
    def __init__(self, job_id: str, accounts_file: str, proxies_file: str, out_dir: str, total: int):
        self.id = job_id
        self.accounts_file = accounts_file
        self.proxies_file = proxies_file
        self.out_dir = out_dir
        self.total = total
        self.status = "running"
        self.counts: dict[str, int] = {}
        self.error = ""
        self.created = now_iso()
        self.ended = ""
        self.proc: subprocess.Popen | None = None
        self.events: list[dict] = []
        self.seq = 0
        self.subscribers: list[queue.Queue] = []
        self.lock = threading.Lock()
        self.stderr_tail: list[str] = []

    def add_event(self, event: dict) -> None:
        with self.lock:
            self.seq += 1
            event["seq"] = self.seq
            self.events.append(event)
            subscribers = list(self.subscribers)
        for sub in subscribers:
            sub.put(event)

    def subscribe(self) -> tuple[list[dict], queue.Queue]:
        with self.lock:
            snapshot = list(self.events)
            sub: queue.Queue = queue.Queue()
            self.subscribers.append(sub)
            return snapshot, sub

    def unsubscribe(self, sub: queue.Queue) -> None:
        with self.lock:
            if sub in self.subscribers:
                self.subscribers.remove(sub)

    def meta(self) -> dict:
        return {
            "id": self.id,
            "status": self.status,
            "total": self.total,
            "counts": self.counts,
            "error": self.error,
            "created": self.created,
            "ended": self.ended,
            "events": len(self.events),
        }


def safe_name(name: str) -> str:
    return os.path.basename(name)


def list_output_files(job: Job) -> list[dict]:
    files = []
    if not os.path.isdir(job.out_dir):
        return files
    for name in sorted(os.listdir(job.out_dir)):
        path = os.path.join(job.out_dir, name)
        if os.path.isfile(path):
            files.append({"name": name, "size": os.path.getsize(path)})
    screens_dir = os.path.join(job.out_dir, "screens")
    if os.path.isdir(screens_dir):
        shots = [f for f in os.listdir(screens_dir) if f.lower().endswith(".png")]
        if shots:
            files.append({"name": "screens/", "size": len(shots), "count": len(shots)})
    return files


def kill_job(job: Job, reason: str = "stopped") -> None:
    proc = job.proc
    if job.status == "running":
        job.status = "stopping"
    if proc and proc.poll() is None:
        try:
            os.killpg(os.getpgid(proc.pid), signal.SIGTERM)
        except Exception:
            try:
                proc.terminate()
            except Exception:
                pass
        try:
            proc.wait(timeout=5)
        except Exception:
            try:
                os.killpg(os.getpgid(proc.pid), signal.SIGKILL)
            except Exception:
                pass
    if job.status in ("running", "stopping"):
        job.status = reason
        job.ended = now_iso()
        job.add_event({"type": "stopped" if reason == "stopped" else "error",
                       "message": f"job {reason}", "ts": now_iso()})


def reader_thread(job: Job) -> None:
    assert job.proc is not None
    stdout = job.proc.stdout
    assert stdout is not None
    for line in stdout:
        line = line.strip()
        if not line:
            continue
        try:
            event = json.loads(line)
        except json.JSONDecodeError:
            job.add_event({"type": "stderr", "message": line[:400], "ts": now_iso()})
            continue
        if event.get("type") == "done":
            job.counts = event.get("counts") or {}
            job.status = "done"
            job.ended = now_iso()
        job.add_event(event)
    code = job.proc.wait()
    if job.status == "running":
        job.status = "done" if code == 0 else "error"
        job.ended = now_iso()
        if code != 0:
            job.error = f"checker exited with code {code}"
            job.add_event({"type": "error", "message": job.error, "ts": now_iso()})


def stderr_thread(job: Job) -> None:
    assert job.proc is not None
    stderr = job.proc.stderr
    assert stderr is not None
    for line in stderr:
        line = line.strip()
        if not line:
            continue
        with job.lock:
            job.stderr_tail.append(line[:400])
            job.stderr_tail = job.stderr_tail[-20:]
        job.add_event({"type": "stderr", "message": line[:400], "ts": now_iso()})


@app.get("/")
def index():
    return send_from_directory(app.static_folder, "index.html")


@app.post("/api/jobs")
def create_job():
    data = request.get_json(silent=True) or {}
    accounts_text = (data.get("accounts") or "").strip()
    proxies_text = (data.get("proxies") or "").strip()
    if not accounts_text:
        return jsonify({"error": "accounts is empty"}), 400

    job_id = datetime.now().strftime("%Y%m%d-%H%M%S") + "-" + secrets.token_hex(3)
    job_dir = os.path.join(RUNS_DIR, job_id)
    out_dir = os.path.join(job_dir, "out")
    os.makedirs(out_dir, exist_ok=True)

    accounts_file = os.path.join(job_dir, "accounts.txt")
    with open(accounts_file, "w", encoding="utf-8") as fh:
        fh.write(accounts_text + "\n")

    proxies_file = ""
    if proxies_text:
        proxies_file = os.path.join(job_dir, "proxies.txt")
        with open(proxies_file, "w", encoding="utf-8") as fh:
            fh.write(proxies_text + "\n")

    total = sum(1 for line in accounts_text.splitlines() if line.strip() and not line.strip().startswith("#"))

    cmd = [
        sys.executable, CHECKER,
        "-f", accounts_file,
        "-o", out_dir,
        "--events",
    ]
    if proxies_file:
        cmd += ["-p", proxies_file]
    if data.get("headless"):
        cmd.append("--headless")
    if data.get("manual"):
        cmd.append("--manual")
        cmd += ["--manual-wait", str(int(data.get("manual_wait") or 120))]
    if data.get("human"):
        cmd.append("--human")
    if data.get("screens"):
        cmd.append("--screens")

    def num(key: str, default: float, cast=float):
        try:
            return cast(data.get(key, default))
        except (TypeError, ValueError):
            return cast(default)

    cmd += ["--delay-min", str(num("delay_min", 2.0))]
    cmd += ["--delay-max", str(num("delay_max", 5.0))]
    limit = num("limit", 0, int)
    if limit > 0:
        cmd += ["--limit", str(limit)]
    cmd += ["--slowmo", str(num("slowmo", 30, int))]

    job = Job(job_id, accounts_file, proxies_file, out_dir, total)
    with jobs_lock:
        jobs[job_id] = job

    env = os.environ.copy()
    env["PYTHONUNBUFFERED"] = "1"
    job.proc = subprocess.Popen(
        cmd,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
        bufsize=1,
        env=env,
        start_new_session=True,
    )
    job.add_event({"type": "spawn", "pid": job.proc.pid, "total": total, "ts": now_iso()})
    threading.Thread(target=reader_thread, args=(job,), daemon=True).start()
    threading.Thread(target=stderr_thread, args=(job,), daemon=True).start()
    return jsonify({"id": job_id, "total": total})


@app.get("/api/jobs/<job_id>")
def get_job(job_id: str):
    job = jobs.get(job_id)
    if not job:
        return jsonify({"error": "no such job"}), 404
    meta = job.meta()
    meta["files"] = list_output_files(job)
    meta["stderr"] = job.stderr_tail[-10:]
    return jsonify(meta)


@app.get("/api/jobs/<job_id>/events")
def job_events(job_id: str):
    job = jobs.get(job_id)
    if not job:
        return jsonify({"error": "no such job"}), 404

    def stream():
        snapshot, sub = job.subscribe()
        last_seq = 0
        try:
            for event in snapshot:
                last_seq = max(last_seq, event.get("seq", 0))
                yield f"data: {json.dumps(event, ensure_ascii=False)}\n\n"
            if job.status != "running" and snapshot and snapshot[-1].get("type") in ("done", "error", "stopped"):
                return
            while True:
                try:
                    event = sub.get(timeout=15)
                except queue.Empty:
                    yield ": keepalive\n\n"
                    if job.status in ("done", "error", "stopped"):
                        break
                    continue
                if event.get("seq", 0) <= last_seq:
                    continue
                last_seq = event.get("seq", 0)
                yield f"data: {json.dumps(event, ensure_ascii=False)}\n\n"
                if event.get("type") in ("done", "error", "stopped") and job.status != "running":
                    break
        finally:
            job.unsubscribe(sub)

    return Response(
        stream(),
        mimetype="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "X-Accel-Buffering": "no",
            "Connection": "keep-alive",
        },
    )


@app.post("/api/jobs/<job_id>/stop")
def stop_job(job_id: str):
    job = jobs.get(job_id)
    if not job:
        return jsonify({"error": "no such job"}), 404
    kill_job(job, "stopped")
    return jsonify({"ok": True, "status": job.status})


@app.get("/api/jobs/<job_id>/files")
def job_files(job_id: str):
    job = jobs.get(job_id)
    if not job:
        return jsonify({"error": "no such job"}), 404
    return jsonify({"files": list_output_files(job)})


@app.get("/api/jobs/<job_id>/file/<path:name>")
def job_file(job_id: str, name: str):
    job = jobs.get(job_id)
    if not job:
        return jsonify({"error": "no such job"}), 404
    safe = name.replace("..", "")
    if safe.startswith("screens/"):
        return send_from_directory(os.path.join(job.out_dir, "screens"), safe.split("/", 1)[1])
    return send_from_directory(job.out_dir, safe)


@app.get("/api/jobs")
def list_jobs():
    with jobs_lock:
        items = [job.meta() for job in sorted(jobs.values(), key=lambda j: j.created, reverse=True)]
    return jsonify({"jobs": items[:50]})


def cleanup() -> None:
    for job in list(jobs.values()):
        if job.status == "running":
            kill_job(job, "stopped")


def env_port() -> int:
    for key in ("GWEB_PORT", "PORT"):
        value = os.environ.get(key)
        if value:
            try:
                return int(value)
            except ValueError:
                pass
    return 8077


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="gweb — local web UI for the Playwright Google checker.")
    parser.add_argument("--host", default=os.environ.get("GWEB_HOST", "127.0.0.1"), help="bind address")
    parser.add_argument("--port", type=int, default=env_port(), help="bind port")
    return parser.parse_args()


def main() -> None:
    args = parse_args()
    os.makedirs(RUNS_DIR, exist_ok=True)
    atexit.register(cleanup)
    display = os.environ.get("DISPLAY") or os.environ.get("WAYLAND_DISPLAY")
    print(f"gweb ui      http://{args.host}:{args.port}")
    print(f"display      {display or 'none (checker will need xvfb)'}")
    print(f"runs         {RUNS_DIR}")
    app.run(host=args.host, port=args.port, threaded=True, debug=False, use_reloader=False)


if __name__ == "__main__":
    main()
