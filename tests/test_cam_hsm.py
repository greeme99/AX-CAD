"""CAM NX-level upgrade tests: C11 HSM, C12 enhanced FBM, C13 multi-setup, C14 optimization."""

from __future__ import annotations

import math

import pytest

from core.cam.hsm import adaptive_clearing, spiral_pocket, thread_mill, trochoidal_slot
from core.cam.optimize import (
    MachineProfile,
    SetupEntry,
    SetupPlan,
    StockDefinition,
    TaylorParams,
    WCSDefinition,
    chip_load_analysis,
    cutting_speed,
    optimize_feed,
    rpm_from_speed,
)
from core.cam.recognize_nx import auto_process_plan
from core.cam.tools import CamError, CamTool

FLAT10 = CamTool(
    tool_code="T01",
    tool_type="ENDMILL_FLAT",
    diameter_mm=10.0,
    flutes=4,
    spindle_rpm=8000,
    feed_xy_mm_min=2000.0,
    feed_z_mm_min=500.0,
    stepdown_mm=3.0,
    stepover_ratio=0.4,
)

FLAT6 = CamTool(
    tool_code="T02",
    tool_type="ENDMILL_FLAT",
    diameter_mm=6.0,
    flutes=2,
    spindle_rpm=12000,
    feed_xy_mm_min=1500.0,
    feed_z_mm_min=400.0,
    stepdown_mm=2.0,
    stepover_ratio=0.35,
)


# --- C11: HSM Toolpath Strategies ---


class TestTrochoidalSlot:
    def test_basic_slot(self) -> None:
        res = trochoidal_slot(
            (0.0, 0.0),
            (100.0, 0.0),
            FLAT10,
            slot_width=15.0,
            depth=6.0,
            stepdown=3.0,
        )
        assert res.z_passes == 2
        assert res.cut_length_mm > 100.0
        assert len(res.segments) > 50
        arc_segs = [s for s in res.segments if s.kind == "ARC_CCW"]
        assert len(arc_segs) > 10

    def test_slot_too_narrow_raises(self) -> None:
        with pytest.raises(CamError, match="slot width must exceed"):
            trochoidal_slot(
                (0.0, 0.0),
                (50.0, 0.0),
                FLAT10,
                slot_width=8.0,
                depth=5.0,
            )

    def test_zero_length_slot_raises(self) -> None:
        with pytest.raises(CamError, match="slot start and end must be distinct"):
            trochoidal_slot(
                (10.0, 10.0),
                (10.0, 10.0),
                FLAT10,
                slot_width=15.0,
                depth=5.0,
            )


class TestAdaptiveClearing:
    def test_square_pocket(self) -> None:
        outer = [(0, 0), (60, 0), (60, 60), (0, 60)]
        res = adaptive_clearing(outer, None, FLAT10, depth=6.0, stepdown=3.0)
        assert res.z_passes == 2
        assert res.cut_length_mm > 100.0
        assert len(res.segments) > 20

    def test_with_island(self) -> None:
        outer = [(0, 0), (80, 0), (80, 80), (0, 80)]
        island = [(30, 30), (50, 30), (50, 50), (30, 50)]
        res = adaptive_clearing(outer, [island], FLAT10, depth=3.0)
        assert res.cut_length_mm > 50.0

    def test_tool_too_large_raises(self) -> None:
        tiny = [(0, 0), (3, 0), (3, 3), (0, 3)]
        with pytest.raises(CamError, match="too large|tool diameter"):
            adaptive_clearing(tiny, None, FLAT10, depth=5.0)


class TestSpiralPocket:
    def test_circular_region(self) -> None:
        pts = [
            (20 * math.cos(a), 20 * math.sin(a)) for a in [i * 2 * math.pi / 36 for i in range(36)]
        ]
        res = spiral_pocket(pts, FLAT6, depth=4.0, stepdown=2.0)
        assert res.z_passes == 2
        assert res.cut_length_mm > 50.0

    def test_tool_too_large_raises(self) -> None:
        tiny = [(0, 0), (2, 0), (2, 2), (0, 2)]
        with pytest.raises(CamError, match="too large|tool diameter"):
            spiral_pocket(tiny, FLAT10, depth=3.0)


