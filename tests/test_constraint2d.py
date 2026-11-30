"""Tests for 2D constraint adapter, parameter engine and DXF persistence."""

import math

import pytest

from core.geometry.constraint2d import (
    HandleMap,
    auto_constrain,
    build_solver_input,
    convert_constraints,
    decompose_lwpolyline,
    solve_2d,
)
from core.geometry.errors import GeomError
from core.geometry.parameters import ParameterError, ParamTable, link_constraints

# ---------------------------------------------------------------------------
# HandleMap
# ---------------------------------------------------------------------------


class TestHandleMap:
    def test_basic(self):
        hm = HandleMap()
        i1 = hm.add("A1")
        i2 = hm.add("B2")
        assert i1 != i2
        assert hm.handle(i1) == "A1"
        assert hm.solver_id("A1") == i1
        assert hm.has("A1")
        assert not hm.has("ZZ")

    def test_idempotent(self):
        hm = HandleMap()
        i1 = hm.add("X")
        i2 = hm.add("X")
        assert i1 == i2


# ---------------------------------------------------------------------------
# build_solver_input
# ---------------------------------------------------------------------------


class TestBuildSolverInput:
    def test_line(self):
        ents = [{"handle": "H1", "dxf_type": "LINE", "geom": {"start": [0, 0], "end": [10, 0]}}]
        solver_ents, hmap = build_solver_input(ents)
        assert len(solver_ents) == 1
        assert solver_ents[0]["type"] == "LINE"
        assert hmap.has("H1")

    def test_circle(self):
        ents = [{"handle": "C1", "dxf_type": "CIRCLE", "geom": {"center": [5, 5], "radius": 3}}]
        solver_ents, _hmap = build_solver_input(ents)
        assert solver_ents[0]["type"] == "CIRCLE"
        assert solver_ents[0]["radius"] == 3.0

    def test_unsupported(self):
        ents = [{"handle": "X1", "dxf_type": "SPLINE", "geom": {}}]
        # SPLINE is not in the supported set, should be skipped (no error, just not added)
        # Actually it raises GeomError inside _dxf_to_solver_entity
        # But build_solver_input only calls it for supported types
        solver_ents, _hmap = build_solver_input(ents)
        assert len(solver_ents) == 0


# ---------------------------------------------------------------------------
# decompose_lwpolyline
# ---------------------------------------------------------------------------


class TestDecomposeLwpolyline:
    def test_straight_segments(self):
        verts = [[0, 0], [10, 0], [10, 10]]
        segs = decompose_lwpolyline("PL1", verts, closed=False)
        assert len(segs) == 2
        assert segs[0][1] == "LINE"
        assert segs[0][0] == "PL1:s0"
        assert segs[1][0] == "PL1:s1"

    def test_closed(self):
        verts = [[0, 0], [10, 0], [10, 10]]
        segs = decompose_lwpolyline("PL1", verts, closed=True)
        assert len(segs) == 3

    def test_bulge_arc(self):
        verts = [[0, 0, 1.0], [10, 0]]
        segs = decompose_lwpolyline("PL1", verts, closed=False)
        assert len(segs) == 1
        assert segs[0][1] == "ARC"
        assert segs[0][2]["radius"] > 0


# ---------------------------------------------------------------------------
# convert_constraints
# ---------------------------------------------------------------------------


class TestConvertConstraints:
    def test_basic(self):
        hm = HandleMap()
        hm.add("A")
        hm.add("B")
        cons = [
            {
                "type": "COINCIDENT",
                "refs": [{"handle": "A", "p": "end"}, {"handle": "B", "p": "start"}],
            }
        ]
        result = convert_constraints(cons, hm)
        assert result[0]["refs"][0]["e"] == hm.solver_id("A")

    def test_missing_entity(self):
        hm = HandleMap()
        hm.add("A")
        cons = [
            {
                "type": "COINCIDENT",
                "refs": [{"handle": "A", "p": "end"}, {"handle": "MISSING", "p": "start"}],
            }
        ]
        with pytest.raises(GeomError):
            convert_constraints(cons, hm)


# ---------------------------------------------------------------------------
# solve_2d
# ---------------------------------------------------------------------------


class TestSolve2D:
    def test_horizontal_constraint(self):
        ents = [
            {"handle": "L1", "dxf_type": "LINE", "geom": {"start": [0, 0], "end": [10, 2]}},
        ]
        cons = [{"type": "HORIZONTAL", "refs": [{"handle": "L1", "p": "edge"}]}]
        result = solve_2d(ents, cons)
        assert result["status"] in ("ok", "OK", "converged")
        solved_line = result["entities"][0]
        assert abs(solved_line["start"][1] - solved_line["end"][1]) < 0.01

    def test_fixed_distance(self):
        ents = [
            {"handle": "P1", "dxf_type": "POINT", "geom": {"point": [0, 0]}},
            {"handle": "P2", "dxf_type": "POINT", "geom": {"point": [5, 0]}},
        ]
        cons = [
            {"type": "FIXED", "refs": [{"handle": "P1", "p": "center"}]},
            {
                "type": "DISTANCE",
                "refs": [{"handle": "P1", "p": "center"}, {"handle": "P2", "p": "center"}],
                "value": 10.0,
            },
        ]
        result = solve_2d(ents, cons)
        p1 = result["entities"][0]["point"]
        p2 = result["entities"][1]["point"]
        assert abs(math.hypot(p2[0] - p1[0], p2[1] - p1[1]) - 10.0) < 0.01


