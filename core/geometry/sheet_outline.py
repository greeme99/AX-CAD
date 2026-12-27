"""Sheet-metal outline and flange-profile checks in plain Python: the API process uses them to
check a request, and must not import OCCT for it (a worker holds that, core/geometry/worker.py)."""

import math
from itertools import pairwise
from typing import Any

from core.geometry.errors import GeomError

Pt = tuple[float, float]
TOL = 1e-6
MAX_EDGES = 500
MIN_EDGE = 1e-4  # mm: well above the 1e-5 grid end points are matched on
MAX_FLANGES = 64


def _bad(msg: str, **details: Any) -> GeomError:
    return GeomError("SHEET_INVALID", msg, details=details or None)


# --- 2D outline -------------------------------------------------------------------------------


def _key(p: list[float] | Pt) -> tuple[int, int]:
    return (round(p[0] / 1e-5), round(p[1] / 1e-5))


def _loops(lines: list[dict[str, Any]]) -> list[list[Pt]]:
    """Closed loops from line segments (each endpoint shared by exactly two lines)."""
    ends: dict[tuple[int, int], list[int]] = {}
    for i, ln in enumerate(lines):
        for p in (ln["start"], ln["end"]):
            ends.setdefault(_key(p), []).append(i)
    if any(len(v) != 2 for v in ends.values()):
        raise GeomError("GEOM_OPEN_WIRE", "The sheet outline must be closed straight lines")
    used: set[int] = set()
    loops = []
    for i in range(len(lines)):
        if i in used:
            continue
        loop: list[Pt] = []
        cur, at = i, tuple(lines[i]["start"])
        while cur not in used:
            used.add(cur)
            ln = lines[cur]
            nxt = ln["end"] if _key(ln["start"]) == _key(at) else ln["start"]
            loop.append((float(at[0]), float(at[1])))
            at = tuple(nxt)
            cands = [j for j in ends[_key(at)] if j != cur]
            cur = cands[0]
        loops.append(loop)
    return loops


def area(poly: list[Pt]) -> float:
    return 0.5 * sum(
        a[0] * b[1] - b[0] * a[1] for a, b in zip(poly, poly[1:] + poly[:1], strict=True)
    )


def _perimeter(poly: list[Pt]) -> float:
    return sum(math.dist(a, b) for a, b in zip(poly, poly[1:] + poly[:1], strict=True))


def _cross_seg(p: Pt, q: Pt, r: Pt, s: Pt) -> bool:
    def orient(a: Pt, b: Pt, c: Pt) -> float:
        return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])

    d1, d2, d3, d4 = orient(r, s, p), orient(r, s, q), orient(p, q, r), orient(p, q, s)
    return d1 * d2 < -TOL and d3 * d4 < -TOL


def _simple(poly: list[Pt]) -> bool:
    n = len(poly)
    segs = [(poly[i], poly[(i + 1) % n]) for i in range(n)]
    boxes = [(min(a[0], b[0]), min(a[1], b[1]), max(a[0], b[0]), max(a[1], b[1])) for a, b in segs]
    order = sorted(range(n), key=lambda i: boxes[i][0])  # sweep on x: only overlapping boxes test
    for k, i in enumerate(order):
        for j in order[k + 1 :]:
            if boxes[j][0] > boxes[i][2]:
                break
            if (
                j in ((i + 1) % n, (i - 1) % n)
                or boxes[j][1] > boxes[i][3]
                or boxes[j][3] < boxes[i][1]
            ):
                continue
            if _cross_seg(*segs[i], *segs[j]):
                return False
    return True


def _seg_dist(p: Pt, a: Pt, b: Pt) -> float:
    dx, dy = b[0] - a[0], b[1] - a[1]
    t = max(0.0, min(1.0, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy)))
    return math.dist(p, (a[0] + t * dx, a[1] + t * dy))


def _clearance(p: Pt, poly: list[Pt]) -> float:
    return min(_seg_dist(p, a, b) for a, b in zip(poly, poly[1:] + poly[:1], strict=True))


def _inside(p: Pt, poly: list[Pt]) -> bool:
    x, y, inside = p[0], p[1], False
    for a, b in zip(poly, poly[1:] + poly[:1], strict=True):
        if (a[1] > y) != (b[1] > y) and x < a[0] + (y - a[1]) * (b[0] - a[0]) / (b[1] - a[1]):
            inside = not inside
    return inside


