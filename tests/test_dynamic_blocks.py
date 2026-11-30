"""Tests for dynamic block engine: param types, actions, grips, evaluation."""

import pytest

from core.dxf.dynamic_blocks import (
    ActionType,
    GripType,
    ParamBlockError,
    ParamType,
    evaluate_instance,
    validate_dynamic_block,
)

# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------


def _make_block(
    params: list | None = None,
    actions: list | None = None,
    grips: list | None = None,
    entities: list | None = None,
    states: list | None = None,
) -> dict:
    return {
        "name": "TEST_BLOCK",
        "label": "테스트 블록",
        "category": "기계",
        "base_point": "기준점 (0,0)",
        "states": states or [],
        "base_entities": entities
        or [
            {"type": "RECT", "x": "0", "y": "0", "w": "W", "h": "H"},
        ],
        "dynamic_params": params
        or [
            {"name": "W", "param_type": "Linear", "default": 100, "min": 10, "max": 5000},
            {"name": "H", "param_type": "Linear", "default": 60, "min": 10, "max": 5000},
        ],
        "actions": actions or [],
        "grips": grips or [],
    }


# ---------------------------------------------------------------------------
# Validation
# ---------------------------------------------------------------------------


class TestValidation:
    def test_basic_valid(self):
        defn = _make_block()
        v = validate_dynamic_block(defn)
        assert v["name"] == "TEST_BLOCK"
        assert len(v["dynamic_params"]) == 2

    def test_missing_name(self):
        defn = _make_block()
        defn["name"] = ""
        with pytest.raises(ParamBlockError):
            validate_dynamic_block(defn)

    def test_param_types(self):
        for pt in ParamType:
            p = {"name": "P1", "param_type": pt.value, "default": 0}
            if pt == ParamType.POINT:
                p["default_x"] = 0
                p["default_y"] = 0
            defn = _make_block(
                params=[p],
                entities=[{"type": "LINE", "x1": "0", "y1": "0", "x2": "10", "y2": "0"}],
            )
            v = validate_dynamic_block(defn)
            assert v["dynamic_params"][0]["param_type"] == pt.value

    def test_invalid_param_type(self):
        defn = _make_block(params=[{"name": "X", "param_type": "BOGUS"}])
        with pytest.raises(ParamBlockError):
            validate_dynamic_block(defn)

    def test_action_types(self):
        for at in ActionType:
            defn = _make_block(
                actions=[{"action_type": at.value, "trigger_param": "W", "entities": []}],
            )
            v = validate_dynamic_block(defn)
            assert v["actions"][0]["action_type"] == at.value

    def test_invalid_trigger_param(self):
        defn = _make_block(
            actions=[{"action_type": "Move", "trigger_param": "NONEXISTENT"}],
        )
        with pytest.raises(ParamBlockError):
            validate_dynamic_block(defn)

    def test_grip_validation(self):
        for gt in GripType:
            defn = _make_block(
                grips=[{"grip_type": gt.value, "param": "W", "position_x": "W", "position_y": "0"}],
            )
            v = validate_dynamic_block(defn)
            assert v["grips"][0]["grip_type"] == gt.value

    def test_eval_graph_built(self):
        defn = _make_block(
            actions=[
                {"action_type": "Move", "trigger_param": "W", "entities": [0]},
                {"action_type": "Scale", "trigger_param": "H", "entities": [0]},
            ],
        )
        v = validate_dynamic_block(defn)
        assert "W" in v["eval_graph"]
        assert "H" in v["eval_graph"]
        assert 0 in v["eval_graph"]["W"]
        assert 1 in v["eval_graph"]["H"]


# ---------------------------------------------------------------------------
# Evaluation
# ---------------------------------------------------------------------------


