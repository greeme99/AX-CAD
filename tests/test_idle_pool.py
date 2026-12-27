"""12/27: a kernel worker holds ~300 MB; on the 512 MB free host an idle pool gives it back."""

import threading
import time

from core import idle_pool
from core.idle_pool import IdleRelease


def test_settings_from_env(monkeypatch):
    monkeypatch.delenv("AXCAD_WORKERS", raising=False)
    assert idle_pool.workers(2) == 2
    monkeypatch.setenv("AXCAD_WORKERS", "1")
    assert idle_pool.workers(2) == 1
    monkeypatch.setenv("AXCAD_WORKERS", "0")  # never no worker at all
    assert idle_pool.workers(2) == 1
    monkeypatch.setenv("AXCAD_WORKERS", "many")
    assert idle_pool.workers(2) == 2
    monkeypatch.setenv("AXCAD_WORKER_IDLE_S", "120")
    assert IdleRelease(lambda: None).idle_s == 120
    monkeypatch.delenv("AXCAD_WORKER_IDLE_S")
    assert IdleRelease(lambda: None).idle_s == 0  # default: keep the pool


def test_release_only_after_the_last_job_and_the_wait():
    released = threading.Event()
    idle = IdleRelease(released.set, idle_s=0.2)
    idle.begin()
    idle.begin()
    idle.end()  # one job still running
    assert not released.wait(0.4)
    idle.end()
    assert released.wait(2)


def test_a_new_job_cancels_the_wait():
    calls = []
    idle = IdleRelease(lambda: calls.append(1), idle_s=0.2)
    idle.begin()
    idle.end()
    time.sleep(0.05)
    idle.begin()  # before the 0.2 s are up
    time.sleep(0.4)
    assert calls == []
    idle.end()
    time.sleep(0.5)
    assert calls == [1]


def test_never_released_when_off():
    calls = []
    idle = IdleRelease(lambda: calls.append(1), idle_s=0)
    idle.begin()
    idle.end()
    time.sleep(0.2)
    assert calls == []


def test_idle_kernel_pool_gives_its_worker_back(monkeypatch):
    from OCP.BRepPrimAPI import BRepPrimAPI_MakeBox

    from core.geometry import worker
    from core.geometry.mesh import mesh_job
    from core.geometry.serialize import to_brep

    brep = to_brep(BRepPrimAPI_MakeBox(40, 30, 10).Shape())
    monkeypatch.setattr(worker._idle, "idle_s", 0.3)
    worker.run_kernel(mesh_job, brep)
    procs = list(worker._pool._processes.values())  # type: ignore[union-attr]
    assert procs and all(p.is_alive() for p in procs)
    deadline = time.time() + 10
    while time.time() < deadline and (worker._pool is not None or any(p.is_alive() for p in procs)):
        time.sleep(0.1)
    assert worker._pool is None
    assert not any(p.is_alive() for p in procs)
    # the next job starts a fresh worker
    assert worker.run_kernel(mesh_job, brep)
    monkeypatch.setattr(worker._idle, "idle_s", 0)


def test_api_process_never_loads_occt():
    """12/27: importing the 3D routes pulled OCCT (~270 MB) into the API process for good; the
    kernel runs only in workers, which give their memory back when idle. 12/28: so does CAE
    meshing (gmsh), which took the 512 MB host past its limit."""
    import os
    import subprocess
    import sys

    code = (
        "import sys, backend.api.main, backend.api.routes_model, backend.api.routes_cae\n"
        "from backend.api.routes_model import pad_job\n"
        "import pickle; pickle.dumps(pad_job)\n"
        "print(sorted(m for m in sys.modules if m.split('.')[0] in ('OCP', 'gmsh'))[:3])"
    )
    env = {**os.environ, "PYTHONPATH": "."}
    out = subprocess.run(
        [sys.executable, "-c", code], capture_output=True, text=True, env=env, check=True
    )
    assert out.stdout.strip() == "[]", out.stdout + out.stderr


def test_job_reference_runs_in_the_worker():
    from OCP.BRepPrimAPI import BRepPrimAPI_MakeBox

    from core.geometry.mesh import mesh_job
    from core.geometry.serialize import to_brep
    from core.geometry.worker import Job, run_kernel

    brep = to_brep(BRepPrimAPI_MakeBox(40, 30, 10).Shape())
    assert run_kernel(Job("core.geometry.mesh:mesh_job"), brep) == run_kernel(mesh_job, brep)
