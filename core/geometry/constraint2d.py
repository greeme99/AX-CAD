"""2D DXF model-space constraint adapter: maps DXF entity handles to solver entities
and back, so the existing sketch solver can drive parametric 2D drawings.

Supported DXF entity types: LINE, CIRCLE, ARC, POINT.
LWPOLYLINE is decomposed into LINE/ARC segments with synthetic handles.
"""

from __future__ import annotations

import math
from typing import Any

from core.geometry import solver
from core.geometry.errors import GeomError

MAX_ENTITIES = solver.MAX_ENTITIES
MAX_CONSTRAINTS = solver.MAX_CONSTRAINTS
MAX_PARAMETERS = 200

# DXF type -> solver type mapping
_DXF_TO_SOLVER = {"LINE": "LINE", "CIRCLE": "CIRCLE", "ARC": "ARC", "POINT": "POINT"}


def _dxf_to_solver_entity(handle: str, dxf_type: str, geom: dict[str, Any]) -> dict[str, Any]:
    """Convert a DXF entity dict to a solver entity dict.

    geom keys depend on dxf_type:
      LINE: start=[x,y], end=[x,y]
      CIRCLE: center=[x,y], radius=float
      ARC: center=[x,y], radius=float, start_angle=float(deg), end_angle=float(deg)
      POINT: point=[x,y]
    """
    st = _DXF_TO_SOLVER.get(dxf_type)
    if st is None:
        raise GeomError("CONSTRAINT2D_UNSUPPORTED", f"구속 미지원 엔티티: {dxf_type}")
    out: dict[str, Any] = {"type": st}
    if st == "LINE":
        out["start"] = list(geom["start"][:2])
        out["end"] = list(geom["end"][:2])
    elif st == "CIRCLE":
        out["center"] = list(geom["center"][:2])
        out["radius"] = float(geom["radius"])
    elif st == "ARC":
        out["center"] = list(geom["center"][:2])
        out["radius"] = float(geom["radius"])
        out["start_angle"] = float(geom["start_angle"])
        out["end_angle"] = float(geom["end_angle"])
    else:
        out["point"] = list(geom["point"][:2])
    return out


def decompose_lwpolyline(
    handle: str, vertices: list[list[float]], closed: bool
) -> list[tuple[str, str, dict[str, Any]]]:
    """Split an LWPOLYLINE into LINE/ARC segments.

    Returns [(synthetic_handle, solver_type, geom), ...].
    Synthetic handles are '{handle}:s{index}'.
    Bulge != 0 produces an ARC segment.
    """
    segs: list[tuple[str, str, dict[str, Any]]] = []
    n = len(vertices)
    if n < 2:
        return segs
    count = n if closed else n - 1
    for i in range(min(count, MAX_ENTITIES)):
        v0 = vertices[i]
        v1 = vertices[(i + 1) % n]
        x0, y0 = v0[0], v0[1]
        x1, y1 = v1[0], v1[1]
        bulge = v0[2] if len(v0) > 2 else 0.0
        sh = f"{handle}:s{i}"
        if abs(bulge) < 1e-10:
            segs.append((sh, "LINE", {"start": [x0, y0], "end": [x1, y1]}))
        else:
            cx, cy, r, sa, ea = _bulge_to_arc(x0, y0, x1, y1, bulge)
            segs.append(
                (
                    sh,
                    "ARC",
                    {
                        "center": [cx, cy],
                        "radius": r,
                        "start_angle": sa,
                        "end_angle": ea,
                    },
                )
            )
    return segs


def _bulge_to_arc(
    x0: float, y0: float, x1: float, y1: float, bulge: float
) -> tuple[float, float, float, float, float]:
    """Convert DXF bulge to (cx, cy, radius, start_angle_deg, end_angle_deg)."""
    dx, dy = x1 - x0, y1 - y0
    chord = math.hypot(dx, dy)
    if chord < 1e-12:
        return x0, y0, 0.0, 0.0, 0.0
    sagitta = abs(bulge) * chord / 2
    r = (chord**2 / 4 + sagitta**2) / (2 * sagitta)
    # midpoint of chord
    mx, my = (x0 + x1) / 2, (y0 + y1) / 2
    # perpendicular direction (left of chord direction)
    px, py = -dy / chord, dx / chord
    # distance from midpoint to center
    d = r - sagitta
    sign = 1.0 if bulge > 0 else -1.0
    cx = mx + sign * d * px
    cy = my + sign * d * py
    sa = math.degrees(math.atan2(y0 - cy, x0 - cx)) % 360
    ea = math.degrees(math.atan2(y1 - cy, x1 - cx)) % 360
    if bulge < 0:
        sa, ea = ea, sa
    return cx, cy, abs(r), sa, ea


