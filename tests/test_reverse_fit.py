"""S9 reverse engineering: B-spline sheet fitted to an STL height field."""

import struct

import numpy as np
import pytest
from OCP.BRep import BRep_Tool
from OCP.TopAbs import TopAbs_FACE
from OCP.TopExp import TopExp_Explorer
from OCP.TopoDS import TopoDS

from core.geometry.errors import GeomError
from core.geometry.reverse_fit import fit_mesh_job
from core.geometry.serialize import from_brep


def _stl(tris) -> bytes:
    out = bytearray(80) + struct.pack("<I", len(tris))
    for t in tris:
        out += struct.pack("<12fH", 0, 0, 0, *np.array(t, dtype=np.float32).ravel(), 0)
    return bytes(out)


def _grid(f, n=40, size=60.0, rot=None):
    """A height-field mesh z = f(x, y) over [0, size]^2, optionally rotated."""
    xs = np.linspace(0, size, n)
    pts = np.array([[[x, y, f(x, y)] for y in xs] for x in xs])
    if rot is not None:
        pts = pts @ rot.T
    tris = []
    for i in range(n - 1):
        for j in range(n - 1):
            a, b, c, d = pts[i, j], pts[i + 1, j], pts[i + 1, j + 1], pts[i, j + 1]
            tris += [[a, b, c], [a, c, d]]
    return tris


def _rot():
    a, b = np.radians(25), np.radians(-40)
    rx = np.array([[1, 0, 0], [0, np.cos(a), -np.sin(a)], [0, np.sin(a), np.cos(a)]])
    rz = np.array([[np.cos(b), -np.sin(b), 0], [np.sin(b), np.cos(b), 0], [0, 0, 1]])
    return rz @ rx


def _wave(x, y):
    return 4 * np.sin(x / 12) * np.cos(y / 15) + 0.02 * x


def test_wavy_panel_becomes_one_bspline_face_within_tolerance():
    brep, m = fit_mesh_job(_stl(_grid(_wave)), 10, 10)
    shape = from_brep(brep)
    ex = TopExp_Explorer(shape, TopAbs_FACE)
    assert ex.More()
    surf = BRep_Tool.Surface_s(TopoDS.Face(ex.Current()))
    assert surf.DynamicType().Name() == "Geom_BSplineSurface"
    assert m["fit"]["net"] == [10, 10]
    assert m["fit"]["max_mm"] < 0.1 and m["fit"]["rms_mm"] < 0.03
    assert m["kind"] == "sheet"


def test_tilted_mesh_is_fitted_the_same():
    _, m = fit_mesh_job(_stl(_grid(_wave, rot=_rot())), 10, 10)
    assert m["fit"]["max_mm"] < 0.1


def test_finer_net_fits_closer():
    stl = _stl(_grid(lambda x, y: 3 * np.sin(x / 5) * np.sin(y / 5)))
    coarse = fit_mesh_job(stl, 5, 5)[1]["fit"]["rms_mm"]
    fine = fit_mesh_job(stl, 14, 14)[1]["fit"]["rms_mm"]
    assert fine < coarse / 3


def test_closed_mesh_is_refused():
    n, tris = 16, []
    for i in range(n):
        for j in range(2 * n):

            def p(a, b):
                t, ph = np.pi * a / n, np.pi * b / n
                return [10 * np.sin(t) * np.cos(ph), 10 * np.sin(t) * np.sin(ph), 10 * np.cos(t)]

            tris += [
                [p(i, j), p(i + 1, j), p(i + 1, j + 1)],
                [p(i, j), p(i + 1, j + 1), p(i, j + 1)],
            ]
    with pytest.raises(GeomError, match="folds"):
        fit_mesh_job(_stl(tris), 6, 6)


def test_bad_net_and_tiny_mesh_are_refused():
    stl = _stl(_grid(_wave, n=10))
    with pytest.raises(GeomError, match="net size"):
        fit_mesh_job(stl, 3, 8)
    with pytest.raises(GeomError, match="too few"):
        fit_mesh_job(stl, 20, 20)


def _cloud(f, n=4000, size=60.0, seed=0):
    rng = np.random.default_rng(seed)
    xy = rng.uniform(0, size, (n, 2))
    return np.column_stack([xy, f(xy[:, 0], xy[:, 1])])


def _xyz_bytes(pts) -> bytes:
    return "\n".join(" ".join(f"{c:.5f}" for c in p) for p in pts).encode()


def test_point_cloud_fits_like_a_mesh():
    _, m = fit_mesh_job(_xyz_bytes(_cloud(_wave)), 10, 10, fmt="XYZ")
    assert m["kind"] == "sheet"
    assert m["fit"]["max_mm"] < 0.2


def test_point_cloud_fit_accepts_ply_and_noise():
    rng = np.random.default_rng(2)
    pts = _cloud(_wave)
    pts[:, 2] += rng.normal(0, 0.03, len(pts))
    head = f"ply\nformat ascii 1.0\nelement vertex {len(pts)}\nproperty float x\nproperty float y\nproperty float z\nend_header\n"
    _, m = fit_mesh_job((head + _xyz_bytes(pts).decode()).encode(), 10, 10, fmt="PLY")
    assert 0.01 < m["fit"]["rms_mm"] < 0.06  # the noise, not the shape


def test_closed_point_cloud_is_refused():
    rng = np.random.default_rng(0)
    v = rng.normal(size=(4000, 3))
    sphere = 10 * v / np.linalg.norm(v, axis=1, keepdims=True)
    with pytest.raises(GeomError, match="folds"):
        fit_mesh_job(_xyz_bytes(sphere), 6, 6, fmt="XYZ")
