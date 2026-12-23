"""12/23: the G-code check reads each controller's own program (Fanuc, Siemens 840D, Heidenhain TNC)."""

from __future__ import annotations

import pytest

from core.cam.gcode_verify import verify_gcode
from core.cam.mill25d import contour, drill, pocket
from core.cam.post import post_fanuc_mill, post_heidenhain_tnc, post_siemens_840d
from core.cam.tools import DEFAULT_TOOLS

BLANK = (0.0, 0.0, 0.0, 60.0, 50.0, 20.0)


def _ops():
    t1, t2, t3 = DEFAULT_TOOLS[0], DEFAULT_TOOLS[1], DEFAULT_TOOLS[2]
    return [
        (t3, drill([(10, 10), (50, 10)], t3, depth=10, peck_mm=None, safe_z=20, top_z=20), "DRILL"),
        (
            t2,
            pocket(
                [(20, 20), (40, 20), (40, 40), (20, 40)],
                [],
                t2,
                depth=5,
                stepdown=None,
                stepover=None,
                safe_z=20,
                top_z=20,
            ),
            "POCKET",
        ),
        (
            t1,
            contour(
                [[(0, 0), (60, 0), (60, 50), (0, 50)]],
                t1,
                depth=20,
                stepdown=None,
                side="OUTSIDE",
                lead_in_r=0,
                safe_z=20,
                top_z=20,
            ),
            "CONTOUR",
        ),
    ]


@pytest.mark.parametrize("post", [post_fanuc_mill, post_siemens_840d, post_heidenhain_tnc])
def test_each_dialect_passes_and_cuts_the_same_stock(post) -> None:
    ref = verify_gcode(
        post_siemens_840d(_ops(), program_name="O0001"),
        blank_bbox=BLANK,
        tool_diameter_mm=6.0,
        grid_step_mm=1.0,
    )
    res = verify_gcode(
        post(_ops(), program_name="O0001"), blank_bbox=BLANK, tool_diameter_mm=6.0, grid_step_mm=1.0
    )
    assert res.ok, res.errors
    assert res.segment_count > 50
    assert res.max_rpm_seen == 6000
    assert res.stock_sim is not None and ref.stock_sim is not None
    assert res.stock_sim["rapid_collision_count"] == 0
    # Heidenhain block numbers and Fanuc G81 drilling are read as moves, so all three remove the same
    assert res.stock_sim["removed_volume_mm3"] == pytest.approx(
        ref.stock_sim["removed_volume_mm3"], rel=1e-6
    )
    assert res.stock_sim["removed_volume_mm3"] > 0


def test_first_approach_from_an_unknown_position_is_not_a_collision() -> None:
    nc = "G90 G21\nS3000 M03\nG00 X10.0 Y10.0 Z25.0\nG01 Z15.0 F100\nG01 X30.0 F300\nG00 Z25.0\nM30\n"
    res = verify_gcode(nc, blank_bbox=BLANK, tool_diameter_mm=6.0, grid_step_mm=1.0)
    assert res.ok, res.errors
    assert res.stock_sim is not None
    assert res.stock_sim["rapid_collision_count"] == 0
    assert res.stock_sim["removed_volume_mm3"] > 0


def test_a_rapid_into_the_stock_is_still_caught() -> None:
    nc = "G90 G21\nS3000 M03\nG00 X10.0 Y10.0 Z25.0\nG00 Z5.0\nM30\n"
    res = verify_gcode(nc, blank_bbox=BLANK, tool_diameter_mm=6.0, grid_step_mm=1.0)
    assert not res.ok
    assert any("rapid collision" in e for e in res.errors)


def test_canned_drilling_checks_depth_against_travel_limits() -> None:
    from core.cam.gcode_verify import MachineLimits

    nc = "G90\nS2000 M03\nG81 G98 X10.0 Y10.0 Z-400.0 R2.0 F100\nG80\nM30\n"
    res = verify_gcode(nc, limits=MachineLimits(z_min=-300.0))
    assert not res.ok
    assert any("Z=-400.000" in e for e in res.errors)


def test_api_verifies_in_the_setup_dialect(client, world) -> None:
    h = world.h["designer"]
    for post_target, marker in (("HEIDENHAIN_TNC", "BEGIN PGM"), ("SIEMENS_840D", "T=")):
        setup = client.post(
            f"/api/documents/{world.doc}/cam/setups",
            headers=h,
            json={"kind": "MILL_25D", "post_target": post_target, "safe_z_mm": 25.0},
        ).json()["data"]
        op = client.post(
            f"/api/cam/setups/{setup['setup_id']}/operations",
            headers=h,
            json={
                "op_type": "POCKET",
                "tool_code": "T01",
                "params": {"outer": [[0, 0], [100, 0], [100, 60], [0, 60]], "depth_mm": 10.0},
            },
        )
        assert op.status_code == 201
        nc = client.get(f"/api/cam/setups/{setup['setup_id']}/gcode", headers=h)
        assert marker in nc.text
        res = client.post(
            f"/api/cam/setups/{setup['setup_id']}/verify-gcode",
            headers=h,
            json={"blank_bbox": [0, 0, -10, 100, 60, 0], "tool_diameter_mm": 10.0},
        )
        assert res.status_code == 200
        data = res.json()["data"]
        assert data["post_target"] == post_target
        assert data["ok"], data["errors"]
        assert data["stock_sim"]["removed_volume_mm3"] > 0
