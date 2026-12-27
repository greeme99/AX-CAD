"""12/23: the cutting simulation can send the cut stock height per grid point for a 3D depth map."""

from __future__ import annotations

from core.cam.mill25d import pocket
from core.cam.stock_sim import simulate_stock_removal
from core.cam.tools import DEFAULT_TOOLS


def test_heights_follow_the_grid_and_stay_out_of_the_summary() -> None:
    t = DEFAULT_TOOLS[1]
    tp = pocket(
        [(20, 20), (40, 20), (40, 40), (20, 40)],
        [],
        t,
        depth=5,
        stepdown=None,
        stepover=None,
        safe_z=25,
        top_z=20,
    )
    sim = simulate_stock_removal(
        tp.segments, tool_diameter_mm=6.0, blank_bbox=(0, 0, 0, 60, 60, 20), grid_step_mm=1.0
    )
    assert sim.heights is not None
    assert sim.heights.shape == sim.grid_shape == (61, 61)
    assert sim.heights[30, 30] == 15.0  # pocket floor
    assert sim.heights[0, 0] == 20.0  # untouched top
    assert "heights" not in sim.to_dict()


def test_api_sends_heights_only_when_asked_and_within_the_limit(client, world) -> None:
    h = world.h["designer"]
    setup_id = client.post(
        f"/api/documents/{world.doc}/cam/setups",
        headers=h,
        json={"kind": "MILL_25D", "post_target": "FANUC_MILL", "safe_z_mm": 25.0},
    ).json()["data"]["setup_id"]
    op = client.post(
        f"/api/cam/setups/{setup_id}/operations",
        headers=h,
        json={
            "op_type": "POCKET",
            "tool_code": "T01",
            "params": {"outer": [[0, 0], [100, 0], [100, 60], [0, 60]], "depth_mm": 10.0},
        },
    )
    assert op.status_code == 201
    url = f"/api/cam/setups/{setup_id}/simulate-stock"
    base = {"blank_bbox": [0, 0, -10, 100, 60, 0], "tool_diameter_mm": 10.0, "grid_step_mm": 2.0}

    plain = client.post(url, headers=h, json=base).json()["data"]
    assert "heights" not in plain

    data = client.post(url, headers=h, json={**base, "include_heights": True}).json()["data"]
    assert data["grid_shape"] == [51, 31]
    assert len(data["heights"]) == 51 and len(data["heights"][0]) == 31
    assert data["heights"][25][15] == -10.0

    big = client.post(url, headers=h, json={**base, "grid_step_mm": 0.3, "include_heights": True})
    assert big.status_code == 422
    assert big.json()["error"]["code"] == "CAM_LIMIT_EXCEEDED"


def _gear_outline() -> list[tuple[float, float]]:
    from core.geometry.gear import gear_profile

    return gear_profile(2.0, 20)


def test_outside_offset_stays_a_tool_radius_off_the_gear_teeth() -> None:
    """12/28 운영 (Playbook-03 G-2): the vertex offset of the m2 z20 outline swung into tooth gaps
    narrower than the tool, 3.5 mm into the teeth with a 6 mm end mill (0.4 mm with 2 mm)."""
    import itertools

    import numpy as np

    from core.cam.mill25d import clearance, offset_polygon

    loop = _gear_outline()
    for d in (6.0, 2.0):
        path = offset_polygon(loop, d / 2)
        assert path is not None
        pts = np.asarray([*path, path[0]])
        xy = np.concatenate(
            [a + (b - a) * np.linspace(0, 1, 20)[:, None] for a, b in itertools.pairwise(pts)]
        )
        assert clearance(xy, loop).min() >= d / 2 - 0.01


def test_rectangle_offset_is_unchanged() -> None:
    from core.cam.mill25d import offset_polygon

    sq = [(0.0, 0.0), (40.0, 0.0), (40.0, 20.0), (0.0, 20.0)]
    assert offset_polygon(sq, 3.0) == [(-3.0, -3.0), (43.0, -3.0), (43.0, 23.0), (-3.0, 23.0)]


def test_contour_gouges_flags_a_path_into_the_part() -> None:
    from core.cam.mill25d import ToolpathSegment, contour_gouges

    sq = [(0.0, 0.0), (40.0, 0.0), (40.0, 20.0), (0.0, 20.0)]
    clear = [ToolpathSegment("CUT", (-3.0, -3.0, -5.0), (43.0, -3.0, -5.0))]
    deep = [ToolpathSegment("CUT", (-3.0, -3.0, -5.0), (20.0, 1.0, -5.0))]  # ends 1 mm inside
    assert contour_gouges([sq], clear, 3.0) == (0, 0.0)
    n, worst = contour_gouges([sq], deep, 3.0)
    assert n > 0 and abs(worst - 4.0) < 0.05


def test_api_simulation_reports_gouges_of_a_profile(client, world, monkeypatch) -> None:
    """The panel said '과절삭이 없습니다' without a check: the gouge count came from a target map
    the route never built. A profile that cuts into its outline must be counted."""
    from backend.api import routes_cam
    from core.cam import mill25d

    h = world.h["designer"]
    setup_id = client.post(
        f"/api/documents/{world.doc}/cam/setups",
        headers=h,
        json={"kind": "MILL_25D", "post_target": "FANUC_MILL", "safe_z_mm": 25.0},
    ).json()["data"]["setup_id"]
    sq = [[0, 0], [40, 0], [40, 20], [0, 20]]
    params = {"loops": [sq], "depth_mm": 5.0, "side": "OUTSIDE"}
    url = f"/api/cam/setups/{setup_id}/simulate-stock"
    base = {"blank_bbox": [-10, -10, -5, 50, 30, 0], "tool_diameter_mm": 6.0, "grid_step_mm": 2.0}

    ok = client.post(
        f"/api/cam/setups/{setup_id}/operations",
        headers=h,
        json={"op_type": "CONTOUR", "tool_code": "T02", "params": params},
    )
    assert ok.status_code == 201, ok.text
    assert client.post(url, headers=h, json=base).json()["data"]["gouge_count"] == 0

    # the same profile cut with no offset (on the line): every cut point is a radius too close
    monkeypatch.setattr(
        routes_cam,
        "contour",
        lambda loops, tool, **k: mill25d.contour(loops, tool, **{**k, "side": "ON"}),
    )
    bad = client.post(
        f"/api/cam/setups/{setup_id}/operations",
        headers=h,
        json={"op_type": "CONTOUR", "tool_code": "T02", "params": params},
    )
    assert bad.status_code == 201, bad.text
    data = client.post(url, headers=h, json=base).json()["data"]
    assert data["gouge_count"] > 0
    assert abs(data["max_gouge_mm"] - 3.0) < 0.05