class TestThreadMill:
    def test_internal_thread(self) -> None:
        res = thread_mill(
            (0.0, 0.0),
            FLAT6,
            major_diameter_mm=20.0,
            pitch_mm=2.5,
            depth_mm=15.0,
            thread_type="INTERNAL",
        )
        assert len(res.segments) > 50
        z_coords = [s.end[2] for s in res.segments if s.kind == "CUT"]
        assert min(z_coords) < -10.0

    def test_external_thread(self) -> None:
        res = thread_mill(
            (0.0, 0.0),
            FLAT6,
            major_diameter_mm=30.0,
            pitch_mm=1.5,
            depth_mm=10.0,
            thread_type="EXTERNAL",
        )
        assert len(res.segments) > 20

    def test_tool_too_large_raises(self) -> None:
        with pytest.raises(CamError, match="too large|tool diameter"):
            thread_mill(
                (0.0, 0.0),
                FLAT10,
                major_diameter_mm=10.0,
                pitch_mm=1.0,
                depth_mm=5.0,
                thread_type="INTERNAL",
            )


# --- C14: Taylor Tool Life & Optimization ---


class TestTaylorToolLife:
    def test_life_minutes(self) -> None:
        tp = TaylorParams(n=0.25, C=200.0)
        life = tp.life_minutes(100.0)
        expected = (200.0 / 100.0) ** (1.0 / 0.25)
        assert life == pytest.approx(expected, rel=1e-6)

    def test_max_speed_for_life(self) -> None:
        tp = TaylorParams(n=0.25, C=200.0)
        v = tp.max_speed_for_life(30.0)
        assert v == pytest.approx(200.0 / (30.0**0.25), rel=1e-6)

    def test_cutting_speed_formula(self) -> None:
        v = cutting_speed(10.0, 8000)
        assert v == pytest.approx(math.pi * 10.0 * 8000 / 1000, rel=1e-9)

    def test_rpm_roundtrip(self) -> None:
        v = 150.0
        rpm = rpm_from_speed(10.0, v)
        v2 = cutting_speed(10.0, rpm)
        assert abs(v2 - v) < 1.0


class TestChipLoadAnalysis:
    def test_basic(self) -> None:
        result = chip_load_analysis(FLAT10)
        assert result.fz_mm > 0
        assert result.mrr_cm3_min > 0
        assert result.engagement_angle_deg > 0

    def test_chip_thinning_at_low_stepover(self) -> None:
        result = chip_load_analysis(FLAT10, stepover_mm=1.0)
        assert result.chip_thinning_factor > 1.0

    def test_full_engagement_no_thinning(self) -> None:
        result = chip_load_analysis(FLAT10, stepover_mm=10.0)
        assert result.chip_thinning_factor == pytest.approx(1.0, abs=0.01)

    def test_tool_life_with_material(self) -> None:
        result = chip_load_analysis(FLAT10, material_group="ALUMINUM")
        assert result.tool_life_min is not None
        assert result.tool_life_min >= 15.0


class TestOptimizeFeed:
    def test_basic_steel(self) -> None:
        result = optimize_feed(FLAT10, material_group="STEEL", target_life_min=30.0)
        assert result.optimized_feed_mm_min > 0
        assert result.optimized_rpm > 0
        assert result.tool_life_min is not None
        assert result.tool_life_min >= 29.0

    def test_aluminum_faster(self) -> None:
        steel = optimize_feed(FLAT10, material_group="STEEL", target_life_min=30.0)
        alum = optimize_feed(FLAT10, material_group="ALUMINUM", target_life_min=30.0)
        assert alum.optimized_rpm >= steel.optimized_rpm

    def test_engagement_capped(self) -> None:
        result = optimize_feed(FLAT10, max_engagement_deg=45.0)
        assert result.actual_fz_mm > 0


