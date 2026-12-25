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


@pytest.mark.skipif(not fast_bridge.is_available(), reason="Rust cdylib not built")
@pytest.mark.parametrize("tool_type", ["ENDMILL_FLAT", "ENDMILL_BALL"])
def test_rust_drop_cutter_parity_mill3d(monkeypatch: Any, tool_type: str) -> None:
    from core.cam.mill3d import finish_scallop, rough_3d, sample_height_map
    from core.cam.tools import CamTool

    hmap = sample_height_map(
        surface_fn=lambda x, y: 10.0 * np.sin(x * 0.1) * np.cos(y * 0.1),
        bbox=(0.0, 0.0, -10.0, 40.0, 30.0, 10.0),
        grid_step_mm=2.0,
    )
    tool = CamTool(
        tool_code="T1",
        tool_type=tool_type,
        diameter_mm=6.0,
        flutes=2,
        stepdown_mm=3.0,
        stepover_ratio=0.5,
        feed_xy_mm_min=600.0,
        feed_z_mm_min=200.0,
        spindle_rpm=6000,
    )

    monkeypatch.setenv("AXCAD_CAM_ENGINE", "python")
    py_rough = rough_3d(hmap, tool)
    py_fin = finish_scallop(hmap, tool, target_scallop_mm=0.5)

    monkeypatch.setenv("AXCAD_CAM_ENGINE", "rust")
    rs_rough = rough_3d(hmap, tool)
    rs_fin = finish_scallop(hmap, tool, target_scallop_mm=0.5)

    assert len(rs_rough.segments) == len(py_rough.segments)
    assert len(rs_fin.segments) == len(py_fin.segments)
    for a, b in zip(py_rough.segments, rs_rough.segments, strict=True):
        assert a.start == pytest.approx(b.start, abs=1e-9)
        assert a.end == pytest.approx(b.end, abs=1e-9)
    for a, b in zip(py_fin.segments, rs_fin.segments, strict=True):
        assert a.start == pytest.approx(b.start, abs=1e-9)
        assert a.end == pytest.approx(b.end, abs=1e-9)


@pytest.mark.skipif(not fast_bridge.is_available(), reason="Rust cdylib not built")
def test_rust_rasterize_height_map_parity(monkeypatch: Any) -> None:
    from OCP.BRepPrimAPI import BRepPrimAPI_MakeSphere

    from core.cam.mill3d import sample_height_map

    monkeypatch.setenv("AXCAD_CAM_ENGINE", "python")
    py_map = sample_height_map(shape=BRepPrimAPI_MakeSphere(20.0).Shape(), grid_step_mm=2.0)

    monkeypatch.setenv("AXCAD_CAM_ENGINE", "rust")
    rs_map = sample_height_map(shape=BRepPrimAPI_MakeSphere(20.0).Shape(), grid_step_mm=2.0)

    assert rs_map.z.shape == py_map.z.shape
    assert np.allclose(rs_map.z, py_map.z, atol=1e-9)


@pytest.mark.skipif(not fast_bridge.is_available(), reason="Rust cdylib not built")
def test_rust_gcode_verify_parity_and_fallback(monkeypatch: Any) -> None:
    from core.cam.gcode_verify import verify_gcode

    valid_nc = (
        "%\nO0001\n(TEST)\nG90 G17 G21\nS12000 M03\n"
        "G00 X0.0 Y0.0 Z20.0\nG01 X50.0 Y25.0 Z-5.0 F1000.0\n"
        "G02 X60.0 Y25.0 Z-5.0 I5.0 J0.0 F800.0\n"
        "G81 G98 X10.0 Y10.0 Z-8.0 R2.0 F300.0\nG80\nM05\nM30\n%\n"
    )
    monkeypatch.setenv("AXCAD_CAM_ENGINE", "python")
    py_ok = verify_gcode(valid_nc)
    monkeypatch.setenv("AXCAD_CAM_ENGINE", "rust")
    rs_ok = verify_gcode(valid_nc)
    assert rs_ok == py_ok
    assert rs_ok.ok is True

    # Out-of-bounds error falls back to Python with exact error message
    bad_nc = "G90\nS1000 M03\nG00 X999.0 Y0.0 Z0.0\n"
    monkeypatch.setenv("AXCAD_CAM_ENGINE", "python")
    py_bad = verify_gcode(bad_nc)
    monkeypatch.setenv("AXCAD_CAM_ENGINE", "rust")
    rs_bad = verify_gcode(bad_nc)
    assert rs_bad == py_bad
    assert rs_bad.ok is False
    assert rs_bad.errors


@pytest.mark.skipif(not fast_bridge.is_available(), reason="Rust cdylib not built")
def test_rust_post_fanuc_mill_parity(monkeypatch: Any) -> None:
    import math

    from core.cam.mill25d import pocket
    from core.cam.post import post_fanuc_mill
    from core.cam.tools import DEFAULT_TOOLS

    tool = DEFAULT_TOOLS[0]
    outer = [
        (40.0 * math.cos(2 * math.pi * i / 32), 40.0 * math.sin(2 * math.pi * i / 32))
        for i in range(32)
    ]
    tp = pocket(outer, [], tool, 6.0)
    assert len(tp.segments) >= 256

    monkeypatch.setenv("AXCAD_CAM_ENGINE", "python")
    py_nc = post_fanuc_mill([(tool, tp, "POCKET")])
    monkeypatch.setenv("AXCAD_CAM_ENGINE", "rust")
    rs_nc = post_fanuc_mill([(tool, tp, "POCKET")])
    assert rs_nc == py_nc

    from core.cam.post import post_generic_laser, post_heidenhain_tnc, post_siemens_840d

    for fn in (post_siemens_840d, post_heidenhain_tnc, post_generic_laser):
        monkeypatch.setenv("AXCAD_CAM_ENGINE", "python")
        py_d = fn([(tool, tp, "POCKET")])
        monkeypatch.setenv("AXCAD_CAM_ENGINE", "rust")
        rs_d = fn([(tool, tp, "POCKET")])
        assert rs_d == py_d

    from core.cam.post import post_fanuc_lathe

    monkeypatch.setenv("AXCAD_CAM_ENGINE", "python")
    py_l = post_fanuc_lathe([(tool, tp, "TURN", None)])
    monkeypatch.setenv("AXCAD_CAM_ENGINE", "rust")
    rs_l = post_fanuc_lathe([(tool, tp, "TURN", None)])
    assert rs_l == py_l
