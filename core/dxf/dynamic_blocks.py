"""Phase 2: Dynamic block engine — AutoCAD-level parametric block instances.

Builds on param_blocks.py templates, adding:
- Parameter types (Point, Linear, Polar, XY, Rotation, Flip, Lookup, Alignment)
- Action types (Move, Scale, Stretch, Rotate, Flip, Array, Lookup)
- Evaluation graph: parameter → action → geometry change
- Grips on instances (parameter manipulation handles)
- Per-instance parameter overrides (single block def, many instances)
"""

from __future__ import annotations

import math
from decimal import Decimal
from enum import Enum
from typing import Any

from core.dxf.param_blocks import (
    MAX_GEOMS,
    MAX_PARAMS,
    PARAM_RE,
    ParamBlockError,
    _ev,
    _formula,
    _geom,
    _num,
)

MAX_ACTIONS = 50
MAX_GRIPS = 20
MAX_LOOKUP_ROWS = 100


class ParamType(str, Enum):
    POINT = "Point"
    LINEAR = "Linear"
    POLAR = "Polar"
    XY = "XY"
    ROTATION = "Rotation"
    FLIP = "Flip"
    LOOKUP = "Lookup"
    ALIGNMENT = "Alignment"


class ActionType(str, Enum):
    MOVE = "Move"
    SCALE = "Scale"
    STRETCH = "Stretch"
    POLAR_STRETCH = "PolarStretch"
    ROTATE = "Rotate"
    FLIP = "Flip"
    ARRAY = "Array"
    LOOKUP = "Lookup"


class GripType(str, Enum):
    STANDARD = "Standard"
    LINEAR = "Linear"
    POLAR = "Polar"
    ROTATION = "Rotation"
    FLIP = "Flip"
    ALIGNMENT = "Alignment"
    LOOKUP = "Lookup"


# ---------------------------------------------------------------------------
# Dynamic parameter definition
# ---------------------------------------------------------------------------


def _validate_param_def(p: dict[str, Any]) -> dict[str, Any]:
    """Validate and normalize a dynamic parameter definition."""
    name = p.get("name", "")
    if not PARAM_RE.fullmatch(str(name)):
        raise ParamBlockError(f"파라미터 이름 오류: {name}")
    ptype = p.get("param_type", "Linear")
    try:
        ptype = ParamType(ptype)
    except ValueError:
        raise ParamBlockError(f"파라미터 유형 오류: {ptype}")

    out: dict[str, Any] = {
        "name": name,
        "param_type": ptype.value,
        "label": p.get("label", name),
    }

    if ptype == ParamType.FLIP:
        out["default"] = 1 if p.get("default", 1) >= 0 else -1
    elif ptype == ParamType.LOOKUP:
        rows = p.get("lookup_rows", [])
        if not isinstance(rows, list) or len(rows) > MAX_LOOKUP_ROWS:
            raise ParamBlockError("Lookup 행은 100개 이내")
        out["lookup_rows"] = rows
        out["default"] = p.get("default", 0)
    elif ptype == ParamType.POINT:
        out["default_x"] = float(p.get("default_x", 0))
        out["default_y"] = float(p.get("default_y", 0))
    elif ptype == ParamType.ROTATION:
        out["default"] = float(p.get("default", 0))
        out["base_angle"] = float(p.get("base_angle", 0))
    elif ptype == ParamType.ALIGNMENT:
        out["default"] = float(p.get("default", 0))
    else:
        for k in ("default", "min", "max"):
            out[k] = float(p.get(k, 0))
        if "min" in out and "max" in out and out["min"] > out["max"]:
            raise ParamBlockError(f"{name}: min > max")

    return out


# ---------------------------------------------------------------------------
# Action definition
# ---------------------------------------------------------------------------


