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
                if hasattr(cdll, "axcad_drop_cutter_batch"):
                    cdll.axcad_drop_cutter_batch.argtypes = [
                        ctypes.POINTER(ctypes.c_double),
                        ctypes.c_size_t,
                        ctypes.POINTER(ctypes.c_double),
                        ctypes.c_size_t,
                        ctypes.POINTER(ctypes.c_double),
                        ctypes.POINTER(ctypes.c_double),
                        ctypes.c_size_t,
                        ctypes.c_double,
                        ctypes.c_int,
                        ctypes.POINTER(ctypes.c_double),
                    ]
                    cdll.axcad_drop_cutter_batch.restype = ctypes.c_int
                if hasattr(cdll, "axcad_rasterize_height_map"):
                    cdll.axcad_rasterize_height_map.argtypes = [
                        ctypes.POINTER(ctypes.c_double),
                        ctypes.c_size_t,
                        ctypes.POINTER(ctypes.c_double),
                        ctypes.c_size_t,
                        ctypes.POINTER(ctypes.c_double),
                        ctypes.c_size_t,
                        ctypes.POINTER(ctypes.c_double),
                    ]
                    cdll.axcad_rasterize_height_map.restype = ctypes.c_int
                if hasattr(cdll, "axcad_gcode_verify"):
                    cdll.axcad_gcode_verify.argtypes = [
                        ctypes.c_char_p,
                        ctypes.c_size_t,
                        ctypes.POINTER(ctypes.c_double),
                        ctypes.POINTER(ctypes.c_double),
                        ctypes.POINTER(ctypes.c_size_t),
                    ]
                    cdll.axcad_gcode_verify.restype = ctypes.c_int
                if hasattr(cdll, "axcad_post_fanuc_mill") and hasattr(cdll, "axcad_cam_free"):
                    cdll.axcad_post_fanuc_mill.argtypes = [
                        ctypes.POINTER(ctypes.c_double),
                        ctypes.c_size_t,
                        ctypes.POINTER(ctypes.POINTER(ctypes.c_ubyte)),
                        ctypes.POINTER(ctypes.c_size_t),
                    ]
                    cdll.axcad_post_fanuc_mill.restype = ctypes.c_int
                    cdll.axcad_cam_free.argtypes = [
                        ctypes.POINTER(ctypes.c_ubyte),
                        ctypes.c_size_t,
                    ]
                    cdll.axcad_cam_free.restype = None
                if hasattr(cdll, "axcad_post_segments") and hasattr(cdll, "axcad_cam_free"):
                    cdll.axcad_post_segments.argtypes = [
                        ctypes.POINTER(ctypes.c_double),
                        ctypes.c_size_t,
                        ctypes.c_int,
                        ctypes.c_int,
                        ctypes.c_int,
                        ctypes.POINTER(ctypes.c_int),
                        ctypes.POINTER(ctypes.POINTER(ctypes.c_ubyte)),
                        ctypes.POINTER(ctypes.c_size_t),
                    ]
                    cdll.axcad_post_segments.restype = ctypes.c_int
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


def drop_cutter_batch_fast(
    xs: np.ndarray,
    ys: np.ndarray,
    z: np.ndarray,
    qx: np.ndarray,
    qy: float,
    radius: float,
    is_ball: bool,
) -> np.ndarray | None:
    """Evaluate drop-cutter tip Z for a row of (qx[i], qy) points via Rust, or None for fallback."""
    mode = os.environ.get("AXCAD_CAM_ENGINE", "auto").strip().lower()
    if mode == "python":
        return None
    lib = _load_lib()
    if lib is None or not hasattr(lib, "axcad_drop_cutter_batch"):
        return None
    if (
        xs.dtype != np.float64
        or ys.dtype != np.float64
        or z.dtype != np.float64
        or not xs.flags["C_CONTIGUOUS"]
        or not ys.flags["C_CONTIGUOUS"]
        or not z.flags["C_CONTIGUOUS"]
    ):
        return None

    n_q = int(qx.size)
    if n_q == 0:
        return np.empty(0, dtype=np.float64)
    qxy = np.empty((n_q, 2), dtype=np.float64)
    qxy[:, 0] = qx
    qxy[:, 1] = qy
    out_z = np.empty(n_q, dtype=np.float64)

    status = lib.axcad_drop_cutter_batch(
        xs.ctypes.data_as(ctypes.POINTER(ctypes.c_double)),
        xs.size,
        ys.ctypes.data_as(ctypes.POINTER(ctypes.c_double)),
        ys.size,
        z.ctypes.data_as(ctypes.POINTER(ctypes.c_double)),
        qxy.ctypes.data_as(ctypes.POINTER(ctypes.c_double)),
        n_q,
        radius,
        1 if is_ball else 0,
        out_z.ctypes.data_as(ctypes.POINTER(ctypes.c_double)),
    )
    if status != STATUS_OK:
        return None
    return out_z