class TestEvaluation:
    def test_basic_eval(self):
        defn = validate_dynamic_block(_make_block())
        result = evaluate_instance(defn, {"W": 200, "H": 100})
        assert len(result["entities"]) == 1
        pts = result["entities"][0]["points"]
        assert pts[1][0] == pytest.approx(200)
        assert pts[2][1] == pytest.approx(100)

    def test_move_action(self):
        defn = validate_dynamic_block(
            _make_block(
                entities=[{"type": "LINE", "x1": "0", "y1": "0", "x2": "W", "y2": "0"}],
                actions=[
                    {
                        "action_type": "Move",
                        "trigger_param": "W",
                        "entities": [0],
                        "distance_x": "W",
                        "distance_y": "0",
                    }
                ],
            )
        )
        result = evaluate_instance(defn, {"W": 50, "H": 60})
        line = result["entities"][0]
        assert line["start"][0] == pytest.approx(50)
        assert line["end"][0] == pytest.approx(100)

    def test_scale_action(self):
        defn = validate_dynamic_block(
            _make_block(
                params=[
                    {"name": "W", "param_type": "Linear", "default": 100, "min": 10, "max": 5000},
                    {"name": "H", "param_type": "Linear", "default": 60, "min": 10, "max": 5000},
                    {"name": "S", "param_type": "Linear", "default": 2, "min": 0.1, "max": 10},
                ],
                entities=[{"type": "CIRCLE", "cx": "10", "cy": "10", "r": "5"}],
                actions=[
                    {
                        "action_type": "Scale",
                        "trigger_param": "S",
                        "entities": [0],
                        "base_point": [0, 0],
                        "scale_expr": "S",
                    }
                ],
            )
        )
        result = evaluate_instance(defn, {"W": 100, "H": 60, "S": 2})
        circle = result["entities"][0]
        assert circle["center"][0] == pytest.approx(20)
        assert circle["radius"] == pytest.approx(10)

    def test_rotate_action(self):
        defn = validate_dynamic_block(
            _make_block(
                params=[
                    {"name": "W", "param_type": "Linear", "default": 100, "min": 10, "max": 5000},
                    {"name": "H", "param_type": "Linear", "default": 60, "min": 10, "max": 5000},
                    {"name": "A", "param_type": "Rotation", "default": 90},
                ],
                entities=[{"type": "LINE", "x1": "0", "y1": "0", "x2": "10", "y2": "0"}],
                actions=[
                    {
                        "action_type": "Rotate",
                        "trigger_param": "A",
                        "entities": [0],
                        "base_point": [0, 0],
                        "angle_expr": "A",
                    }
                ],
            )
        )
        result = evaluate_instance(defn, {"W": 100, "H": 60, "A": 90})
        line = result["entities"][0]
        assert line["end"][0] == pytest.approx(0, abs=0.01)
        assert line["end"][1] == pytest.approx(10, abs=0.01)

    def test_flip_action(self):
        defn = validate_dynamic_block(
            _make_block(
                params=[
                    {"name": "W", "param_type": "Linear", "default": 100, "min": 10, "max": 5000},
                    {"name": "H", "param_type": "Linear", "default": 60, "min": 10, "max": 5000},
                    {"name": "F", "param_type": "Flip", "default": -1},
                ],
                entities=[{"type": "LINE", "x1": "0", "y1": "0", "x2": "10", "y2": "5"}],
                actions=[
                    {
                        "action_type": "Flip",
                        "trigger_param": "F",
                        "entities": [0],
                        "mirror_line": [[0, 0], [0, 1]],
                    }
                ],
            )
        )
        result = evaluate_instance(defn, {"W": 100, "H": 60, "F": -1})
        line = result["entities"][0]
        assert line["end"][0] == pytest.approx(-10)
        assert line["end"][1] == pytest.approx(5)

    def test_stretch_action(self):
        defn = validate_dynamic_block(
            _make_block(
                entities=[{"type": "LINE", "x1": "0", "y1": "0", "x2": "W", "y2": "0"}],
                actions=[
                    {
                        "action_type": "Stretch",
                        "trigger_param": "W",
                        "entities": [0],
                        "stretch_frame": [[40, -10], [200, -10], [200, 10], [40, 10]],
                        "distance_x": "W - 100",
                        "distance_y": "0",
                    }
                ],
            )
        )
        result = evaluate_instance(defn, {"W": 150, "H": 60})
        line = result["entities"][0]
        # start at (0,0) is outside frame, stays
        assert line["start"][0] == pytest.approx(0)
        # end at (150,0) is inside frame, moves by (50, 0)
        assert line["end"][0] == pytest.approx(200)

    def test_grips_computed(self):
        defn = validate_dynamic_block(
            _make_block(
                grips=[
                    {"grip_type": "Linear", "position_x": "W", "position_y": "0", "param": "W"},
                    {"grip_type": "Linear", "position_x": "0", "position_y": "H", "param": "H"},
                ],
            )
        )
        result = evaluate_instance(defn, {"W": 200, "H": 80})
        assert len(result["grips"]) == 2
        assert result["grips"][0]["x"] == pytest.approx(200)
        assert result["grips"][1]["y"] == pytest.approx(80)

    def test_visibility_states(self):
        defn = validate_dynamic_block(
            _make_block(
                entities=[
                    {"type": "LINE", "x1": "0", "y1": "0", "x2": "W", "y2": "0", "when": ["열림"]},
                    {"type": "CIRCLE", "cx": "0", "cy": "0", "r": "5", "when": ["닫힘"]},
                ],
                states=["열림", "닫힘"],
            )
        )
        r1 = evaluate_instance(defn, {"W": 100, "H": 60}, state="열림")
        assert len(r1["entities"]) == 1
        assert r1["entities"][0]["type"] == "LINE"

        r2 = evaluate_instance(defn, {"W": 100, "H": 60}, state="닫힘")
        assert len(r2["entities"]) == 1
        assert r2["entities"][0]["type"] == "CIRCLE"

    def test_param_clamping(self):
        defn = validate_dynamic_block(_make_block())
        result = evaluate_instance(defn, {"W": -999, "H": 99999})
        # W clamped to min=10, H clamped to max=5000
        assert result["param_values"]["W"] == pytest.approx(10)
        assert result["param_values"]["H"] == pytest.approx(5000)

    def test_flip_param(self):
        defn = validate_dynamic_block(
            _make_block(
                params=[
                    {"name": "W", "param_type": "Linear", "default": 100, "min": 10, "max": 5000},
                    {"name": "H", "param_type": "Linear", "default": 60, "min": 10, "max": 5000},
                    {"name": "F", "param_type": "Flip", "default": 1},
                ],
                entities=[{"type": "LINE", "x1": "0", "y1": "0", "x2": "10", "y2": "0"}],
            )
        )
        r1 = evaluate_instance(defn, {"W": 100, "H": 60, "F": 1})
        assert r1["param_values"]["F"] == pytest.approx(1)

        r2 = evaluate_instance(defn, {"W": 100, "H": 60, "F": -1})
        assert r2["param_values"]["F"] == pytest.approx(-1)

    def test_point_param(self):
        defn = validate_dynamic_block(
            _make_block(
                params=[
                    {"name": "W", "param_type": "Linear", "default": 100, "min": 10, "max": 5000},
                    {"name": "H", "param_type": "Linear", "default": 60, "min": 10, "max": 5000},
                    {"name": "P", "param_type": "Point", "default_x": 50, "default_y": 30},
                ],
                entities=[{"type": "LINE", "x1": "0", "y1": "0", "x2": "10", "y2": "0"}],
            )
        )
        result = evaluate_instance(defn, {"W": 100, "H": 60, "P_x": 25, "P_y": 15})
        assert result["param_values"]["P_x"] == pytest.approx(25)
        assert result["param_values"]["P_y"] == pytest.approx(15)