class TestMachineProfile:
    def test_check_position(self) -> None:
        mp = MachineProfile(name="Test3AX")
        assert mp.check_position(0.0, 0.0, 0.0) == []
        violations = mp.check_position(600.0, 0.0, 0.0)
        assert len(violations) == 1

    def test_check_rotary(self) -> None:
        mp = MachineProfile(
            name="Test5AX",
            machine_type="MILL_5AX",
            a_travel=(-120.0, 120.0),
            c_travel=(-360.0, 360.0),
        )
        assert mp.check_rotary(a=90.0, c=180.0) == []
        assert len(mp.check_rotary(a=150.0)) == 1

    def test_cycle_time_dynamics(self) -> None:
        mp = MachineProfile(name="Test3AX")
        ct = mp.cycle_time_with_dynamics(
            cut_length_mm=1000.0,
            rapid_length_mm=200.0,
            plunge_length_mm=50.0,
            feed_xy=2000.0,
            feed_z=500.0,
            n_tool_changes=2,
        )
        assert ct["total_time_s"] > 0
        assert ct["tool_change_time_s"] == pytest.approx(10.0)
        assert ct["cut_time_s"] > ct["rapid_time_s"]


class TestWCSAndSetup:
    def test_wcs_definition(self) -> None:
        wcs = WCSDefinition("G54", origin=(100.0, 50.0, 0.0))
        d = wcs.to_dict()
        assert d["wcs_id"] == "G54"
        assert d["origin"] == [100.0, 50.0, 0.0]

    def test_stock_definition(self) -> None:
        stock = StockDefinition(
            stock_type="BOX",
            bbox=(0.0, 0.0, 0.0, 100.0, 80.0, 30.0),
            margin_mm=2.0,
        )
        d = stock.to_dict()
        assert d["stock_type"] == "BOX"
        assert d["margin_mm"] == 2.0

    def test_setup_plan(self) -> None:
        plan = SetupPlan(
            setups=[
                SetupEntry(
                    setup_number=1,
                    wcs=WCSDefinition("G54"),
                    stock=StockDefinition(stock_type="BOX", bbox=(0, 0, 0, 100, 80, 30)),
                    description="Top face",
                    operations=["POCKET", "DRILL"],
                ),
                SetupEntry(
                    setup_number=2,
                    wcs=WCSDefinition("G55", origin=(0, 0, 30), rotation_deg=(180, 0, 0)),
                    stock=StockDefinition(stock_type="BOX", bbox=(0, 0, 0, 100, 80, 30)),
                    description="Bottom face",
                    operations=["CONTOUR"],
                ),
            ]
        )
        d = plan.to_dict()
        assert len(d["setups"]) == 2
        assert d["setups"][1]["wcs"]["wcs_id"] == "G55"


# --- C12: Auto Process Plan ---


