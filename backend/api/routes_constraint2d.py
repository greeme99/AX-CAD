"""2D parametric constraint REST API: solve, auto-constrain, manage parameters."""

from typing import Any

from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field

from backend.api.auth import current_user
from backend.api.common import body
from core.geometry.constraint2d import auto_constrain, solve_2d
from core.geometry.parameters import ParamTable, link_constraints

# 12/22 점검: pure computation, but only signed-in users may spend the server's CPU on it
router = APIRouter(tags=["constraint2d"], dependencies=[Depends(current_user)])

# ---------------------------------------------------------------------------
# Pydantic models
# ---------------------------------------------------------------------------


class ConstraintRef(BaseModel):
    handle: str
    p: str


class Constraint(BaseModel):
    type: str
    refs: list[ConstraintRef]
    value: float | str | None = None
    value_expr: str | None = None


class EntityGeom(BaseModel):
    start: list[float] | None = None
    end: list[float] | None = None
    center: list[float] | None = None
    radius: float | None = None
    start_angle: float | None = None
    end_angle: float | None = None
    point: list[float] | None = None


class Entity(BaseModel):
    handle: str
    dxf_type: str
    geom: EntityGeom
    vertices: list[list[float]] | None = None
    closed: bool = False


class Parameter(BaseModel):
    name: str
    expression: str


class SolveRequest(BaseModel):
    entities: list[Entity] = Field(max_length=500)
    constraints: list[Constraint] = Field(max_length=1000)
    parameters: list[Parameter] = Field(default_factory=list, max_length=200)


class AutoConstrainRequest(BaseModel):
    entities: list[Entity] = Field(max_length=500)
    tolerance: float = Field(default=1.0, ge=0.01, le=10.0)


class ParamEvalRequest(BaseModel):
    parameters: list[Parameter] = Field(max_length=200)


# ---------------------------------------------------------------------------
# Endpoints
# ---------------------------------------------------------------------------


@router.post("/api/constraint2d/solve")
def solve(req: SolveRequest) -> dict[str, Any]:
    """Solve 2D geometric/dimensional constraints with optional parameters."""
    ents = [e.model_dump() for e in req.entities]
    cons = [c.model_dump() for c in req.constraints]

    if req.parameters:
        pt = ParamTable()
        for p in req.parameters:
            pt.set(p.name, p.expression)
        cons = link_constraints(cons, pt)

    result = solve_2d(ents, cons)
    return body(result)


@router.post("/api/constraint2d/auto")
def auto(req: AutoConstrainRequest) -> dict[str, Any]:
    """Infer geometric constraints from entity proximity (AUTOCONSTRAIN)."""
    ents = [e.model_dump() for e in req.entities]
    inferred = auto_constrain(ents, req.tolerance)
    return body({"constraints": inferred, "count": len(inferred)})


@router.post("/api/constraint2d/params/eval")
def eval_params(req: ParamEvalRequest) -> dict[str, Any]:
    """Evaluate parameters and return computed values."""
    pt = ParamTable()
    for p in req.parameters:
        pt.set(p.name, p.expression)
    pt.evaluate_all()
    return body({"parameters": pt.to_list()})