def _validate_action_def(a: dict[str, Any], param_names: set[str]) -> dict[str, Any]:
    """Validate and normalize an action definition."""
    atype = a.get("action_type", "Move")
    try:
        atype = ActionType(atype)
    except ValueError:
        raise ParamBlockError(f"액션 유형 오류: {atype}")

    out: dict[str, Any] = {
        "action_type": atype.value,
        "entities": a.get("entities", []),
    }

    # Parameter references
    trigger = a.get("trigger_param", "")
    if trigger and trigger not in param_names:
        raise ParamBlockError(f"액션의 트리거 파라미터 없음: {trigger}")
    out["trigger_param"] = trigger

    if atype == ActionType.MOVE:
        out["distance_x"] = a.get("distance_x", "0")
        out["distance_y"] = a.get("distance_y", "0")
    elif atype == ActionType.SCALE:
        out["base_point"] = a.get("base_point", [0, 0])
        out["scale_expr"] = a.get("scale_expr", "1")
    elif atype == ActionType.STRETCH:
        out["stretch_frame"] = a.get("stretch_frame", [])
        out["distance_x"] = a.get("distance_x", "0")
        out["distance_y"] = a.get("distance_y", "0")
    elif atype == ActionType.POLAR_STRETCH:
        out["base_point"] = a.get("base_point", [0, 0])
        out["stretch_frame"] = a.get("stretch_frame", [])
    elif atype == ActionType.ROTATE:
        out["base_point"] = a.get("base_point", [0, 0])
        out["angle_expr"] = a.get("angle_expr", "0")
    elif atype == ActionType.FLIP:
        out["mirror_line"] = a.get("mirror_line", [[0, 0], [0, 1]])
    elif atype == ActionType.ARRAY:
        out["array_type"] = a.get("array_type", "rectangular")
        out["count_expr"] = a.get("count_expr", "1")
        out["column_offset"] = a.get("column_offset", "0")
        out["row_offset"] = a.get("row_offset", "0")
    elif atype == ActionType.LOOKUP:
        out["lookup_param"] = a.get("lookup_param", "")
        out["property_map"] = a.get("property_map", {})

    return out


# ---------------------------------------------------------------------------
# Grip definition
# ---------------------------------------------------------------------------


def _validate_grip_def(g: dict[str, Any], param_names: set[str]) -> dict[str, Any]:
    gtype = g.get("grip_type", "Standard")
    try:
        gtype = GripType(gtype)
    except ValueError:
        raise ParamBlockError(f"그립 유형 오류: {gtype}")

    out: dict[str, Any] = {
        "grip_type": gtype.value,
        "position_x": g.get("position_x", "0"),
        "position_y": g.get("position_y", "0"),
    }

    param = g.get("param", "")
    if param and param not in param_names:
        raise ParamBlockError(f"그립의 파라미터 없음: {param}")
    out["param"] = param
    out["action_index"] = g.get("action_index")
    out["tooltip"] = g.get("tooltip", "")

    return out


# ---------------------------------------------------------------------------
# Dynamic block definition
# ---------------------------------------------------------------------------