class HandleMap:
    """Bidirectional mapping between DXF handles (str) and solver integer ids."""

    def __init__(self) -> None:
        self._h2i: dict[str, int] = {}
        self._i2h: dict[int, str] = {}
        self._next = 1

    def add(self, handle: str) -> int:
        if handle in self._h2i:
            return self._h2i[handle]
        i = self._next
        self._next += 1
        self._h2i[handle] = i
        self._i2h[i] = handle
        return i

    def handle(self, solver_id: int) -> str:
        return self._i2h[solver_id]

    def solver_id(self, handle: str) -> int:
        return self._h2i[handle]

    def has(self, handle: str) -> bool:
        return handle in self._h2i


def build_solver_input(
    entities: list[dict[str, Any]],
) -> tuple[list[dict[str, Any]], HandleMap]:
    """Convert DXF entity dicts to solver entity list + handle map.

    Each entity dict must have: handle (str), dxf_type (str), geom (dict).
    LWPOLYLINE entities should additionally have: vertices, closed.
    """
    hmap = HandleMap()
    solver_ents: list[dict[str, Any]] = []
    for e in entities:
        handle = e["handle"]
        dxf_type = e["dxf_type"]
        if dxf_type == "LWPOLYLINE":
            for sh, st, geom in decompose_lwpolyline(
                handle, e.get("vertices", []), e.get("closed", False)
            ):
                sid = hmap.add(sh)
                se = _dxf_to_solver_entity(sh, st, geom)
                se["id"] = sid
                solver_ents.append(se)
        elif dxf_type in _DXF_TO_SOLVER:
            sid = hmap.add(handle)
            se = _dxf_to_solver_entity(handle, dxf_type, e["geom"])
            se["id"] = sid
            solver_ents.append(se)
        if len(solver_ents) > MAX_ENTITIES:
            raise GeomError("CONSTRAINT2D_TOO_MANY", "구속 대상 엔티티가 너무 많습니다")
    return solver_ents, hmap


def convert_constraints(constraints: list[dict[str, Any]], hmap: HandleMap) -> list[dict[str, Any]]:
    """Convert handle-based constraints to solver-id-based constraints.

    Each constraint: {type, refs: [{handle, p}], value?}
    -> {type, refs: [{e, p}], value?}
    """
    out: list[dict[str, Any]] = []
    for c in constraints:
        refs = []
        for r in c["refs"]:
            h = r["handle"]
            if not hmap.has(h):
                raise GeomError(
                    "CONSTRAINT2D_MISSING_ENTITY",
                    f"구속이 참조하는 엔티티가 없습니다: {h}",
                )
            refs.append({"e": hmap.solver_id(h), "p": r["p"]})
        sc: dict[str, Any] = {"type": c["type"], "refs": refs}
        if "value" in c and c["value"] is not None:
            sc["value"] = c["value"]
        out.append(sc)
    return out


def solve_2d(
    entities: list[dict[str, Any]],
    constraints: list[dict[str, Any]],
) -> dict[str, Any]:
    """Solve 2D DXF constraints using the existing sketch solver.

    entities: [{handle, dxf_type, geom, ...}]
    constraints: [{type, refs: [{handle, p}], value?}]

    Returns: {entities: [{handle, ...solved geom}], dof, status, conflicting, redundant}
    """
    if len(constraints) > MAX_CONSTRAINTS:
        raise GeomError("CONSTRAINT2D_TOO_MANY", "구속이 너무 많습니다")
    solver_ents, hmap = build_solver_input(entities)
    solver_cons = convert_constraints(constraints, hmap)
    result = solver.solve(solver_ents, solver_cons)
    # Map solved entities back to handles
    solved = []
    for se in result["entities"]:
        h = hmap.handle(se["id"])
        out: dict[str, Any] = {"handle": h, "type": se["type"]}
        if se["type"] == "POINT":
            out["point"] = se["point"]
        elif se["type"] == "LINE":
            out["start"] = se["start"]
            out["end"] = se["end"]
        elif se["type"] == "CIRCLE":
            out["center"] = se["center"]
            out["radius"] = se["radius"]
        elif se["type"] == "ARC":
            out["center"] = se["center"]
            out["radius"] = se["radius"]
            out["start_angle"] = se["start_angle"]
            out["end_angle"] = se["end_angle"]
        solved.append(out)
    return {
        "entities": solved,
        "dof": result["dof"],
        "status": result["status"],
        "conflicting": result["conflicting"],
        "redundant": result["redundant"],
    }


