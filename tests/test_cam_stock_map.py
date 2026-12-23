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
