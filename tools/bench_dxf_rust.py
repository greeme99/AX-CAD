"""A/B benchmark: ezdxf (core.dxf.reader.parse_dxf) vs Rust fast-path (axcad-dxf-fast).

Generates synthetic DXF files in a temp directory (no confidential drawings touched),
measures wall-clock parse + JSON serialization time, and verifies output parity.
"""

from __future__ import annotations

import json
import math
import statistics
import sys
import tempfile
import time
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from core.dxf import fast_bridge, reader


def generate_synthetic_dxf(n_entities: int) -> bytes:
    """Generate a valid R2010 ASCII DXF rich in circles, arcs, lines, and LWPOLYLINEs."""
    import io

    import ezdxf

    doc = ezdxf.new("R2010")
    doc.units = 4  # mm
    doc.layers.add("HOLES", color=1)
    doc.layers.add("OUTLINE", color=3)
    msp = doc.modelspace()
    for i in range(n_entities):
        row = i // 100
        col = i % 100
        cx = col * 20.0
        cy = row * 20.0
        kind = i % 4
        if kind == 0:
            msp.add_circle((cx, cy), radius=3.25, dxfattribs={"layer": "HOLES"})
        elif kind == 1:
            msp.add_arc(
                (cx, cy),
                radius=5.0,
                start_angle=0.0,
                end_angle=180.0,
                dxfattribs={"layer": "HOLES"},
            )
        elif kind == 2:
            msp.add_line((cx, cy), (cx + 12.0, cy + 6.0), dxfattribs={"layer": "OUTLINE"})
        else:
            msp.add_lwpolyline(
                [(cx, cy), (cx + 10.0, cy), (cx + 10.0, cy + 8.0), (cx, cy + 8.0)],
                close=True,
                dxfattribs={"layer": "OUTLINE"},
            )
    buf = io.StringIO()
    doc.write(buf)
    return buf.getvalue().encode("utf-8")


def _ext_close(a: dict[str, Any], b: dict[str, Any], tol: float = 1e-2) -> bool:
    for key in ("min", "max"):
        for x, y in zip(a[key], b[key], strict=True):
            if not math.isclose(float(x), float(y), abs_tol=tol):
                return False
    return True


def run_case(label: str, n_entities: int, repeats: int) -> None:
    data = generate_synthetic_dxf(n_entities)
    size_mb = len(data) / (1024 * 1024)

    with tempfile.NamedTemporaryFile(suffix=".dxf", delete=False) as tf:
        tf.write(data)
        dxf_path = tf.name

    try:
        import os

        py_times: list[float] = []
        py_payload: dict[str, Any] | None = None
        prev_engine = os.environ.get("AXCAD_DXF_ENGINE")
        os.environ["AXCAD_DXF_ENGINE"] = "python"
        try:
            for _ in range(repeats):
                t0 = time.perf_counter()
                py_payload = reader.parse_dxf(dxf_path)
                _ = json.dumps(py_payload)
                py_times.append(time.perf_counter() - t0)
        finally:
            if prev_engine is None:
                os.environ.pop("AXCAD_DXF_ENGINE", None)
            else:
                os.environ["AXCAD_DXF_ENGINE"] = prev_engine

        rs_json_times: list[float] = []
        rs_dict_times: list[float] = []
        rs_payload: dict[str, Any] | None = None
        for _ in range(repeats):
            t0 = time.perf_counter()
            raw = fast_bridge.parse_dxf_bytes_json(data)
            assert raw is not None, f"Rust fast-path unexpectedly fell back on {label}"
            t1 = time.perf_counter()
            rs_payload = json.loads(raw)
            t2 = time.perf_counter()
            rs_json_times.append(t1 - t0)
            rs_dict_times.append(t2 - t0)

        assert py_payload is not None and rs_payload is not None
        parity_ok = (
            py_payload["format"] == rs_payload["format"]
            and py_payload["units"] == rs_payload["units"]
            and py_payload["summary"]["entity_count"] == rs_payload["summary"]["entity_count"]
            and py_payload["summary"]["layer_count"] == rs_payload["summary"]["layer_count"]
            and _ext_close(py_payload["extents"], rs_payload["extents"])
        )

        py_med = statistics.median(py_times)
        rs_json_med = statistics.median(rs_json_times)
        rs_dict_med = statistics.median(rs_dict_times)
        print(
            f"| {label} | {size_mb:.2f} MB | {n_entities:,} | "
            f"{py_med:.3f} s | {rs_json_med:.3f} s ({py_med / rs_json_med:.1f}x) | "
            f"{rs_dict_med:.3f} s ({py_med / rs_dict_med:.1f}x) | "
            f"{'PASS' if parity_ok else 'FAIL'} |"
        )
        if not parity_ok:
            print("  PY summary:", py_payload["summary"], "extents:", py_payload["extents"])
            print("  RS summary:", rs_payload["summary"], "extents:", rs_payload["extents"])
    finally:
        Path(dxf_path).unlink(missing_ok=True)


def main() -> None:
    if not fast_bridge.is_available():
        raise SystemExit(
            "Rust library not found. Build it first:\n"
            "  cargo build --release --manifest-path crates/axcad-dxf-fast/Cargo.toml"
        )
    print(
        "| Case | DXF Size | Entities | ezdxf+json | Rust→JSON (speedup) | "
        "Rust→dict (speedup) | Parity |"
    )
    print("|---|---:|---:|---:|---:|---:|---|")
    run_case("small", 200, repeats=3)
    run_case("medium", 5_000, repeats=2)
    run_case("large", 25_000, repeats=1)


if __name__ == "__main__":
    main()
