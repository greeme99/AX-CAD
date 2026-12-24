"""Optional C-ABI bridge for the zero-dependency Rust CAM dexel stock simulation kernel.

Env kill switch: AXCAD_CAM_ENGINE=auto|python|rust (default: auto).
Missing library or error returns None so simulate_stock_removal falls back to pure Python/NumPy.
"""

from __future__ import annotations

import ctypes
import os
import sys
from collections.abc import Sequence
from pathlib import Path
from typing import Any

import numpy as np

STATUS_OK = 0

_LIB_NAME = (
    "axcad_cam_fast.dll"
    if sys.platform == "win32"
    else "libaxcad_cam_fast.dylib"
    if sys.platform == "darwin"
    else "libaxcad_cam_fast.so"
)

_DEFAULT_LIB_PATHS = (
    Path(__file__).resolve().parents[2]
    / "crates"
    / "axcad-cam-fast"
    / "target"
    / "release"
    / _LIB_NAME,
    Path(__file__).resolve().parent / _LIB_NAME,
)

_lib_cache: tuple[bool, ctypes.CDLL | None] = (False, None)


def _load_lib() -> ctypes.CDLL | None:
    global _lib_cache
    loaded, lib = _lib_cache
    if loaded:
        return lib

    override = os.environ.get("AXCAD_CAM_FAST_LIB")
    candidates = (Path(override),) if override else _DEFAULT_LIB_PATHS
    found: ctypes.CDLL | None = None
    for path in candidates:
        if path.is_file():
            try:
                cdll = ctypes.CDLL(str(path))
                cdll.axcad_stock_sim_run.argtypes = [
                    ctypes.POINTER(ctypes.c_double),
                    ctypes.c_size_t,
                    ctypes.c_double,
                    ctypes.c_double,
                    ctypes.c_double,
                    ctypes.c_double,
                    ctypes.c_double,
                    ctypes.c_double,
                    ctypes.c_double,
                    ctypes.c_double,
                    ctypes.c_size_t,
                    ctypes.c_size_t,
                    ctypes.c_int,
                    ctypes.POINTER(ctypes.c_double),
                    ctypes.POINTER(ctypes.c_int),
                ]
                cdll.axcad_stock_sim_run.restype = ctypes.c_int
                found = cdll
                break
            except OSError:
                continue

    _lib_cache = (True, found)
    return found


def is_available() -> bool:
    """Return True if the compiled Rust CAM library can be loaded."""
    return _load_lib() is not None


def run_stock_sim_fast(
    segments: Sequence[Any],
    *,
    tool_diameter_mm: float,
    xmin: float,
    ymin: float,
    zmin: float,
    xmax: float,
    ymax: float,
    zmax: float,
    step: float,
    is_ball_nose: bool,
    stock_z: np.ndarray,
) -> int | None:
    """Run dexel stock simulation in-place on C-contiguous float64 stock_z.

    Returns rapid_collision_count on success, or None to fall back to Python/NumPy.
    """
    mode = os.environ.get("AXCAD_CAM_ENGINE", "auto").strip().lower()
    if mode == "python":
        return None
    lib = _load_lib()
    if lib is None:
        return None
    if stock_z.dtype != np.float64 or not stock_z.flags["C_CONTIGUOUS"]:
        return None

    nx, ny = stock_z.shape
    n_segs = len(segments)
    if n_segs > 0:
        packed = np.empty((n_segs, 7), dtype=np.float64)
        for i, seg in enumerate(segments):
            sx, sy, sz = seg.start
            ex, ey, ez = seg.end
            packed[i, 0] = sx
            packed[i, 1] = sy
            packed[i, 2] = sz
            packed[i, 3] = ex
            packed[i, 4] = ey
            packed[i, 5] = ez
            packed[i, 6] = 1.0 if seg.kind == "RAPID" else 0.0
        segs_ptr = packed.ctypes.data_as(ctypes.POINTER(ctypes.c_double))
    else:
        segs_ptr = ctypes.POINTER(ctypes.c_double)()

    out_collisions = ctypes.c_int(0)
    status = lib.axcad_stock_sim_run(
        segs_ptr,
        n_segs,
        tool_diameter_mm,
        xmin,
        ymin,
        zmin,
        xmax,
        ymax,
        zmax,
        step,
        nx,
        ny,
        1 if is_ball_nose else 0,
        stock_z.ctypes.data_as(ctypes.POINTER(ctypes.c_double)),
        ctypes.byref(out_collisions),
    )
    if status != STATUS_OK:
        return None
    return int(out_collisions.value)
