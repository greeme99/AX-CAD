"""S9: NURBS control-point (pole) editing of one face of a sheet or solid body.

NX "Edit Poles" in small: read a face's pole grid, then move poles (and weights) and refine the
net by knot insertion (same shape, more poles to pull). All coordinates in mm.

Limits (ponytail): only a face that fills its whole parameter rectangle is editable (loft,
boundary, fill, sweep, extrude and primitive faces do; a trimmed face does not). A move may not
tear the face off its neighbours: the edit is refused when it leaves more free edges than before,
so on a body of several faces only inner poles can move (every pole on a single-face sheet).
"""

from __future__ import annotations

from typing import Any

from OCP.BRep import BRep_Tool
from OCP.BRepBuilderAPI import (
    BRepBuilderAPI_MakeFace,
    BRepBuilderAPI_MakeSolid,
    BRepBuilderAPI_Sewing,
)
from OCP.BRepClass import BRepClass_FaceClassifier
from OCP.BRepTools import BRepTools
from OCP.collections import (
    IndexedDataMap_TopoDS_Shape_List_TopoDS_Shape_TopTools_ShapeMapHasher as _EdgeFaces,
)
from OCP.Geom import Geom_BSplineSurface, Geom_RectangularTrimmedSurface
from OCP.GeomConvert import GeomConvert
from OCP.gp import gp_Pnt, gp_Pnt2d
from OCP.TopAbs import TopAbs_FACE, TopAbs_IN, TopAbs_REVERSED, TopAbs_SHELL
from OCP.TopExp import TopExp, TopExp_Explorer
from OCP.TopoDS import TopoDS, TopoDS_Shape

from core.geometry.errors import GeomError
from core.geometry.surface_edit import _check, _edit_job, _fix

MAX_POLES = 40_000  # nu * nv after refinement
MAX_MOVES = 5_000
MAX_INSERTS = 200
SEW_TOLERANCE = 1e-3


def _faces(shape: TopoDS_Shape) -> list[TopoDS_Shape]:
    out: list[TopoDS_Shape] = []
    ex = TopExp_Explorer(shape, TopAbs_FACE)
    while ex.More():
        out.append(ex.Current())
        ex.Next()
    return out


def _free_edges(shape: TopoDS_Shape) -> int:
    """Edges used by exactly one face (the boundary of a sheet)."""
    from OCP.TopAbs import TopAbs_EDGE

    m = _EdgeFaces()
    TopExp.MapShapesAndAncestors_s(shape, TopAbs_EDGE, TopAbs_FACE, m)
    return sum(1 for i in range(1, m.Extent() + 1) if m.FindFromIndex(i).Size() == 1)


def _fills_rectangle(face: Any, u0: float, u1: float, v0: float, v1: float) -> bool:
    """True when the face outline is its whole parameter rectangle (probe a grid just inside)."""
    cls = BRepClass_FaceClassifier()
    for a in range(1, 6):
        for b in range(1, 6):
            u = u0 + (u1 - u0) * a / 6
            v = v0 + (v1 - v0) * b / 6
            cls.Perform(face, gp_Pnt2d(u, v), 1e-9)
            if cls.State() != TopAbs_IN:
                return False
    return True


def _face_surface(face: Any) -> tuple[Geom_BSplineSurface, tuple[float, float, float, float]]:
    """The face's surface as a private B-spline copy over the face's parameter rectangle."""
    f = TopoDS.Face(face)
    surf = BRep_Tool.Surface_s(f)
    if surf is None:
        raise GeomError("GEOM_INVALID_PARAM", "face has no surface")
    u0, u1, v0, v1 = BRepTools.UVBounds_s(f)
    if not _fills_rectangle(f, u0, u1, v0, v1):
        raise GeomError(
            "GEOM_INVALID_PARAM",
            "this face is trimmed: control points can only be edited on a face that fills its "
            "whole surface (loft, boundary, fill, sweep, extrude)",
        )
    trimmed = Geom_RectangularTrimmedSurface(surf, u0, u1, v0, v1)
    bs = GeomConvert.SurfaceToBSplineSurface_s(trimmed)
    return Geom_BSplineSurface(bs), (u0, u1, v0, v1)


def _one_face(body: TopoDS_Shape, faces: list[TopoDS_Shape]) -> TopoDS_Shape:
    if len(faces) != 1:
        raise GeomError("GEOM_INVALID_PARAM", "pick exactly one face")
    face = faces[0]
    if not any(face.IsSame(f) for f in _faces(body)):
        raise GeomError("GEOM_INVALID_PARAM", "the face is not part of the body")
    return face


def face_poles(body: TopoDS_Shape, faces: list[TopoDS_Shape]) -> dict[str, Any]:
    """The pole grid of one face: poles[i][j] = [x, y, z, weight], i along u, j along v."""
    face = _one_face(body, faces)
    surf, _ = _face_surface(face)
    nu, nv = surf.NbUPoles(), surf.NbVPoles()
    poles = []
    for i in range(1, nu + 1):
        row = []
        for j in range(1, nv + 1):
            p = surf.Pole(i, j)
            w = surf.Weight(i, j) if (surf.IsURational() or surf.IsVRational()) else 1.0
            row.append([p.X(), p.Y(), p.Z(), w])
        poles.append(row)

    def knots(n: int, k: Any, m: Any) -> list[list[float]]:
        return [[k.Value(i), float(m.Value(i))] for i in range(1, n + 1)]

    return {
        "u_degree": surf.UDegree(),
        "v_degree": surf.VDegree(),
        "nu": nu,
        "nv": nv,
        "rational": bool(surf.IsURational() or surf.IsVRational()),
        "u_knots": knots(surf.NbUKnots(), surf.UKnots(), surf.UMultiplicities()),
        "v_knots": knots(surf.NbVKnots(), surf.VKnots(), surf.VMultiplicities()),
        "poles": poles,
    }


