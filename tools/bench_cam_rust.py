"""A/B benchmark: pure Python/NumPy dexel vs Rust C-ABI dexel kernel (core.cam.stock_sim)."""

from __future__ import annotations

import os
import statistics
import sys
import time
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from core.cam import fast_bridge
from core.cam.mill25d import ToolpathSegment
from core.cam.stock_sim import simulate_stock_removal


def make_toolpath(n_passes: int, width: float, height: float) -> list[ToolpathSegment]:
    segs: list[ToolpathSegment] = []
    dy = (height - 10.0) / max(1, n_passes - 1)
    for i in range(n_passes):
        y = 5.0 + i * dy
        x0, x1 = (5.0, width - 5.0) if i % 2 == 0 else (width - 5.0, 5.0)
        z = 10.0 - (i % 4) * 1.5
        segs.append(ToolpathSegment(kind="CUT", start=(x0, y, z), end=(x1, y, z)))
        if i + 1 < n_passes:
            yn = 5.0 + (i + 1) * dy
            segs.append(ToolpathSegment(kind="CUT", start=(x1, y, z), end=(x1, yn, z)))
    return segs


def run_case(
    label: str,
    n_passes: int,
    bbox: tuple[float, float, float, float, float, float],
    step: float,
    is_ball_nose: bool,
    repeats: int,
) -> None:
    segs = make_toolpath(n_passes, bbox[3], bbox[4])
    py_times: list[float] = []
    rs_times: list[float] = []
    py_res = None
    rs_res = None

    prev = os.environ.get("AXCAD_CAM_ENGINE")
    try:
        os.environ["AXCAD_CAM_ENGINE"] = "python"
        for _ in range(repeats):
            t0 = time.perf_counter()
            py_res = simulate_stock_removal(
                segs,
                tool_diameter_mm=8.0,
                blank_bbox=bbox,
                grid_step_mm=step,
                is_ball_nose=is_ball_nose,
            )
            py_times.append(time.perf_counter() - t0)

        os.environ["AXCAD_CAM_ENGINE"] = "rust"
        for _ in range(repeats):
            t0 = time.perf_counter()
            rs_res = simulate_stock_removal(
                segs,
                tool_diameter_mm=8.0,
                blank_bbox=bbox,
                grid_step_mm=step,
                is_ball_nose=is_ball_nose,
            )
            rs_times.append(time.perf_counter() - t0)
    finally:
        if prev is None:
            os.environ.pop("AXCAD_CAM_ENGINE", None)
        else:
            os.environ["AXCAD_CAM_ENGINE"] = prev

    assert py_res is not None and rs_res is not None
    assert py_res.heights is not None and rs_res.heights is not None
    parity = py_res.rapid_collision_count == rs_res.rapid_collision_count and np.allclose(
        py_res.heights, rs_res.heights, atol=1e-9
    )
    py_med = statistics.median(py_times)
    rs_med = statistics.median(rs_times)
    print(
        f"| {label} | {len(segs):,} segs | {py_res.grid_shape[0]}x{py_res.grid_shape[1]} | "
        f"{py_med:.3f} s | {rs_med:.3f} s ({py_med / rs_med:.1f}x) | "
        f"{'PASS' if parity else 'FAIL'} |"
    )


def main() -> None:
    if not fast_bridge.is_available():
        raise SystemExit(
            "Rust CAM library not found. Build it first:\n"
            "  cargo build --release --manifest-path crates/axcad-cam-fast/Cargo.toml"
        )
    print("| Case | Segments | Grid | Python/NumPy | Rust (speedup) | Parity |")
    print("|---|---:|---:|---:|---:|---|")
    run_case("flat_medium", 80, (0.0, 0.0, 0.0, 120.0, 100.0, 20.0), 1.0, False, repeats=3)
    run_case("ball_medium", 80, (0.0, 0.0, 0.0, 120.0, 100.0, 20.0), 1.0, True, repeats=3)
    run_case("ball_fine", 160, (0.0, 0.0, 0.0, 200.0, 160.0, 20.0), 0.75, True, repeats=2)


if __name__ == "__main__":
    main()