def validate_dynamic_block(defn: dict[str, Any]) -> dict[str, Any]:
    """Validate a complete dynamic block definition.

    A dynamic block def contains:
    - base template fields (name, label, category, params, entities, states)
    - dynamic_params: list of parameter defs with types
    - actions: list of action defs
    - grips: list of grip defs
    - eval_graph: adjacency list (param → actions)
    """
    # Base template params (reuse existing validation)
    name = defn.get("name", "")
    if not name or not isinstance(name, str):
        raise ParamBlockError("블록 이름 필수")

    dyn_params = defn.get("dynamic_params", [])
    if len(dyn_params) > MAX_PARAMS:
        raise ParamBlockError(f"동적 파라미터는 {MAX_PARAMS}개 이내")

    validated_params = []
    param_names: set[str] = set()
    for p in dyn_params:
        vp = _validate_param_def(p)
        validated_params.append(vp)
        param_names.add(vp["name"])

    actions = defn.get("actions", [])
    if len(actions) > MAX_ACTIONS:
        raise ParamBlockError(f"액션은 {MAX_ACTIONS}개 이내")
    validated_actions = [_validate_action_def(a, param_names) for a in actions]

    grips = defn.get("grips", [])
    if len(grips) > MAX_GRIPS:
        raise ParamBlockError(f"그립은 {MAX_GRIPS}개 이내")
    validated_grips = [_validate_grip_def(g, param_names) for g in grips]

    # Build evaluation graph: param_name → [action indices]
    eval_graph: dict[str, list[int]] = {}
    for i, a in enumerate(validated_actions):
        trigger = a.get("trigger_param", "")
        if trigger:
            eval_graph.setdefault(trigger, []).append(i)

    return {
        "name": name,
        "label": defn.get("label", name),
        "category": defn.get("category", "기계"),
        "base_point": defn.get("base_point", "기준점 (0,0)"),
        "base_entities": defn.get("base_entities", []),
        "states": defn.get("states", []),
        "dynamic_params": validated_params,
        "actions": validated_actions,
        "grips": validated_grips,
        "eval_graph": eval_graph,
    }


# ---------------------------------------------------------------------------
# Instance evaluation: apply parameter values → geometry
# ---------------------------------------------------------------------------


def _apply_move(
    entities: list[dict[str, Any]],
    action: dict[str, Any],
    env: dict[str, Decimal],
    affected: list[int],
) -> list[dict[str, Any]]:
    """Apply Move action to affected entity indices."""
    dx = _ev(action["distance_x"], env)
    dy = _ev(action["distance_y"], env)
    out = list(entities)
    for idx in affected:
        if idx >= len(out):
            continue
        e = dict(out[idx])
        e = _translate_entity(e, dx, dy)
        out[idx] = e
    return out


def _apply_scale(
    entities: list[dict[str, Any]],
    action: dict[str, Any],
    env: dict[str, Decimal],
    affected: list[int],
) -> list[dict[str, Any]]:
    bp = action["base_point"]
    bx, by = float(bp[0]), float(bp[1])
    s = _ev(action["scale_expr"], env)
    if abs(s) < 1e-9:
        return entities
    out = list(entities)
    for idx in affected:
        if idx >= len(out):
            continue
        e = dict(out[idx])
        e = _scale_entity(e, bx, by, s)
        out[idx] = e
    return out


def _apply_rotate(
    entities: list[dict[str, Any]],
    action: dict[str, Any],
    env: dict[str, Decimal],
    affected: list[int],
) -> list[dict[str, Any]]:
    bp = action["base_point"]
    bx, by = float(bp[0]), float(bp[1])
    angle_deg = _ev(action["angle_expr"], env)
    if abs(angle_deg) < 1e-9:
        return entities
    out = list(entities)
    for idx in affected:
        if idx >= len(out):
            continue
        e = dict(out[idx])
        e = _rotate_entity(e, bx, by, angle_deg)
        out[idx] = e
    return out


def _apply_flip(
    entities: list[dict[str, Any]],
    action: dict[str, Any],
    _env: dict[str, Decimal],
    affected: list[int],
) -> list[dict[str, Any]]:
    ml = action["mirror_line"]
    p1 = (float(ml[0][0]), float(ml[0][1]))
    p2 = (float(ml[1][0]), float(ml[1][1]))
    out = list(entities)
    for idx in affected:
        if idx >= len(out):
            continue
        e = dict(out[idx])
        e = _mirror_entity(e, p1, p2)
        out[idx] = e
    return out


def _apply_stretch(
    entities: list[dict[str, Any]],
    action: dict[str, Any],
    env: dict[str, Decimal],
    _affected: list[int],
) -> list[dict[str, Any]]:
    """Stretch entities: points inside the stretch frame move by (dx, dy)."""
    dx = _ev(action["distance_x"], env)
    dy = _ev(action["distance_y"], env)
    frame = action.get("stretch_frame", [])
    if not frame or (abs(dx) < 1e-9 and abs(dy) < 1e-9):
        return entities
    out = list(entities)
    for i, e in enumerate(out):
        e = dict(e)
        e = _stretch_entity(e, frame, dx, dy)
        out[i] = e
    return out