def auto_constrain(
    entities: list[dict[str, Any]],
    tolerance: float = 1.0,
) -> list[dict[str, Any]]:
    """Infer geometric constraints from entity proximity (AUTOCONSTRAIN).

    Detects: COINCIDENT (endpoint proximity), HORIZONTAL/VERTICAL (line direction),
    PARALLEL (parallel lines), PERPENDICULAR, TANGENT (line-circle), CONCENTRIC.

    tolerance: mm — endpoints closer than this are coincident.
    Returns: list of constraint dicts [{type, refs: [{handle, p}]}]
    """
    tol = max(0.01, min(tolerance, 10.0))
    inferred: list[dict[str, Any]] = []
    seen_coinc: set[tuple[tuple[str, str], ...]] = set()
    hv_deg = 2.0  # degrees threshold for horizontal/vertical

    # Collect endpoints and edge info
    endpoints: list[tuple[str, str, float, float]] = []  # (handle, p, x, y)
    lines: list[tuple[str, float, float, float, float]] = []  # (handle, x0, y0, x1, y1)
    circles: list[tuple[str, float, float, float]] = []  # (handle, cx, cy, r)

    for e in entities:
        h = e["handle"]
        dt = e["dxf_type"]
        g = e["geom"]
        if dt == "LINE":
            s, en = g["start"], g["end"]
            endpoints.append((h, "start", s[0], s[1]))
            endpoints.append((h, "end", en[0], en[1]))
            lines.append((h, s[0], s[1], en[0], en[1]))
        elif dt == "CIRCLE":
            c = g["center"]
            circles.append((h, c[0], c[1], g["radius"]))
        elif dt == "ARC":
            c = g["center"]
            r = g["radius"]
            sa, ea = math.radians(g["start_angle"]), math.radians(g["end_angle"])
            endpoints.append((h, "start", c[0] + r * math.cos(sa), c[1] + r * math.sin(sa)))
            endpoints.append((h, "end", c[0] + r * math.cos(ea), c[1] + r * math.sin(ea)))
            circles.append((h, c[0], c[1], r))
        elif dt == "POINT":
            endpoints.append((h, "center", g["point"][0], g["point"][1]))

    # 1. Coincident endpoints
    for i, (h1, p1, x1, y1) in enumerate(endpoints):
        for h2, p2, x2, y2 in endpoints[i + 1 :]:
            if h1 == h2:
                continue
            key = tuple(sorted([(h1, p1), (h2, p2)]))
            if key in seen_coinc:
                continue
            if math.hypot(x2 - x1, y2 - y1) < tol:
                inferred.append(
                    {
                        "type": "COINCIDENT",
                        "refs": [{"handle": h1, "p": p1}, {"handle": h2, "p": p2}],
                    }
                )
                seen_coinc.add(key)

    # 2. Horizontal / Vertical lines
    for h, x0, y0, x1, y1 in lines:
        dx, dy = x1 - x0, y1 - y0
        length = math.hypot(dx, dy)
        if length < 1e-9:
            continue
        angle = math.degrees(math.atan2(abs(dy), abs(dx)))
        if angle < hv_deg:
            inferred.append({"type": "HORIZONTAL", "refs": [{"handle": h, "p": "edge"}]})
        elif angle > 90 - hv_deg:
            inferred.append({"type": "VERTICAL", "refs": [{"handle": h, "p": "edge"}]})

    # 3. Parallel / Perpendicular lines
    for i, (h1, x0, y0, x1, y1) in enumerate(lines):
        d1 = (x1 - x0, y1 - y0)
        l1 = math.hypot(*d1)
        if l1 < 1e-9:
            continue
        for h2, x2, y2, x3, y3 in lines[i + 1 :]:
            d2 = (x3 - x2, y3 - y2)
            l2 = math.hypot(*d2)
            if l2 < 1e-9:
                continue
            cross = abs(d1[0] * d2[1] - d1[1] * d2[0]) / (l1 * l2)
            dot = abs(d1[0] * d2[0] + d1[1] * d2[1]) / (l1 * l2)
            if cross < math.sin(math.radians(hv_deg)):
                inferred.append(
                    {
                        "type": "PARALLEL",
                        "refs": [{"handle": h1, "p": "edge"}, {"handle": h2, "p": "edge"}],
                    }
                )
            elif dot < math.sin(math.radians(hv_deg)):
                inferred.append(
                    {
                        "type": "PERPENDICULAR",
                        "refs": [{"handle": h1, "p": "edge"}, {"handle": h2, "p": "edge"}],
                    }
                )

    # 4. Concentric circles/arcs
    for i, (h1, cx1, cy1, _r1) in enumerate(circles):
        for h2, cx2, cy2, _r2 in circles[i + 1 :]:
            if math.hypot(cx2 - cx1, cy2 - cy1) < tol:
                inferred.append(
                    {
                        "type": "CONCENTRIC",
                        "refs": [{"handle": h1, "p": "edge"}, {"handle": h2, "p": "edge"}],
                    }
                )

    # 5. Tangent (line to circle/arc)
    for lh, x0, y0, x1, y1 in lines:
        dx, dy = x1 - x0, y1 - y0
        ll = math.hypot(dx, dy)
        if ll < 1e-9:
            continue
        for ch, cx, cy, cr in circles:
            # signed distance from center to line
            dist = abs((dx * (cy - y0) - dy * (cx - x0)) / ll)
            if abs(dist - cr) < tol:
                inferred.append(
                    {
                        "type": "TANGENT",
                        "refs": [{"handle": lh, "p": "edge"}, {"handle": ch, "p": "edge"}],
                    }
                )

    return inferred[:MAX_CONSTRAINTS]
