"""Worker-pool settings for small hosts, and giving an idle pool's memory back.

A kernel worker holds OCCT (about 250-300 MB) for as long as it lives. On a 512 MB host (the free
Render plan) one worker beside the API is all that fits, and it should not sit on that memory
between users: AXCAD_WORKERS caps every pool's processes, AXCAD_WORKER_IDLE_S shuts a pool down
once it has had no job for that many seconds (0, the default, keeps it). The next job starts a
fresh worker, which costs the process start-up (about half a second, longer on a slow host)."""

from __future__ import annotations

import os
import threading
from collections.abc import Callable


def env_int(name: str, default: int, low: int = 0) -> int:
    try:
        return max(low, int(os.environ.get(name, "").strip()))
    except ValueError:
        return default


def workers(default: int) -> int:
    return env_int("AXCAD_WORKERS", default, low=1)


class IdleRelease:
    """Calls release() once no job has run for idle_s seconds. begin() before a job takes its
    pool, end() after it; release() runs under the same lock, so a job never gets a pool that
    is being shut down."""

    def __init__(self, release: Callable[[], None], idle_s: float | None = None) -> None:
        self.release = release
        self.idle_s = env_int("AXCAD_WORKER_IDLE_S", 0) if idle_s is None else idle_s
        self._busy = 0
        self._timer: threading.Timer | None = None
        self._lock = threading.Lock()

    def begin(self) -> None:
        with self._lock:
            self._busy += 1
            if self._timer is not None:
                self._timer.cancel()
                self._timer = None

    def end(self) -> None:
        with self._lock:
            self._busy -= 1
            if self._busy == 0 and self.idle_s > 0:
                timer = threading.Timer(self.idle_s, self._fire)
                timer.daemon = True
                self._timer = timer
                timer.start()

    def _fire(self) -> None:
        with self._lock:
            # a job that began meanwhile cancelled this timer, or a newer one replaced it
            if self._busy or self._timer is not threading.current_thread():
                return
            self._timer = None
            self.release()