_ACTION_DISPATCH = {
    ActionType.MOVE.value: _apply_move,
    ActionType.SCALE.value: _apply_scale,
    ActionType.ROTATE.value: _apply_rotate,
    ActionType.FLIP.value: _apply_flip,
    ActionType.STRETCH.value: _apply_stretch,
}


def apply_actions(
    geoms: list[dict[str, Any]],
    actions: list[dict[str, Any]],
    env: dict[str, Decimal],
    order: list[int] | None = None,
) -> list[dict[str, Any]]:
    """Run actions over drawn geometry, in `order` (default: as listed). An action with no entity
    numbers acts on every entity (12/23: an empty list used to make the action do nothing)."""
    for ai in range(len(actions)) if order is None else order:
        if not 0 <= ai < len(actions):
            continue
        action = actions[ai]
        affected = action.get("entities") or list(range(len(geoms)))
        handler = _ACTION_DISPATCH.get(action["action_type"])
        if handler:
            geoms = handler(geoms, action, env, affected)
    return geoms


def graph_order(actions: list[dict[str, Any]]) -> list[int]:
    """Action numbers in evaluation-graph order: grouped by trigger parameter, as evaluate_instance."""
    graph: dict[str, list[int]] = {}
    for i, a in enumerate(actions):
        if a.get("trigger_param"):
            graph.setdefault(a["trigger_param"], []).append(i)
    return [i for ais in graph.values() for i in ais]


# 12/23 블록 편집기 통합: a company template (core/dxf/param_blocks) may carry the actions and
# grips of the dynamic block editor under "dynamic". They run on every placement, so they are
# checked strictly here: only the actions that do something, numbers that are numbers, formulas
# over the template's own parameters, entity numbers in range.
TEMPLATE_ACTIONS = ("Move", "Scale", "Rotate", "Flip", "Stretch")
MAX_FRAME_POINTS = 50


def _pt(v: Any, what: str) -> list[float]:
    if (
        not isinstance(v, list | tuple)
        or len(v) != 2
        or not all(_num(c) and abs(c) <= 1e7 for c in v)
    ):
        raise ParamBlockError(f"{what}은(는) [x, y] 숫자 두 개입니다")
    return [float(v[0]), float(v[1])]


