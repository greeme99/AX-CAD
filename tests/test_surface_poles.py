"""S9: NURBS control-point editing — read the pole grid, move poles, refine by knot insertion."""

import pytest
from OCP.BRepBuilderAPI import BRepBuilderAPI_MakeFace
from OCP.BRepPrimAPI import BRepPrimAPI_MakeBox
from OCP.collections import Array2_gp_Pnt
from OCP.Geom import Geom_BezierSurface
from OCP.gp import gp_Pnt

from core.geometry.errors import GeomError
from core.geometry.refs import face_sig
from core.geometry.serialize import from_brep, to_brep
from core.geometry.surface_poles import (
    _faces,
    edit_poles,
    edit_poles_job,
    face_poles,
    face_poles_job,
)


def _patch(z=lambda i, j: 0.0):
    """A 4x4 Bezier patch over x, y in [0, 3]: the pole at (i, j) sits at (i, j, z(i, j))."""
    a = Array2_gp_Pnt(1, 4, 1, 4)
    for i in range(4):
        for j in range(4):
            a.SetValue(i + 1, j + 1, gp_Pnt(i, j, z(i, j)))
    return BRepBuilderAPI_MakeFace(Geom_BezierSurface(a), 1e-6).Face()


def _surface_at(face, u, v):
    from OCP.BRep import BRep_Tool
    from OCP.TopoDS import TopoDS

    return BRep_Tool.Surface_s(TopoDS.Face(face)).Value(u, v)


def test_reads_the_pole_grid():
    f = _patch(lambda i, j: i + j)
    g = face_poles(f, [f])
    assert (g["nu"], g["nv"], g["u_degree"], g["v_degree"]) == (4, 4, 3, 3)
    assert g["rational"] is False
    assert g["poles"][2][1][:3] == pytest.approx([2, 1, 3])
    assert g["poles"][2][1][3] == 1.0
    assert [k for k, _ in g["u_knots"]] == [0.0, 1.0]


def test_moving_a_corner_pole_moves_the_corner_exactly():
    f = _patch()
    out = edit_poles(f, [f], [{"i": 3, "j": 3, "d": [0, 0, 5]}])
    p = _surface_at(_faces(out)[0], 1.0, 1.0)
    assert (p.X(), p.Y(), p.Z()) == pytest.approx((3, 3, 5), abs=1e-9)


def test_inner_pole_moves_the_surface_by_its_basis_weight():
    f = _patch()
    out = edit_poles(f, [f], [{"i": 1, "j": 1, "d": [0, 0, 3]}])
    # B(1,3)(0.5) = 0.375 in both directions
    assert _surface_at(_faces(out)[0], 0.5, 0.5).Z() == pytest.approx(3 * 0.375 * 0.375, abs=1e-9)
    # corners stay
    assert _surface_at(_faces(out)[0], 0.0, 0.0).Z() == pytest.approx(0, abs=1e-9)


def test_weight_pulls_the_surface_toward_the_pole():
    f = _patch(lambda i, j: 4.0 if (i, j) == (1, 1) else 0.0)
    before = _surface_at(_faces(f)[0], 0.4, 0.4).Z()
    out = edit_poles(f, [f], [{"i": 1, "j": 1, "w": 3.0}])
    assert _surface_at(_faces(out)[0], 0.4, 0.4).Z() > before
    assert face_poles(out, _faces(out))["rational"] is True


def test_knot_insertion_keeps_the_shape_and_adds_poles():
    f = _patch(lambda i, j: (i - 1.5) ** 2 + j)
    out = edit_poles(f, [f], [], insert_u=[0.5], insert_v=[0.25, 0.75])
    g = face_poles(out, _faces(out))
    assert (g["nu"], g["nv"]) == (5, 6)
    for u, v in [(0.1, 0.2), (0.5, 0.5), (0.9, 0.8)]:
        a, b = _surface_at(f, u, v), _surface_at(_faces(out)[0], u, v)
        assert a.Distance(b) < 1e-9


def test_pole_index_outside_the_net_is_refused():
    f = _patch()
    with pytest.raises(GeomError, match="outside"):
        edit_poles(f, [f], [{"i": 4, "j": 0, "d": [0, 0, 1]}])


def test_knot_outside_the_domain_is_refused():
    f = _patch()
    with pytest.raises(GeomError, match="inside"):
        edit_poles(f, [f], [], insert_u=[1.0])


def test_nothing_to_edit_is_refused():
    f = _patch()
    with pytest.raises(GeomError, match="nothing"):
        edit_poles(f, [f], [])


def test_edited_face_keeps_orientation():
    f = _patch()
    rev = f.Reversed()
    out = edit_poles(rev, [rev], [{"i": 1, "j": 1, "d": [0, 0, 1]}])
    assert _faces(out)[0].Orientation() == rev.Orientation()


def test_trimmed_face_is_refused():
    from OCP.BRepAlgoAPI import BRepAlgoAPI_Cut

    box = BRepPrimAPI_MakeBox(20, 20, 20).Shape()
    hole = BRepPrimAPI_MakeBox(4, 4, 30).Shape()
    from OCP.BRepBuilderAPI import BRepBuilderAPI_Transform
    from OCP.gp import gp_Trsf, gp_Vec

    t = gp_Trsf()
    t.SetTranslation(gp_Vec(8, 8, -5))
    hole = BRepBuilderAPI_Transform(hole, t).Shape()
    holed = BRepAlgoAPI_Cut(box, hole).Shape()
    top = next(f for f in _faces(holed) if face_sig(f)["mid"][2] == 20)
    with pytest.raises(GeomError, match="trimmed"):
        edit_poles(holed, [top], [{"i": 0, "j": 0, "d": [0, 0, 1]}])


def test_two_faces_inner_pole_ok_boundary_pole_refused():
    # two bicubic patches side by side, sharing the edge x = 3
    def patch(x0):
        a = Array2_gp_Pnt(1, 4, 1, 4)
        for i in range(4):
            for j in range(4):
                a.SetValue(i + 1, j + 1, gp_Pnt(x0 + i, j, 0))
        return BRepBuilderAPI_MakeFace(Geom_BezierSurface(a), 1e-6).Face()

    from OCP.BRepBuilderAPI import BRepBuilderAPI_Sewing

    sew = BRepBuilderAPI_Sewing(1e-6)
    left, right = patch(0), patch(3)
    sew.Add(left)
    sew.Add(right)
    sew.Perform()
    body = sew.SewedShape()
    faces = _faces(body)
    target = next(f for f in faces if face_sig(f)["mid"][0] < 3)
    out = edit_poles(body, [target], [{"i": 1, "j": 1, "d": [0, 0, 2]}])
    assert len(_faces(out)) == 2
    with pytest.raises(GeomError, match="tear"):
        edit_poles(body, [target], [{"i": 3, "j": 1, "d": [0, 0, 2]}])


def test_jobs_round_trip_through_brep():
    f = _patch()
    brep = to_brep(f)
    ref = [face_sig(_faces(from_brep(brep))[0])]
    g = face_poles_job(brep, ref)
    assert g["nu"] == 4
    out, m = edit_poles_job(brep, ref, [{"i": 3, "j": 3, "d": [0, 0, 5]}])
    assert m["faces"] == 1
    assert _surface_at(_faces(from_brep(out))[0], 1.0, 1.0).Z() == pytest.approx(5, abs=1e-9)