class TestAutoProcessPlan:
    def test_hole_process(self) -> None:
        features = {
            "holes": [{"diameter_mm": 10.0, "depth_mm": 40.0}],
            "pockets": [],
            "slots": [],
            "bosses": [],
            "chamfers": [],
        }
        plan = auto_process_plan(features)
        assert len(plan) == 1
        assert plan[0]["op_type"] == "DRILL"
        assert plan[0]["notes"] == "peck drill"

    def test_large_hole_helical(self) -> None:
        features = {
            "holes": [{"diameter_mm": 40.0, "depth_mm": 15.0}],
            "pockets": [],
            "slots": [],
            "bosses": [],
            "chamfers": [],
        }
        plan = auto_process_plan(features)
        assert plan[0]["op_type"] == "CONTOUR"
        assert "helical bore" in plan[0]["notes"]

    def test_slot_trochoidal(self) -> None:
        features = {
            "holes": [],
            "slots": [{"width_mm": 12.0, "depth_mm": 8.0}],
            "pockets": [],
            "bosses": [],
            "chamfers": [],
        }
        plan = auto_process_plan(features)
        assert plan[0]["op_type"] == "TROCHOIDAL_SLOT"

    def test_large_pocket_adaptive(self) -> None:
        features = {
            "holes": [],
            "slots": [],
            "pockets": [{"area_mm2": 5000.0, "depth_mm": 10.0}],
            "bosses": [],
            "chamfers": [],
        }
        plan = auto_process_plan(features)
        assert plan[0]["op_type"] == "ADAPTIVE_POCKET"

    def test_boss_contour(self) -> None:
        features = {
            "holes": [],
            "slots": [],
            "pockets": [],
            "bosses": [{"diameter_mm": 30.0, "height_mm": 10.0}],
            "chamfers": [],
        }
        plan = auto_process_plan(features)
        assert plan[0]["op_type"] == "CONTOUR"

    def test_chamfer_mill(self) -> None:
        features = {
            "holes": [],
            "slots": [],
            "pockets": [],
            "bosses": [],
            "chamfers": [
                {
                    "outer_diameter_mm": 12.0,
                    "inner_diameter_mm": 8.0,
                    "angle_deg": 45.0,
                    "depth_mm": 2.0,
                }
            ],
        }
        plan = auto_process_plan(features)
        assert plan[0]["op_type"] == "CHAMFER_MILL"


# --- API Integration ---


def test_hsm_api_trochoidal(client, world) -> None:
    """API: TROCHOIDAL_SLOT op type dispatches correctly."""
    h = world.h["designer"]
    doc_id = world.doc
    s_res = client.post(
        f"/api/documents/{doc_id}/cam/setups",
        headers=h,
        json={"kind": "MILL_25D", "safe_z_mm": 20.0},
    )
    assert s_res.status_code == 201
    sid = s_res.json()["data"]["setup_id"]

    op_res = client.post(
        f"/api/cam/setups/{sid}/operations",
        headers=h,
        json={
            "op_type": "TROCHOIDAL_SLOT",
            "tool_code": "T01",
            "params": {
                "start": [0, 0],
                "end": [80, 0],
                "slot_width_mm": 15.0,
                "depth_mm": 6.0,
            },
        },
    )
    assert op_res.status_code == 201
    data = op_res.json()["data"]
    assert data["cut_length_mm"] > 80.0


def test_hsm_api_adaptive(client, world) -> None:
    """API: ADAPTIVE_CLEAR op type."""
    h = world.h["designer"]
    doc_id = world.doc
    s_res = client.post(
        f"/api/documents/{doc_id}/cam/setups",
        headers=h,
        json={"kind": "MILL_25D", "safe_z_mm": 20.0},
    )
    assert s_res.status_code == 201
    sid = s_res.json()["data"]["setup_id"]

    op_res = client.post(
        f"/api/cam/setups/{sid}/operations",
        headers=h,
        json={
            "op_type": "ADAPTIVE_CLEAR",
            "tool_code": "T01",
            "params": {
                "outer": [[0, 0], [60, 0], [60, 60], [0, 60]],
                "depth_mm": 6.0,
            },
        },
    )
    assert op_res.status_code == 201


def test_optimize_feed_api(client, world) -> None:
    """API: optimize-feed endpoint."""
    h = world.h["designer"]
    res = client.post(
        "/api/cam/optimize-feed",
        headers=h,
        json={"tool_code": "T01", "material_group": "STEEL", "target_life_min": 30.0},
    )
    assert res.status_code == 200
    data = res.json()["data"]
    assert data["optimized_feed_mm_min"] > 0
    assert data["tool_life_min"] >= 29.0


def test_chip_load_api(client, world) -> None:
    """API: chip-load endpoint."""
    h = world.h["designer"]
    res = client.post(
        "/api/cam/chip-load",
        headers=h,
        json={"tool_code": "T01", "stepover_mm": 2.0},
    )
    assert res.status_code == 200
    data = res.json()["data"]
    assert data["fz_mm"] > 0
    assert data["chip_thinning_factor"] > 1.0