def validate_template_dynamic(t: dict[str, Any], dyn: Any) -> dict[str, Any]:
    """The {"actions", "grips"} of a validated company template `t`, normalised."""
    if not isinstance(dyn, dict) or set(dyn) - {"actions", "grips"}:
        raise ParamBlockError("dynamic은 {actions, grips} 형식입니다")
    actions, grips = dyn.get("actions", []), dyn.get("grips", [])
    if not isinstance(actions, list) or len(actions) > MAX_ACTIONS:
        raise ParamBlockError(f"동작은 {MAX_ACTIONS}개 이내입니다")
    if not isinstance(grips, list) or len(grips) > MAX_GRIPS:
        raise ParamBlockError(f"그립은 {MAX_GRIPS}개 이내입니다")
    names = {p["name"] for p in t["params"]}
    for i, a in enumerate(actions, start=1):
        if not isinstance(a, dict) or a.get("action_type") not in TEMPLATE_ACTIONS:
            raise ParamBlockError(
                f"{i}번째 동작: 유형은 {', '.join(TEMPLATE_ACTIONS)} 중 하나입니다"
            )
        if not a.get("trigger_param"):
            # the editor's preview runs only triggered actions (eval_graph); placement does the same
            raise ParamBlockError(f"{i}번째 동작: 어떤 매개변수가 움직일지(트리거)를 고르세요")
        ents = a.get("entities", [])
        if not isinstance(ents, list) or not all(
            isinstance(n, int) and not isinstance(n, bool) and 0 <= n < MAX_GEOMS for n in ents
        ):
            raise ParamBlockError(f"{i}번째 동작: 대상은 0~{MAX_GEOMS - 1} 엔티티 번호입니다")
        for k in ("distance_x", "distance_y", "scale_expr", "angle_expr"):
            if k in a:
                _formula(a[k], names)
        if "base_point" in a:
            _pt(a["base_point"], f"{i}번째 동작의 기준점")
        if "mirror_line" in a:
            ml = a["mirror_line"]
            if not isinstance(ml, list) or len(ml) != 2:
                raise ParamBlockError(f"{i}번째 동작: 대칭선은 점 두 개입니다")
            pts = [_pt(q, f"{i}번째 동작의 대칭선 점") for q in ml]
            if pts[0] == pts[1]:
                raise ParamBlockError(f"{i}번째 동작: 대칭선의 두 점이 같습니다")
        if "stretch_frame" in a:
            fr = a["stretch_frame"]
            if not isinstance(fr, list) or not 3 <= len(fr) <= MAX_FRAME_POINTS:
                raise ParamBlockError(f"{i}번째 동작: 신축 틀은 점 3~{MAX_FRAME_POINTS}개입니다")
            for q in fr:
                _pt(q, f"{i}번째 동작의 신축 틀 점")
    for i, g in enumerate(grips, start=1):
        if not isinstance(g, dict):
            raise ParamBlockError(f"{i}번째 그립 형식이 틀렸습니다")
        for k in ("position_x", "position_y"):
            _formula(str(g.get(k, "0")), names)
        ai = g.get("action_index")
        if ai is not None and (
            not isinstance(ai, int) or isinstance(ai, bool) or not 0 <= ai < len(actions)
        ):
            raise ParamBlockError(f"{i}번째 그립: 연결 동작 번호가 범위를 벗어납니다")
        if not isinstance(g.get("tooltip", ""), str) or len(g.get("tooltip", "")) > 50:
            raise ParamBlockError(f"{i}번째 그립: 설명은 50자 이내입니다")
    v = validate_dynamic_block(
        {
            "name": t["name"],
            "dynamic_params": [
                {
                    "name": p["name"],
                    "param_type": "Linear",
                    "label": p.get("label", p["name"]),
                    "default": p["default"],
                    "min": p["min"],
                    "max": p["max"],
                }
                for p in t["params"]
            ],
            "actions": actions,
            "grips": [
                {
                    **g,
                    "position_x": str(g.get("position_x", "0")),
                    "position_y": str(g.get("position_y", "0")),
                }
                for g in grips
            ],
        }
    )
    return {"actions": v["actions"], "grips": v["grips"]}