# ---------------------------------------------------------------------------
# Geometry transforms
# ---------------------------------------------------------------------------


class TestGeometryTransforms:
    def test_translate_circle(self):
        from core.dxf.dynamic_blocks import _translate_entity

        e = {"type": "CIRCLE", "center": [10, 20], "radius": 5}
        r = _translate_entity(e, 30, -10)
        assert r["center"] == [40, 10]
        assert r["radius"] == 5

    def test_scale_line(self):
        from core.dxf.dynamic_blocks import _scale_entity

        e = {"type": "LINE", "start": [0, 0], "end": [10, 0]}
        r = _scale_entity(e, 0, 0, 2)
        assert r["end"][0] == pytest.approx(20)

    def test_rotate_point(self):
        from core.dxf.dynamic_blocks import _rotate_entity

        e = {"type": "LINE", "start": [0, 0], "end": [10, 0]}
        r = _rotate_entity(e, 0, 0, 90)
        assert r["end"][0] == pytest.approx(0, abs=1e-9)
        assert r["end"][1] == pytest.approx(10, abs=1e-9)

    def test_mirror_line(self):
        from core.dxf.dynamic_blocks import _mirror_entity

        e = {"type": "LINE", "start": [0, 0], "end": [10, 5]}
        r = _mirror_entity(e, (0, 0), (0, 1))
        assert r["end"][0] == pytest.approx(-10)
        assert r["end"][1] == pytest.approx(5)

    def test_point_in_polygon(self):
        from core.dxf.dynamic_blocks import _point_in_polygon

        poly = [[0, 0], [10, 0], [10, 10], [0, 10]]
        assert _point_in_polygon(5, 5, poly) is True
        assert _point_in_polygon(15, 5, poly) is False
        assert _point_in_polygon(-1, -1, poly) is False

    def test_stretch_partial(self):
        from core.dxf.dynamic_blocks import _stretch_entity

        e = {"type": "LINE", "start": [0, 0], "end": [100, 0]}
        frame = [[40, -10], [200, -10], [200, 10], [40, 10]]
        r = _stretch_entity(e, frame, 50, 0)
        assert r["start"] == [0, 0]
        assert r["end"][0] == pytest.approx(150)

    def test_translate_lwpolyline(self):
        from core.dxf.dynamic_blocks import _translate_entity

        e = {"type": "LWPOLYLINE", "points": [[0, 0], [10, 0], [10, 10]], "closed": True}
        r = _translate_entity(e, 5, 5)
        assert r["points"][0] == [5, 5]
        assert r["points"][2] == [15, 15]

    def test_rotate_arc_angles(self):
        from core.dxf.dynamic_blocks import _rotate_entity

        e = {"type": "ARC", "center": [0, 0], "radius": 10, "start_angle": 0, "end_angle": 90}
        r = _rotate_entity(e, 0, 0, 45)
        assert r["start_angle"] == pytest.approx(45)
        assert r["end_angle"] == pytest.approx(135)

    def test_mirror_arc(self):
        from core.dxf.dynamic_blocks import _mirror_entity

        e = {"type": "ARC", "center": [10, 0], "radius": 5, "start_angle": 0, "end_angle": 90}
        r = _mirror_entity(e, (0, 0), (0, 1))
        assert r["center"][0] == pytest.approx(-10)
        assert r["start_angle"] == pytest.approx(90)
        assert r["end_angle"] == pytest.approx(180)