def outline(geoms: list[dict[str, Any]]) -> dict[str, Any]:
    """The sketch as a sheet: outer polygon (counter-clockwise), hole polygons and hole circles."""
    lines = [g for g in geoms if g["type"] == "LINE"]
    circles = [g for g in geoms if g["type"] == "CIRCLE"]
    if any(g["type"] not in ("LINE", "CIRCLE") for g in geoms):
        raise _bad("A sheet sketch uses straight lines for outlines and circles for holes")
    if not lines:
        raise GeomError("GEOM_OPEN_WIRE", "The sheet sketch has no outline")
    if len(lines) > MAX_EDGES:
        raise _bad(f"At most {MAX_EDGES} lines")
    if any(math.dist(g["start"], g["end"]) <= MIN_EDGE for g in lines):
        raise _bad("The sheet sketch has a zero-length line")
    loops = sorted(_loops(lines), key=lambda lp: -abs(area(lp)))
    # counter-clockwise, still starting at the sketch's first point (edge numbers stay put)
    outer = loops[0] if area(loops[0]) > 0 else [loops[0][0], *loops[0][:0:-1]]
    if not _simple(outer):
        raise GeomError("GEOM_SELF_INTERSECTION", "The sheet outline crosses itself")
    holes = []
    for lp in loops[1:]:
        if not all(_inside(p, outer) for p in lp):
            raise _bad("Only one outline: other loops must be holes inside it")
        holes.append(lp if area(lp) < 0 else lp[::-1])  # clockwise
    loops_in = [outer, *holes]
    for i, c in enumerate(circles):
        ctr, rad = (float(c["center"][0]), float(c["center"][1])), float(c["radius"])
        if not _inside(ctr, outer) or any(_inside(ctr, h) for h in holes):
            raise _bad("Circle holes must lie inside the sheet")
        if any(_clearance(ctr, lp) <= rad + TOL for lp in loops_in):
            raise _bad("A circle hole cuts the outline or another hole")
        for d in circles[:i]:
            if math.dist(ctr, d["center"]) <= rad + float(d["radius"]) + TOL:
                raise _bad("Circle holes overlap")
    return {
        "outer": outer,
        "holes": holes,
        "circles": [{"center": list(c["center"]), "radius": float(c["radius"])} for c in circles],
    }


def edges(shape2d: dict[str, Any]) -> list[dict[str, Any]]:
    """The outline's edges a flange can go on: index, ends, length."""
    o = shape2d["outer"]
    return [
        {"index": i, "start": list(a), "end": list(b), "length": math.dist(a, b)}
        for i, (a, b) in enumerate(zip(o, o[1:] + o[:1], strict=True))
    ]


MAX_STEPS = 8  # bends in one flange (a hem is 1, a jog 2, a contour flange up to this many)


def profile_steps(profile: list[list[float]], t: float, r: float) -> list[dict[str, Any]]:
    """A contour flange drawn as its cross-section (plan §23 S2b): the sheet's underside as a
    polyline with sharp corners, u out of the base edge and v up, from (0, 0). Each corner is a
    bend of radius r; a straight part is its segment less the set-backs of the bends at its
    ends (the underside is the outside of a bend that goes up, the inside of one going down).
    The first corner is where the base plane meets the first segment."""
    pts = [(float(p[0]), float(p[1])) for p in profile]
    if len(pts) < 2 or len(pts) > MAX_STEPS + 1 or math.hypot(*pts[0]) > TOL:
        raise _bad(f"A flange profile is 2-{MAX_STEPS + 1} points starting at 0, 0")
    prev = (1.0, 0.0)
    bends: list[dict[str, Any]] = []
    for a, b in pairwise(pts):
        ln = math.dist(a, b)
        if ln <= TOL:
            raise _bad("The flange profile has a zero-length segment")
        d = ((b[0] - a[0]) / ln, (b[1] - a[1]) / ln)
        cross, dot = prev[0] * d[1] - prev[1] * d[0], prev[0] * d[0] + prev[1] * d[1]
        angle = math.degrees(math.atan2(abs(cross), dot))
        if not 1 <= angle <= 179:
            raise _bad("Every corner of a flange profile bends by 1 to 179 degrees")
        up = cross > 0
        setback = (r + (t if up else 0.0)) * math.tan(math.radians(angle) / 2)
        bends.append({"angle": angle, "up": up, "len": ln, "setback": setback})
        prev = d
    out = []
    for k, bd in enumerate(bends):
        nxt = bends[k + 1]["setback"] if k + 1 < len(bends) else 0.0
        straight = bd["len"] - bd["setback"] - nxt
        if straight < (TOL if k + 1 < len(bends) else 0.0):
            raise _bad("A profile segment is too short for the bends at its ends", segment=k)
        out.append({"angle": bd["angle"], "up": bd["up"], "length": max(straight, 0.0)})
    return out