def evaluate_instance(
    block_def: dict[str, Any],
    param_values: dict[str, Any],
    state: str | None = None,
) -> dict[str, Any]:
    """Evaluate a dynamic block instance with given parameter values.

    Returns {entities: [...], grips: [...], state, param_values}.
    """
    dyn_params = block_def.get("dynamic_params", [])
    actions = block_def.get("actions", [])
    eval_graph = block_def.get("eval_graph", {})
    base_entities = block_def.get("base_entities", [])

    # Build environment from dynamic params
    env: dict[str, Decimal] = {}
    for p in dyn_params:
        name = p["name"]
        ptype = p.get("param_type", "Linear")
        if ptype == "Point":
            env[name + "_x"] = Decimal(str(param_values.get(name + "_x", p.get("default_x", 0))))
            env[name + "_y"] = Decimal(str(param_values.get(name + "_y", p.get("default_y", 0))))
        elif ptype == "Flip":
            v = param_values.get(name, p.get("default", 1))
            env[name] = Decimal(1) if float(v) >= 0 else Decimal(-1)
        elif ptype == "Lookup":
            env[name] = Decimal(str(param_values.get(name, p.get("default", 0))))
        else:
            v = param_values.get(name, p.get("default", 0))
            if not _num(v):
                v = p.get("default", 0)
            lo = p.get("min")
            hi = p.get("max")
            if lo is not None and hi is not None:
                v = max(lo, min(hi, float(v)))
            env[name] = Decimal(str(v))

    # Generate base geometry from entities (formulas over env)
    geoms: list[dict[str, Any]] = []
    states = block_def.get("states", [])
    if states and state is None:
        state = states[0]

    for e in base_entities:
        if e.get("when") and state not in e.get("when", []):
            continue
        g = _geom(e, env)
        if g:
            geoms.append(g)
        if len(geoms) > MAX_GEOMS:
            raise ParamBlockError(f"블록 엔티티는 {MAX_GEOMS}개까지")

    # Apply actions in evaluation graph order (topological)
    order = list(dict.fromkeys(ai for ais in eval_graph.values() for ai in ais))
    geoms = apply_actions(geoms, actions, env, order)

    # Compute grip positions
    grip_points = []
    for g in block_def.get("grips", []):
        gx = (
            _ev(g["position_x"], env)
            if isinstance(g["position_x"], str)
            else float(g["position_x"])
        )
        gy = (
            _ev(g["position_y"], env)
            if isinstance(g["position_y"], str)
            else float(g["position_y"])
        )
        grip_points.append(
            {
                "grip_type": g["grip_type"],
                "x": gx,
                "y": gy,
                "param": g.get("param", ""),
                "tooltip": g.get("tooltip", ""),
            }
        )

    return {
        "entities": geoms,
        "grips": grip_points,
        "state": state,
        "param_values": {k: float(v) for k, v in env.items()},
    }


# ---------------------------------------------------------------------------
# Geometry transform helpers
# ---------------------------------------------------------------------------


def _translate_entity(e: dict[str, Any], dx: float, dy: float) -> dict[str, Any]:
    t = e.get("type", "")
    if t == "LINE":
        return {
            **e,
            "start": [e["start"][0] + dx, e["start"][1] + dy],
            "end": [e["end"][0] + dx, e["end"][1] + dy],
        }
    if t in ("CIRCLE", "ARC"):
        return {**e, "center": [e["center"][0] + dx, e["center"][1] + dy]}
    if t == "LWPOLYLINE":
        return {**e, "points": [[p[0] + dx, p[1] + dy] + p[2:] for p in e["points"]]}
    if t == "TEXT":
        return {**e, "insert": [e["insert"][0] + dx, e["insert"][1] + dy]}
    if t == "POINT":
        return {**e, "point": [e["point"][0] + dx, e["point"][1] + dy]}
    return e


def _scale_entity(e: dict[str, Any], bx: float, by: float, s: float) -> dict[str, Any]:
    def sp(x: float, y: float) -> list[float]:
        return [bx + (x - bx) * s, by + (y - by) * s]

    t = e.get("type", "")
    if t == "LINE":
        ns, ne = sp(*e["start"][:2]), sp(*e["end"][:2])
        return {**e, "start": ns, "end": ne}
    if t in ("CIRCLE", "ARC"):
        nc = sp(*e["center"][:2])
        return {**e, "center": nc, "radius": e["radius"] * abs(s)}
    if t == "LWPOLYLINE":
        return {**e, "points": [sp(p[0], p[1]) + p[2:] for p in e["points"]]}
    if t == "TEXT":
        ni = sp(*e["insert"][:2])
        return {**e, "insert": ni, "height": e.get("height", 2.5) * abs(s)}
    return e


