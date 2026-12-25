"""Optional C-ABI bridge for the zero-dependency Rust DXF fast-path.

Env kill switch: AXCAD_DXF_ENGINE=auto|python|rust (default: auto).
Any missing library, unsupported DXF feature, or runtime error returns None so the caller
falls back transparently to ezdxf (core.dxf.reader).
"""

from __future__ import annotations

import ctypes
import json
import os
import sys
from pathlib import Path
from typing import Any

STATUS_OK = 0
STATUS_FALLBACK = 1
STATUS_ERROR = 2

_LIB_NAME = (
    "axcad_dxf_fast.dll"
    if sys.platform == "win32"
    else "libaxcad_dxf_fast.dylib"
    if sys.platform == "darwin"
    else "libaxcad_dxf_fast.so"
)

_DEFAULT_LIB_PATHS = (
    Path(__file__).resolve().parents[2]
    / "crates"
    / "axcad-dxf-fast"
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

    override = os.environ.get("AXCAD_DXF_FAST_LIB")
    candidates = (Path(override),) if override else _DEFAULT_LIB_PATHS
    found: ctypes.CDLL | None = None
    for path in candidates:
        if path.is_file():
            try:
                cdll = ctypes.CDLL(str(path))
                cdll.axcad_dxf_parse_to_json.argtypes = [
                    ctypes.c_char_p,
                    ctypes.c_size_t,
                    ctypes.POINTER(ctypes.c_void_p),
                    ctypes.POINTER(ctypes.c_size_t),
                ]
                cdll.axcad_dxf_parse_to_json.restype = ctypes.c_int
                cdll.axcad_dxf_free.argtypes = [ctypes.c_void_p, ctypes.c_size_t]
                cdll.axcad_dxf_free.restype = None
                found = cdll
                break
            except OSError:
                continue

    _lib_cache = (True, found)
    return found


def is_available() -> bool:
    """Return True if the compiled Rust DXF library can be loaded."""
    return _load_lib() is not None


def parse_dxf_bytes_json(data: bytes) -> bytes | None:
    """Parse DXF bytes to UTF-8 render JSON bytes using Rust fast-path.

    Returns None when disabled (AXCAD_DXF_ENGINE=python), library unavailable,
    or when the DXF contains features that require ezdxf fallback.
    """
    mode = os.environ.get("AXCAD_DXF_ENGINE", "auto").strip().lower()
    if mode == "python":
        return None
    lib = _load_lib()
    if lib is None:
        return None

    out_ptr = ctypes.c_void_p()
    out_len = ctypes.c_size_t(0)
    status = lib.axcad_dxf_parse_to_json(
        data, len(data), ctypes.byref(out_ptr), ctypes.byref(out_len)
    )
    if status == STATUS_OK and out_ptr.value:
        try:
            return ctypes.string_at(out_ptr.value, out_len.value)
        finally:
            lib.axcad_dxf_free(out_ptr, out_len.value)
    return None


def parse_dxf_bytes_fast(data: bytes) -> dict[str, Any] | None:
    """Parse DXF bytes into the render payload dict via Rust fast-path, or None for fallback."""
    raw = parse_dxf_bytes_json(data)
    if raw is None:
        return None
    payload: dict[str, Any] = json.loads(raw)
    return payload


def parse_dxf_path_fast_json(path: str, max_bytes: int = 50 * 1024 * 1024) -> bytes | None:
    """Read a DXF file and return raw UTF-8 render JSON bytes via Rust, or None for fallback."""
    mode = os.environ.get("AXCAD_DXF_ENGINE", "auto").strip().lower()
    if mode == "python" or _load_lib() is None:
        return None
    try:
        st = os.stat(path)
        if st.st_size <= 0 or st.st_size > max_bytes:
            return None
        with open(path, "rb") as fp:
            data = fp.read()
    except OSError:
        return None
    return parse_dxf_bytes_json(data)


def parse_dxf_path_fast(path: str, max_bytes: int = 50 * 1024 * 1024) -> dict[str, Any] | None:
    """Read a DXF file and parse via Rust fast-path, or return None to fall back to ezdxf."""
    raw = parse_dxf_path_fast_json(path, max_bytes)
    if raw is None:
        return None
    payload: dict[str, Any] = json.loads(raw)
    return payload


def extract_meta_from_json(raw: bytes) -> dict[str, Any] | None:
    """Extract {"summary": ..., "warnings": ...} from the tail of Rust render JSON bytes.

    Avoids running json.loads over multi-megabyte entity arrays when only summary metadata
    is needed for the upload API response. Returns None if the tail cannot be parsed safely.
    """
    marker = b',"summary":'
    idx = raw.rfind(marker)
    if idx == -1 or len(raw) - idx > 16_384:
        return None
    try:
        meta = json.loads(b"{" + raw[idx + 1 :])
    except ValueError:
        return None
    if (
        isinstance(meta, dict)
        and isinstance(meta.get("summary"), dict)
        and isinstance(meta.get("warnings"), list)
    ):
        return meta
    return None
