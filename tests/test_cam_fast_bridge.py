"""Parity and kill-switch tests for the optional Rust CAM dexel kernel."""

from __future__ import annotations

from typing import Any

import numpy as np
import pytest

from core.cam import fast_bridge
from core.cam.mill25d import ToolpathSegment
from core.cam.stock_sim import simulate_stock_removal


def _sample_segments() -> list[ToolpathSegment]:
    segs: list[ToolpathSegment] = []
    # Zig-zag facing / pocket pass
    for i in range(12):
        y = 5.0 + i * 4.0
        x0, x1 = (5.0, 75.0) if i % 2 == 0 else (75.0, 5.0)
        z = 12.0 - (i % 3) * 2.0
        segs.append(ToolpathSegment(kind="CUT", start=(x0, y, z), end=(x1, y, z)))
    # One safe upward retract and one colliding rapid move
    segs.append(ToolpathSegment(kind="RAPID", start=(75.0, 49.0, 10.0), end=(75.0, 49.0, 30.0)))
    segs.append(ToolpathSegment(kind="RAPID", start=(10.0, 2.0, 15.0), end=(70.0, 2.0, 15.0)))
    return segs


@pytest.mark.skipif(not fast_bridge.is_available(), reason="Rust cdylib not built")
@pytest.mark.parametrize("is_ball_nose", [False, True])
def test_rust_parity_with_python_dexel(monkeypatch: Any, is_ball_nose: bool) -> None:
    segs = _sample_segments()
    bbox = (0.0, 0.0, 0.0, 80.0, 60.0, 20.0)

    monkeypatch.setenv("AXCAD_CAM_ENGINE", "python")
    py_res = simulate_stock_removal(
        segs,
        tool_diameter_mm=8.0,
        blank_bbox=bbox,
        grid_step_mm=1.0,
        is_ball_nose=is_ball_nose,
    )

    monkeypatch.setenv("AXCAD_CAM_ENGINE", "rust")
    rs_res = simulate_stock_removal(
        segs,
        tool_diameter_mm=8.0,
        blank_bbox=bbox,
        grid_step_mm=1.0,
        is_ball_nose=is_ball_nose,
    )

    assert rs_res.grid_shape == py_res.grid_shape
    assert rs_res.rapid_collision_count == py_res.rapid_collision_count
    assert rs_res.initial_volume_mm3 == pytest.approx(py_res.initial_volume_mm3, abs=1e-9)
    assert rs_res.removed_volume_mm3 == pytest.approx(py_res.removed_volume_mm3, abs=1e-6)
    assert rs_res.remaining_volume_mm3 == pytest.approx(py_res.remaining_volume_mm3, abs=1e-6)
    assert py_res.heights is not None and rs_res.heights is not None
    assert np.allclose(rs_res.heights, py_res.heights, atol=1e-9)


def test_kill_switch_disables_rust(monkeypatch: Any) -> None:
    stock = np.full((10, 10), 10.0, dtype=np.float64)
    monkeypatch.setenv("AXCAD_CAM_ENGINE", "python")
    assert (
        fast_bridge.run_stock_sim_fast(
            [],
            tool_diameter_mm=4.0,
            xmin=0.0,
            ymin=0.0,
            zmin=0.0,
            xmax=10.0,
            ymax=10.0,
            zmax=10.0,
            step=1.0,
            is_ball_nose=False,
            stock_z=stock,
        )
        is None
    )