def rasterize_height_map_fast(
    tris: np.ndarray,
    xs: np.ndarray,
    ys: np.ndarray,
    z_grid: np.ndarray,
) -> bool:
    """Rasterize packed (N, 9) triangles into C-contiguous float64 z_grid in-place via Rust.

    Returns True on success, False when disabled, unavailable, or invalid dtype/layout.
    """
    mode = os.environ.get("AXCAD_CAM_ENGINE", "auto").strip().lower()
    if mode == "python":
        return False
    lib = _load_lib()
    if lib is None or not hasattr(lib, "axcad_rasterize_height_map"):
        return False
    if (
        tris.ndim != 2
        or tris.shape[1] != 9
        or tris.dtype != np.float64
        or xs.dtype != np.float64
        or ys.dtype != np.float64
        or z_grid.dtype != np.float64
        or not tris.flags["C_CONTIGUOUS"]
        or not xs.flags["C_CONTIGUOUS"]
        or not ys.flags["C_CONTIGUOUS"]
        or not z_grid.flags["C_CONTIGUOUS"]
    ):
        return False

    n_tris = int(tris.shape[0])
    if n_tris == 0:
        return True
    status = lib.axcad_rasterize_height_map(
        tris.ctypes.data_as(ctypes.POINTER(ctypes.c_double)),
        n_tris,
        xs.ctypes.data_as(ctypes.POINTER(ctypes.c_double)),
        xs.size,
        ys.ctypes.data_as(ctypes.POINTER(ctypes.c_double)),
        ys.size,
        z_grid.ctypes.data_as(ctypes.POINTER(ctypes.c_double)),
    )
    return bool(status == STATUS_OK)


def verify_gcode_fast(
    gcode: str,
    limits: tuple[float, float, float, float, float, float, float, float, float, float],
) -> (
    tuple[
        int,
        int,
        int,
        tuple[float, float, float],
        tuple[float, float, float],
        float,
        float,
    ]
    | None
):
    """Verify ASCII G-code with no errors/warnings via Rust C-ABI.

    Returns (line_count, segment_count, rtcp_blocks, min_xyz, max_xyz, max_rpm, max_feed),
    or None when disabled, unavailable, non-ASCII, or any error/warning requires Python formatting.
    """
    mode = os.environ.get("AXCAD_CAM_ENGINE", "auto").strip().lower()
    if mode == "python":
        return None
    lib = _load_lib()
    if lib is None or not hasattr(lib, "axcad_gcode_verify"):
        return None
    try:
        raw = gcode.encode("ascii")
    except UnicodeEncodeError:
        return None
    lim_arr = (ctypes.c_double * 10)(*limits)
    sc_arr = (ctypes.c_double * 8)()
    ct_arr = (ctypes.c_size_t * 3)()
    status = lib.axcad_gcode_verify(raw, len(raw), lim_arr, sc_arr, ct_arr)
    if status != STATUS_OK:
        return None
    return (
        int(ct_arr[0]),
        int(ct_arr[1]),
        int(ct_arr[2]),
        (float(sc_arr[0]), float(sc_arr[1]), float(sc_arr[2])),
        (float(sc_arr[3]), float(sc_arr[4]), float(sc_arr[5])),
        float(sc_arr[6]),
        float(sc_arr[7]),
    )


