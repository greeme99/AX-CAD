"""Dynamic block REST API: define, evaluate instances, manage grips."""

from typing import Any

from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field

from backend.api.auth import current_user
from backend.api.common import body
from core.dxf.dynamic_blocks import (
    ActionType,
    GripType,
    ParamBlockError,
    ParamType,
    evaluate_instance,
    validate_dynamic_block,
)

# 12/22 점검: pure computation, but only signed-in users may spend the server's CPU on it
router = APIRouter(tags=["dynamic_blocks"], dependencies=[Depends(current_user)])


# ---------------------------------------------------------------------------
# Pydantic models
# ---------------------------------------------------------------------------


class DynParamIn(BaseModel, extra="forbid"):
    name: str = Field(max_length=16)
    param_type: str = "Linear"
    label: str = ""
    default: float | None = None
    default_x: float | None = None
    default_y: float | None = None
    min: float | None = None
    max: float | None = None
    base_angle: float | None = None
    lookup_rows: list[dict[str, Any]] | None = None


class ActionIn(BaseModel, extra="forbid"):
    action_type: str = "Move"
    trigger_param: str = ""
    entities: list[int] = Field(default_factory=list)
    distance_x: str | None = None
    distance_y: str | None = None
    base_point: list[float] | None = None
    scale_expr: str | None = None
    angle_expr: str | None = None
    mirror_line: list[list[float]] | None = None
    stretch_frame: list[list[float]] | None = None
    array_type: str | None = None
    count_expr: str | None = None
    column_offset: str | None = None
    row_offset: str | None = None
    lookup_param: str | None = None
    property_map: dict[str, Any] | None = None


class GripIn(BaseModel, extra="forbid"):
    grip_type: str = "Standard"
    position_x: str = "0"
    position_y: str = "0"
    param: str = ""
    action_index: int | None = None
    tooltip: str = ""


class EntityIn(BaseModel):
    type: str
    x: str | None = None
    y: str | None = None
    w: str | None = None
    h: str | None = None
    x1: str | None = None
    y1: str | None = None
    x2: str | None = None
    y2: str | None = None
    cx: str | None = None
    cy: str | None = None
    r: str | None = None
    a0: str | None = None
    a1: str | None = None
    text: str | None = None
    when: list[str] | None = None
    repeat: dict[str, Any] | None = None


class DynBlockDefIn(BaseModel, extra="forbid"):
    name: str = Field(max_length=32)
    label: str = ""
    category: str = "기계"
    base_point: str = "기준점 (0,0)"
    states: list[str] = Field(default_factory=list, max_length=10)
    base_entities: list[EntityIn] = Field(default_factory=list, max_length=500)
    dynamic_params: list[DynParamIn] = Field(default_factory=list, max_length=20)
    actions: list[ActionIn] = Field(default_factory=list, max_length=50)
    grips: list[GripIn] = Field(default_factory=list, max_length=20)


class EvalInstanceIn(BaseModel, extra="forbid"):
    block_def: DynBlockDefIn
    param_values: dict[str, Any] = Field(default_factory=dict)
    state: str | None = None


class GripMoveIn(BaseModel, extra="forbid"):
    block_def: DynBlockDefIn
    param_values: dict[str, Any] = Field(default_factory=dict)
    state: str | None = None
    grip_index: int
    new_x: float
    new_y: float


# ---------------------------------------------------------------------------
# Endpoints
# ---------------------------------------------------------------------------


@router.post("/api/dynamic-blocks/validate")
def validate_def(req: DynBlockDefIn) -> dict[str, Any]:
    """Validate a dynamic block definition."""
    defn = req.model_dump()
    defn["base_entities"] = [e.model_dump(exclude_none=True) for e in req.base_entities]
    validated = validate_dynamic_block(defn)
    return body({"valid": True, "definition": validated})


@router.post("/api/dynamic-blocks/evaluate")
def evaluate(req: EvalInstanceIn) -> dict[str, Any]:
    """Evaluate a dynamic block instance with given parameter values."""
    defn = req.block_def.model_dump()
    defn["base_entities"] = [e.model_dump(exclude_none=True) for e in req.block_def.base_entities]
    validated = validate_dynamic_block(defn)
    result = evaluate_instance(validated, req.param_values, req.state)
    return body(result)


@router.post("/api/dynamic-blocks/grip-move")
def grip_move(req: GripMoveIn) -> dict[str, Any]:
    """Handle grip movement: compute new parameter values and re-evaluate."""
    defn = req.block_def.model_dump()
    defn["base_entities"] = [e.model_dump(exclude_none=True) for e in req.block_def.base_entities]
    validated = validate_dynamic_block(defn)

    grips = validated.get("grips", [])
    if req.grip_index < 0 or req.grip_index >= len(grips):
        raise ParamBlockError("그립 인덱스 범위 초과")

    grip = grips[req.grip_index]
    param_name = grip.get("param", "")

    # Update parameter value based on grip movement
    new_values = dict(req.param_values)
    grip_type = grip.get("grip_type", "Standard")

    if grip_type in ("Linear", "Standard"):
        if param_name:
            # Compute distance from base point for linear
            new_values[param_name] = req.new_x
    elif grip_type == "Polar":
        if param_name:
            dist = (req.new_x**2 + req.new_y**2) ** 0.5
            new_values[param_name] = dist
    elif grip_type == "Rotation":
        if param_name:
            import math

            angle = math.degrees(math.atan2(req.new_y, req.new_x))
            new_values[param_name] = angle
    elif grip_type == "Flip" and param_name:
        current = new_values.get(param_name, 1)
        new_values[param_name] = -1 if float(current) >= 0 else 1

    result = evaluate_instance(validated, new_values, req.state)
    return body(result)


@router.get("/api/dynamic-blocks/param-types")
def param_types() -> dict[str, Any]:
    """List available parameter types."""
    return body(
        {
            "param_types": [{"value": t.value, "label": t.value} for t in ParamType],
            "action_types": [{"value": t.value, "label": t.value} for t in ActionType],
            "grip_types": [{"value": t.value, "label": t.value} for t in GripType],
        }
    )