def _rotate_entity(e: dict[str, Any], bx: float, by: float, angle_deg: float) -> dict[str, Any]:
    rad = math.radians(angle_deg)
    cs, sn = math.cos(rad), math.sin(rad)

    def rp(x: float, y: float) -> list[float]:
        dx, dy = x - bx, y - by
        return [bx + dx * cs - dy * sn, by + dx * sn + dy * cs]

    t = e.get("type", "")
    if t == "LINE":
        return {**e, "start": rp(*e["start"][:2]), "end": rp(*e["end"][:2])}
    if t in ("CIRCLE", "ARC"):
        out = {**e, "center": rp(*e["center"][:2])}
        if t == "ARC":
            out["start_angle"] = (e["start_angle"] + angle_deg) % 360
            out["end_angle"] = (e["end_angle"] + angle_deg) % 360
        return out
    if t == "LWPOLYLINE":
        return {**e, "points": [rp(p[0], p[1]) + p[2:] for p in e["points"]]}
    if t == "TEXT":
        ni = rp(*e["insert"][:2])
        return {**e, "insert": ni, "rotation": (e.get("rotation", 0) + angle_deg) % 360}
    return e


def _mirror_entity(
    e: dict[str, Any],
    p1: tuple[float, float],
    p2: tuple[float, float],
) -> dict[str, Any]:
    dx, dy = p2[0] - p1[0], p2[1] - p1[1]
    ll = dx * dx + dy * dy
    if ll < 1e-18:
        return e

    def mp(x: float, y: float) -> list[float]:
        ax, ay = x - p1[0], y - p1[1]
        t = (ax * dx + ay * dy) / ll
        return [2 * (p1[0] + t * dx) - x, 2 * (p1[1] + t * dy) - y]

    t = e.get("type", "")
    if t == "LINE":
        return {**e, "start": mp(*e["start"][:2]), "end": mp(*e["end"][:2])}
    if t in ("CIRCLE", "ARC"):
        out = {**e, "center": mp(*e["center"][:2])}
        if t == "ARC":
            mirror_angle = math.degrees(math.atan2(dy, dx))
            out["start_angle"] = (2 * mirror_angle - e["end_angle"]) % 360
            out["end_angle"] = (2 * mirror_angle - e["start_angle"]) % 360
        return out
    if t == "LWPOLYLINE":
        return {**e, "points": [mp(p[0], p[1]) + p[2:] for p in e["points"]]}
    if t == "TEXT":
        return {**e, "insert": mp(*e["insert"][:2])}
    return e


def _point_in_polygon(x: float, y: float, polygon: list[list[float]]) -> bool:
    """Ray casting algorithm for point-in-polygon test."""
    n = len(polygon)
    if n < 3:
        return False
    inside = False
    j = n - 1
    for i in range(n):
        xi, yi = polygon[i][0], polygon[i][1]
        xj, yj = polygon[j][0], polygon[j][1]
        if ((yi > y) != (yj > y)) and (x < (xj - xi) * (y - yi) / (yj - yi) + xi):
            inside = not inside
        j = i
    return inside


def _stretch_entity(
    e: dict[str, Any],
    frame: list[list[float]],
    dx: float,
    dy: float,
) -> dict[str, Any]:
    """Stretch: move points inside the frame by (dx, dy), leave others."""

    def maybe_move(x: float, y: float) -> list[float]:
        if _point_in_polygon(x, y, frame):
            return [x + dx, y + dy]
        return [x, y]

    t = e.get("type", "")
    if t == "LINE":
        return {**e, "start": maybe_move(*e["start"][:2]), "end": maybe_move(*e["end"][:2])}
    if t in ("CIRCLE", "ARC"):
        c = e["center"]
        if _point_in_polygon(c[0], c[1], frame):
            return {**e, "center": [c[0] + dx, c[1] + dy]}
        return e
    if t == "LWPOLYLINE":
        return {**e, "points": [maybe_move(p[0], p[1]) + p[2:] for p in e["points"]]}
    if t == "TEXT":
        ins = e["insert"]
        if _point_in_polygon(ins[0], ins[1], frame):
            return {**e, "insert": [ins[0] + dx, ins[1] + dy]}
        return e
    return e
