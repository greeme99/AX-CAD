"""12/23 블록 편집기 통합: company templates carry the dynamic block editor's actions and grips,
and placing such a block runs them."""

from __future__ import annotations

import pytest

from core.dxf import dynamic_blocks as dyn
from core.dxf import param_blocks as pb

PLATE = {
    "name": "SLIDE_PLATE",
    "label": "구멍이 따라가는 판",
    "params": [pb._p("W", "폭", 100, 20, 500), pb._p("H", "높이", 50, 10, 300)],
    "entities": [
        {"type": "RECT", "x": "0", "y": "0", "w": "W", "h": "H"},
        {"type": "CIRCLE", "cx": "10", "cy": "10", "r": "3"},
    ],
}
MOVE_HOLE = {
    "actions": [
        {
            "action_type": "Move",
            "trigger_param": "W",
            "entities": [1],
            "distance_x": "W-20",
            "distance_y": "0",
        }
    ],
    "grips": [{"grip_type": "Linear", "position_x": "W", "position_y": "H/2", "param": "W"}],
}


def test_actions_run_on_the_drawn_block() -> None:
    t = pb.validate(PLATE)
    d = dyn.validate_template_dynamic(t, MOVE_HOLE)
    geoms = pb.instantiate(t, {"W": 200}, None)["geoms"]
    vals, _ = pb.values_of(t, {"W": 200}, None)
    out = dyn.apply_actions(geoms, d["actions"], vals, dyn.graph_order(d["actions"]))
    assert out[1]["center"] == [190.0, 10.0]
    assert out[0] == geoms[0]  # untouched


def test_an_action_with_no_entity_numbers_acts_on_all() -> None:
    t = pb.validate(PLATE)
    d = dyn.validate_template_dynamic(
        t,
        {
            "actions": [
                {"action_type": "Move", "trigger_param": "W", "distance_x": "5", "distance_y": "0"}
            ]
        },
    )
    vals, _ = pb.values_of(t, {}, None)
    out = dyn.apply_actions(pb.instantiate(t, {}, None)["geoms"], d["actions"], vals)
    assert out[0]["points"][0][:2] == [5.0, 0.0]
    assert out[1]["center"] == [15.0, 10.0]


@pytest.mark.parametrize(
    "bad",
    [
        {"actions": [{"action_type": "Array"}]},
        {"actions": [{"action_type": "Move", "distance_x": "5"}]},
        {"actions": [{"action_type": "Move", "trigger_param": "W", "distance_x": "open('x')"}]},
        {"actions": [{"action_type": "Move", "trigger_param": "W", "distance_x": "Q"}]},
        {
            "actions": [
                {
                    "action_type": "Scale",
                    "trigger_param": "W",
                    "base_point": ["a", 1],
                    "scale_expr": "2",
                }
            ]
        },
        {
            "actions": [
                {"action_type": "Flip", "trigger_param": "W", "mirror_line": [[0, 0], [0, 0]]}
            ]
        },
        {"actions": [{"action_type": "Stretch", "trigger_param": "W", "stretch_frame": [[0, 0]]}]},
        {"actions": [{"action_type": "Move", "trigger_param": "W", "entities": [True]}]},
        {"actions": [{"action_type": "Move", "trigger_param": "W", "entities": [-1]}]},
        {"actions": [{"action_type": "Move", "trigger_param": "Z"}]},
        {"grips": [{"position_x": "W", "action_index": 3}]},
        {"grips": [{"position_x": "nope"}]},
        {"actions": [], "other": 1},
        [],
    ],
)
def test_bad_dynamic_parts_are_refused(bad) -> None:
    with pytest.raises(pb.ParamBlockError):
        dyn.validate_template_dynamic(pb.validate(PLATE), bad)


def test_api_saves_and_places_with_actions(client, world) -> None:
    admin, h = world.h["admin"], world.h["designer"]
    r = client.put(
        "/api/param-blocks", json={"templates": [{**PLATE, "dynamic": MOVE_HOLE}]}, headers=admin
    )
    assert r.status_code == 200
    items = client.get("/api/param-blocks", headers=h).json()["data"]["items"]
    mine = next(t for t in items if t["name"] == "SLIDE_PLATE")
    assert mine["dynamic"]["actions"][0]["distance_x"] == "W-20"
    r = client.post(
        "/api/param-blocks/SLIDE_PLATE/instantiate", json={"values": {"W": 300}}, headers=h
    )
    assert r.status_code == 200
    assert r.json()["data"]["geoms"][1]["center"] == [290.0, 10.0]

    bad = {**PLATE, "dynamic": {"actions": [{"action_type": "Move", "distance_x": "Q"}]}}
    r = client.put("/api/param-blocks", json={"templates": [bad]}, headers=admin)
    assert r.status_code == 422
    assert (
        client.put(
            "/api/param-blocks", json={"templates": [{**PLATE, "dynamic": MOVE_HOLE}]}, headers=h
        ).status_code
        == 403
    )
