"""12/24: keep the API's data files in Postgres where the local disk does not survive a restart.

On the Render free plan every restart, redeploy or sleep wipes the container's disk, so uploaded
drawings (revisions/*.json, uploads/*.dxf), imports, underlays and analysis results disappeared and
2D/3D pages answered "Revision not found". With AXCAD_VAR_IN_DB=1 this module mirrors those files
into the var_files table: after each request that may have written files they are copied up, and
before the first request after a start the missing ones are written back to VAR_DIR.

Caches that are rebuilt on demand (brep, metrics, exports) stay disk-only.
ponytail: a directory scan per write request is fine at demo scale (hundreds of files); a busy
install should keep a persistent disk or object storage instead.
"""

from __future__ import annotations

import logging
import os
import threading
from collections.abc import Iterator
from pathlib import Path
from typing import Any

from sqlalchemy import text
from sqlalchemy.engine import Engine

log = logging.getLogger(__name__)

PERSIST = (
    "revisions",
    "uploads",
    "imports",
    "underlays",
    "cae",
    "cam",
    "param_blocks.json",
    "lisp_library.json",
)
MAX_BYTES = 20 * 1024**2  # bigger files stay disk-only: one upsert must not spike a 512 MB host

_lock = threading.RLock()  # restore_once holds it while restore() calls sync()
_seen: dict[str, float] = {}  # path -> mtime of the copy in the table
_restored = False


def enabled() -> bool:
    return os.environ.get("AXCAD_VAR_IN_DB") == "1"


def _files(root: Path) -> Iterator[Path]:
    for name in PERSIST:
        p = root / name
        if p.is_file():
            yield p
        elif p.is_dir():
            for f in p.rglob("*"):
                # skip half-written temp files (".x.tmp", "x.part")
                if f.is_file() and not f.name.startswith(".") and f.suffix not in (".tmp", ".part"):
                    yield f


def restore(root: Path, eng: Engine) -> int:
    """Write back every stored file missing under root, then copy up local-only ones."""
    written = 0
    with eng.connect() as conn:
        rows = conn.execute(text("SELECT path, mtime FROM var_files")).all()
        for path, mtime in rows:
            dest = root / path
            if not dest.resolve().is_relative_to(root.resolve()):
                continue  # never write outside VAR_DIR
            _seen[path] = float(mtime)
            if dest.exists():
                continue
            one = text("SELECT data FROM var_files WHERE path = :p")
            data = conn.execute(one, {"p": path}).scalar_one()
            dest.parent.mkdir(parents=True, exist_ok=True)
            tmp = dest.with_name(f".{dest.name}.restore")
            tmp.write_bytes(bytes(data))
            os.replace(tmp, dest)
            os.utime(dest, (float(mtime), float(mtime)))
            written += 1
    sync(root, eng)
    return written


def restore_once(root: Path, eng: Engine) -> None:
    global _restored
    with _lock:
        if _restored:
            return
        n = restore(root, eng)
        _restored = True
    log.info("var_store: restored %d files", n)


def sync(root: Path, eng: Engine) -> None:
    """Copy new or changed files up, and drop rows of files that were deleted here."""
    with _lock:
        changed: list[tuple[str, Path, float]] = []
        present: set[str] = set()
        for f in _files(root):
            rel = f.relative_to(root).as_posix()
            present.add(rel)
            st = f.stat()
            if _seen.get(rel) == st.st_mtime:
                continue
            if st.st_size > MAX_BYTES:
                log.warning("var_store: %s is %d bytes, kept on disk only", rel, st.st_size)
                continue
            changed.append((rel, f, st.st_mtime))
        gone = [p for p in _seen if p not in present]
        if not changed and not gone:
            return
        with eng.begin() as conn:
            for rel, f, mtime in changed:
                conn.execute(
                    text(
                        "INSERT INTO var_files (path, data, mtime) VALUES (:p, :d, :m) "
                        "ON CONFLICT (path) DO UPDATE SET data = EXCLUDED.data, "
                        "mtime = EXCLUDED.mtime, updated_at = now()"
                    ),
                    {"p": rel, "d": f.read_bytes(), "m": mtime},
                )
            for rel in gone:
                conn.execute(text("DELETE FROM var_files WHERE path = :p"), {"p": rel})
        for rel, _, mtime in changed:
            _seen[rel] = mtime
        for rel in gone:
            _seen.pop(rel, None)


def stage(session: Any, root: Path, paths: list[Path]) -> list[tuple[str, float]]:
    """12/28: copy these files up through the caller's own DB session, so they commit (or roll
    back) together with the rows that point at them. The middleware's sync runs only after the
    response; a host replaced in between (deploy, out of memory) kept the revision row and lost
    its file for good. Call mark() with the result once the session has committed."""
    if not enabled():
        return []
    done: list[tuple[str, float]] = []
    for f in paths:
        if not f.is_file():
            continue
        st = f.stat()
        if st.st_size > MAX_BYTES:
            continue  # stays disk-only, as in sync()
        rel = f.relative_to(root).as_posix()
        session.execute(
            text(
                "INSERT INTO var_files (path, data, mtime) VALUES (:p, :d, :m) "
                "ON CONFLICT (path) DO UPDATE SET data = EXCLUDED.data, "
                "mtime = EXCLUDED.mtime, updated_at = now()"
            ),
            {"p": rel, "d": f.read_bytes(), "m": st.st_mtime},
        )
        done.append((rel, st.st_mtime))
    return done


def mark(done: list[tuple[str, float]]) -> None:
    """After the commit: sync() need not send these again."""
    with _lock:
        for rel, mtime in done:
            _seen[rel] = mtime


def reset() -> None:
    """Tests: forget what this process has seen."""
    global _restored
    with _lock:
        _seen.clear()
        _restored = False