# ---------------------------------------------------------------------------
# ParamTable
# ---------------------------------------------------------------------------


class TestParamTable:
    def test_basic_eval(self):
        pt = ParamTable()
        pt.set("width", "100")
        pt.set("height", "width / 2")
        pt.evaluate_all()
        assert pt.value("width") == 100.0
        assert pt.value("height") == 50.0

    def test_circular_ref(self):
        pt = ParamTable()
        pt.set("a", "b + 1")
        pt.set("b", "a + 1")
        with pytest.raises(ParameterError):
            pt.evaluate_all()

    def test_self_ref(self):
        pt = ParamTable()
        with pytest.raises(ParameterError):
            pt.set("x", "x + 1")

    def test_rename(self):
        pt = ParamTable()
        pt.set("old", "10")
        pt.set("dep", "old * 2")
        pt.rename("old", "new")
        pt.evaluate_all()
        assert pt.value("new") == 10.0
        assert pt.value("dep") == 20.0

    def test_remove_with_dependents(self):
        pt = ParamTable()
        pt.set("a", "1")
        pt.set("b", "a + 1")
        with pytest.raises(ParameterError):
            pt.remove("a")

    def test_serialization(self):
        pt = ParamTable()
        pt.set("x", "42")
        pt.set("y", "x + 8")
        pt.evaluate_all()
        data = pt.to_list()
        pt2 = ParamTable()
        pt2.from_list(data)
        pt2.evaluate_all()
        assert pt2.value("y") == 50.0

    def test_max_params(self):
        pt = ParamTable()
        for i in range(200):
            pt.set(f"p{i}", str(i))
        with pytest.raises(ParameterError):
            pt.set("overflow", "0")


# ---------------------------------------------------------------------------
# link_constraints
# ---------------------------------------------------------------------------


class TestLinkConstraints:
    def test_expression_value(self):
        pt = ParamTable()
        pt.set("d1", "100")
        cons = [{"type": "DISTANCE", "refs": [], "value": "=d1"}]
        result = link_constraints(cons, pt)
        assert result[0]["value"] == 100.0

    def test_expression_formula(self):
        pt = ParamTable()
        pt.set("r", "25")
        cons = [{"type": "RADIUS", "refs": [], "value": "=r * 2"}]
        result = link_constraints(cons, pt)
        assert result[0]["value"] == 50.0

    def test_non_expression_passthrough(self):
        pt = ParamTable()
        cons = [{"type": "DISTANCE", "refs": [], "value": 42.0}]
        result = link_constraints(cons, pt)
        assert result[0]["value"] == 42.0


# ---------------------------------------------------------------------------
# auto_constrain
# ---------------------------------------------------------------------------


class TestAutoConstrain:
    def test_coincident(self):
        ents = [
            {"handle": "L1", "dxf_type": "LINE", "geom": {"start": [0, 0], "end": [10, 0]}},
            {"handle": "L2", "dxf_type": "LINE", "geom": {"start": [10, 0.5], "end": [20, 0]}},
        ]
        result = auto_constrain(ents, tolerance=1.0)
        types = {c["type"] for c in result}
        assert "COINCIDENT" in types

    def test_horizontal(self):
        ents = [
            {"handle": "L1", "dxf_type": "LINE", "geom": {"start": [0, 0], "end": [100, 0]}},
        ]
        result = auto_constrain(ents, tolerance=1.0)
        types = {c["type"] for c in result}
        assert "HORIZONTAL" in types

    def test_vertical(self):
        ents = [
            {"handle": "L1", "dxf_type": "LINE", "geom": {"start": [0, 0], "end": [0, 100]}},
        ]
        result = auto_constrain(ents, tolerance=1.0)
        types = {c["type"] for c in result}
        assert "VERTICAL" in types

    def test_parallel(self):
        ents = [
            {"handle": "L1", "dxf_type": "LINE", "geom": {"start": [0, 0], "end": [10, 5]}},
            {"handle": "L2", "dxf_type": "LINE", "geom": {"start": [0, 10], "end": [10, 15]}},
        ]
        result = auto_constrain(ents, tolerance=1.0)
        types = {c["type"] for c in result}
        assert "PARALLEL" in types

    def test_concentric(self):
        ents = [
            {"handle": "C1", "dxf_type": "CIRCLE", "geom": {"center": [10, 10], "radius": 5}},
            {"handle": "C2", "dxf_type": "CIRCLE", "geom": {"center": [10, 10.3], "radius": 10}},
        ]
        result = auto_constrain(ents, tolerance=1.0)
        types = {c["type"] for c in result}
        assert "CONCENTRIC" in types