def _insert(
    surf: Geom_BSplineSurface, values: list[float], u_dir: bool, lo: float, hi: float
) -> None:
    for t in values:
        if not lo < t < hi:
            raise GeomError("GEOM_INVALID_PARAM", f"knot {t} must lie inside ({lo}, {hi})")
        if u_dir:
            surf.InsertUKnot(t, 1, 1e-9)
        else:
            surf.InsertVKnot(t, 1, 1e-9)


def edit_poles(
    body: TopoDS_Shape,
    faces: list[TopoDS_Shape],
    moves: list[dict[str, Any]],
    insert_u: list[float] | None = None,
    insert_v: list[float] | None = None,
) -> TopoDS_Shape:
    """Refine the pole net by knot insertion, then move poles; the edited face replaces the
    picked one. move = {"i": row (u), "j": column (v), "d": [dx, dy, dz], "w": new weight (opt)},
    indices 0-based on the refined net."""
    insert_u = insert_u or []
    insert_v = insert_v or []
    if len(moves) > MAX_MOVES or len(insert_u) + len(insert_v) > MAX_INSERTS:
        raise GeomError("GEOM_INVALID_PARAM", "too many moves or knot insertions")
    if not moves and not insert_u and not insert_v:
        raise GeomError("GEOM_INVALID_PARAM", "nothing to edit: give moves or knots")
    face = _one_face(body, faces)
    surf, (_u0, _u1, _v0, _v1) = _face_surface(face)
    ku0, ku1, kv0, kv1 = surf.Bounds()
    _insert(surf, insert_u, True, ku0, ku1)
    _insert(surf, insert_v, False, kv0, kv1)
    nu, nv = surf.NbUPoles(), surf.NbVPoles()
    if nu * nv > MAX_POLES:
        raise GeomError("GEOM_INVALID_PARAM", f"too many poles (max {MAX_POLES})")
    for m in moves:
        i, j = int(m["i"]), int(m["j"])
        if not (0 <= i < nu and 0 <= j < nv):
            raise GeomError("GEOM_INVALID_PARAM", f"pole ({i}, {j}) is outside the {nu}x{nv} net")
        p = surf.Pole(i + 1, j + 1)
        d = m.get("d") or [0.0, 0.0, 0.0]
        surf.SetPole(i + 1, j + 1, gp_Pnt(p.X() + d[0], p.Y() + d[1], p.Z() + d[2]))
        if m.get("w") is not None:
            w = float(m["w"])
            if not w > 0:
                raise GeomError("GEOM_INVALID_PARAM", "weight must be > 0")
            surf.SetWeight(i + 1, j + 1, w)

    maker = BRepBuilderAPI_MakeFace(surf, ku0, ku1, kv0, kv1, 1e-6)
    if not maker.IsDone():
        raise GeomError("GEOM_BOOLEAN_FAILED", "edited surface could not be turned into a face")
    new_face = maker.Face()
    if face.Orientation() == TopAbs_REVERSED:
        new_face = TopoDS.Face(new_face.Reversed())

    old_faces = _faces(body)
    if len(old_faces) == 1:
        return _check(_fix(new_face), "edited face is invalid")

    sew = BRepBuilderAPI_Sewing(SEW_TOLERANCE)
    for f in old_faces:
        sew.Add(new_face if f.IsSame(face) else f)
    sew.Perform()
    result = sew.SewedShape()
    if result is None or result.IsNull():
        raise GeomError("GEOM_BOOLEAN_FAILED", "edited face could not be joined to the body")
    if _free_edges(result) > _free_edges(body):
        raise GeomError(
            "GEOM_INVALID_PARAM",
            "this move would tear the face off its neighbours: move only poles away from the "
            "shared boundary",
        )
    shells = []
    ex = TopExp_Explorer(result, TopAbs_SHELL)
    while ex.More():
        shells.append(ex.Current())
        ex.Next()
    if len(shells) == 1 and _free_edges(result) == 0:
        solid = BRepBuilderAPI_MakeSolid(TopoDS.Shell(shells[0]))
        return _check(_fix(solid.Solid()), "edited body is invalid")
    return _check(_fix(result), "edited body is invalid")


def face_poles_job(body_brep: bytes, face_refs: list[dict[str, Any]]) -> dict[str, Any]:
    from core.geometry.refs import resolve
    from core.geometry.serialize import from_brep

    body = from_brep(body_brep)
    return face_poles(body, resolve(body, face_refs, "FACE"))


def edit_poles_job(
    body_brep: bytes,
    face_refs: list[dict[str, Any]],
    moves: list[dict[str, Any]],
    insert_u: list[float] | None = None,
    insert_v: list[float] | None = None,
) -> tuple[bytes, dict[str, Any]]:
    from core.geometry.refs import resolve
    from core.geometry.serialize import from_brep

    body = from_brep(body_brep)
    return _edit_job(edit_poles(body, resolve(body, face_refs, "FACE"), moves, insert_u, insert_v))