def post_fanuc_mill_fast(segments: Sequence[Any], default_feed: float) -> str | None:
    """Format Fanuc milling NC lines for segments via Rust C-ABI.

    Returns joined NC block string (without trailing newline), or None when disabled,
    unavailable, or any segment requires Python fallback/error handling.
    """
    from array import array

    mode = os.environ.get("AXCAD_CAM_ENGINE", "auto").strip().lower()
    if mode == "python":
        return None
    lib = _load_lib()
    if (
        lib is None
        or not hasattr(lib, "axcad_post_fanuc_mill")
        or not hasattr(lib, "axcad_cam_free")
    ):
        return None
    if not segments:
        return ""
    flat: list[float] = []
    ext = flat.extend
    n_emitted = 0
    for seg in segments:
        ex, ey, ez = seg.end
        if type(ex) is not float or type(ey) is not float or type(ez) is not float:
            return None
        kind = seg.kind
        if kind == "RAPID":
            ext((0.0, ex, ey, ez, 0.0, 0.0, 0.0))
            n_emitted += 1
        elif kind == "CUT" or kind == "PLUNGE":
            f = seg.feed if seg.feed is not None else default_feed
            if type(f) is not float:
                return None
            ext((1.0, ex, ey, ez, 0.0, 0.0, f))
            n_emitted += 1
        elif (kind == "ARC_CW" or kind == "ARC_CCW") and seg.center is not None:
            f = seg.feed if seg.feed is not None else default_feed
            if type(f) is not float:
                return None
            i_off = seg.center[0] - seg.start[0]
            j_off = seg.center[1] - seg.start[1]
            ext((2.0 if kind == "ARC_CW" else 3.0, ex, ey, ez, float(i_off), float(j_off), f))
            n_emitted += 1
    if n_emitted == 0:
        return ""
    arr = array("d", flat)
    addr, _ = arr.buffer_info()
    ptr = ctypes.cast(addr, ctypes.POINTER(ctypes.c_double))
    out_ptr = ctypes.POINTER(ctypes.c_ubyte)()
    out_len = ctypes.c_size_t(0)
    status = lib.axcad_post_fanuc_mill(ptr, n_emitted, ctypes.byref(out_ptr), ctypes.byref(out_len))
    if status != STATUS_OK:
        return None
    try:
        if not out_ptr or out_len.value == 0:
            return ""
        return ctypes.string_at(out_ptr, out_len.value).decode("ascii")
    finally:
        if out_ptr:
            lib.axcad_cam_free(out_ptr, out_len.value)


def post_segments_fast(
    segments: Sequence[Any],
    default_feed: float,
    *,
    dialect: int,
    laser_power_i: int = 0,
    beam_on: bool = False,
) -> tuple[str, bool] | None:
    """Format NC lines for Siemens(1), Heidenhain(2), or Laser(3) via Rust C-ABI."""
    from array import array

    mode = os.environ.get("AXCAD_CAM_ENGINE", "auto").strip().lower()
    if mode == "python":
        return None
    lib = _load_lib()
    if lib is None or not hasattr(lib, "axcad_post_segments") or not hasattr(lib, "axcad_cam_free"):
        return None
    if not segments:
        return ("", beam_on)
    flat: list[float] = []
    ext = flat.extend
    for seg in segments:
        ex, ey, ez = seg.end
        if type(ex) is not float or type(ey) is not float or type(ez) is not float:
            return None
        kind = seg.kind
        if kind == "RAPID":
            ext((0.0, ex, ey, ez, 0.0, 0.0, 0.0))
        elif (kind == "ARC_CW" or kind == "ARC_CCW") and seg.center is not None and dialect == 3:
            f = seg.feed if seg.feed is not None else default_feed
            if type(f) is not float:
                return None
            i_off = seg.center[0] - seg.start[0]
            j_off = seg.center[1] - seg.start[1]
            ext((2.0 if kind == "ARC_CW" else 3.0, ex, ey, ez, float(i_off), float(j_off), f))
        else:
            f = seg.feed if seg.feed is not None else default_feed
            if type(f) is not float:
                return None
            ext((1.0, ex, ey, ez, 0.0, 0.0, f))
    arr = array("d", flat)
    addr, _ = arr.buffer_info()
    ptr = ctypes.cast(addr, ctypes.POINTER(ctypes.c_double))
    out_ptr = ctypes.POINTER(ctypes.c_ubyte)()
    out_len = ctypes.c_size_t(0)
    beam_out = ctypes.c_int(0)
    status = lib.axcad_post_segments(
        ptr,
        len(segments),
        dialect,
        laser_power_i,
        1 if beam_on else 0,
        ctypes.byref(beam_out),
        ctypes.byref(out_ptr),
        ctypes.byref(out_len),
    )
    if status != STATUS_OK:
        return None
    try:
        text = (
            ""
            if (not out_ptr or out_len.value == 0)
            else ctypes.string_at(out_ptr, out_len.value).decode("ascii")
        )
        return (text, beam_out.value != 0)
    finally:
        if out_ptr:
            lib.axcad_cam_free(out_ptr, out_len.value)
