"""S9 reverse engineering, slice 2: fit one bicubic B-spline sheet to a mesh.

The mesh is flattened onto its best-fit plane (PCA) to get a (u, v) parameter for every vertex;
the control net is the regularised least-squares fit of the vertices, so a scan of a panel,
blade, shell or terrain becomes a real NURBS sheet body (thicken it for a solid). Deviation of
the vertices from the sheet is reported in mm.

Limits (ponytail): the mesh must be a height field over its best-fit plane (a closed or folded
mesh is refused: cut it first); the sheet covers the whole bounding rectangle, not the mesh
outline; degree is fixed at 3 and the net size is chosen by the caller.
"""

from __future__ import annotations

from typing import Any

import numpy as np
import scipy.sparse as sp
from OCP.BRepBuilderAPI import BRepBuilderAPI_MakeFace
from OCP.collections import Array1_double, Array1_int, Array2_gp_Pnt
from OCP.Geom import Geom_BSplineSurface
from OCP.gp import gp_Pnt
from scipy.interpolate import BSpline
from scipy.sparse.linalg import spsolve

from core.geometry.errors import GeomError
from core.geometry.reverse import read_points, read_stl
from core.geometry.surface_edit import _check, _edit_job, _fix

DEGREE = 3
MIN_NET = 4
MAX_NET = 60
FOLD_AREA_FRAC = 0.005  # area facing the other way before the mesh counts as folded
CLOUD_RMS_FRAC = 0.02  # a point cloud whose fit misses by more than this of its size folds


def _knots(n: int) -> np.ndarray:
    """Clamped uniform knot vector for n control points."""
    inner = np.linspace(0, 1, n - DEGREE + 1)[1:-1]
    return np.concatenate([np.zeros(DEGREE + 1), inner, np.ones(DEGREE + 1)])


def _basis(x: np.ndarray, n: int) -> tuple[np.ndarray, np.ndarray]:
    """(column indices, values) of the DEGREE+1 non-zero basis functions of each sample."""
    m = BSpline.design_matrix(np.clip(x, 0.0, 1.0), _knots(n), DEGREE).tocsr()
    return m.indices.reshape(-1, DEGREE + 1), m.data.reshape(-1, DEGREE + 1)


def _design(u: np.ndarray, v: np.ndarray, nu: int, nv: int) -> sp.csr_matrix:
    iu, bu = _basis(u, nu)
    iv, bv = _basis(v, nv)
    k = DEGREE + 1
    cols = (iu[:, :, None] * nv + iv[:, None, :]).reshape(len(u), k * k)
    vals = (bu[:, :, None] * bv[:, None, :]).reshape(len(u), k * k)
    rows = np.repeat(np.arange(len(u)), k * k)
    return sp.csr_matrix((vals.ravel(), (rows, cols.ravel())), shape=(len(u), nu * nv))


def _second_diff(n: int) -> sp.csr_matrix:
    return sp.diags([1.0, -2.0, 1.0], [0, 1, 2], shape=(n - 2, n), format="csr")


def _folds() -> GeomError:
    return GeomError(
        "GEOM_INVALID_PARAM",
        "the data folds over its best-fit plane (closed or overhanging): "
        "cut it to one open surface first",
    )


def _flatten(verts: np.ndarray, faces: np.ndarray | None) -> tuple[np.ndarray, np.ndarray]:
    """(u, v) in [0, 1]^2 of every vertex over the best-fit plane; refuses folded meshes."""
    ctr = verts.mean(axis=0)
    _, _, vt = np.linalg.svd(verts - ctr, full_matrices=False)
    xy = (verts - ctr) @ vt[:2].T
    lo, hi = xy.min(axis=0), xy.max(axis=0)
    span = hi - lo
    if not (span > 1e-9).all():
        raise GeomError("GEOM_INVALID_PARAM", "the mesh is degenerate (no extent in a plane)")
    if faces is not None:  # a point cloud has no triangles: checked on the fit residual instead
        a, b, c = xy[faces[:, 0]], xy[faces[:, 1]], xy[faces[:, 2]]
        sa = ((b - a)[:, 0] * (c - a)[:, 1] - (b - a)[:, 1] * (c - a)[:, 0]) / 2
        total = np.abs(sa).sum()
        wrong = min(sa[sa > 0].sum(), -sa[sa < 0].sum())
        if total <= 0 or wrong > FOLD_AREA_FRAC * total:
            raise _folds()
    uv = (xy - lo) / span
    return uv[:, 0], uv[:, 1]


def fit_mesh(
    verts: np.ndarray,
    faces: np.ndarray | None,
    nu: int = 8,
    nv: int = 8,
    smoothing: float = 1e-3,
) -> tuple[Geom_BSplineSurface, dict[str, Any]]:
    """Bicubic B-spline surface with an nu x nv control net + its deviation statistics (mm)."""
    if not (MIN_NET <= nu <= MAX_NET and MIN_NET <= nv <= MAX_NET):
        raise GeomError("GEOM_INVALID_PARAM", f"net size must be {MIN_NET}..{MAX_NET}")
    if not 0 <= smoothing <= 10:
        raise GeomError("GEOM_INVALID_PARAM", "smoothing must be 0..10")
    if len(verts) < 2 * nu * nv:
        raise GeomError("GEOM_INVALID_PARAM", "too few mesh vertices for this net size")
    u, v = _flatten(verts, faces)
    a = _design(u, v, nu, nv)
    lam = np.sqrt(smoothing * len(verts) / (nu * nv))
    reg = sp.vstack(
        [
            sp.kron(_second_diff(nu), sp.identity(nv)),
            sp.kron(sp.identity(nu), _second_diff(nv)),
        ]
    ).tocsr()
    lhs = (a.T @ a + lam**2 * (reg.T @ reg)).tocsc()
    rhs = a.T @ verts
    pts = np.column_stack([spsolve(lhs, rhs[:, k]) for k in range(3)])
    if not np.isfinite(pts).all():
        raise GeomError("GEOM_BOOLEAN_FAILED", "the fit did not converge")
    res = np.linalg.norm(a @ pts - verts, axis=1)
    diag = float(np.linalg.norm(verts.max(axis=0) - verts.min(axis=0)))
    if faces is None and float(np.sqrt(np.mean(res**2))) > CLOUD_RMS_FRAC * diag:
        raise _folds()
    poles = Array2_gp_Pnt(1, nu, 1, nv)
    for i in range(nu):
        for j in range(nv):
            q = pts[i * nv + j]
            poles.SetValue(i + 1, j + 1, gp_Pnt(float(q[0]), float(q[1]), float(q[2])))

    def knot_arrays(n: int) -> tuple[Array1_double, Array1_int]:
        inner = np.linspace(0, 1, n - DEGREE + 1)
        kk, mm = Array1_double(1, len(inner)), Array1_int(1, len(inner))
        for i, x in enumerate(inner):
            kk.SetValue(i + 1, float(x))
            mm.SetValue(i + 1, DEGREE + 1 if i in (0, len(inner) - 1) else 1)
        return kk, mm

    uk, um = knot_arrays(nu)
    vk, vm = knot_arrays(nv)
    surf = Geom_BSplineSurface(poles, uk, vk, um, vm, DEGREE, DEGREE)
    stats = {
        "vertices": len(verts),
        "net": [nu, nv],
        "rms_mm": float(np.sqrt(np.mean(res**2))),
        "max_mm": float(res.max()),
        "max_pct_of_diag": float(100 * res.max() / diag),
    }
    return surf, stats


def fit_mesh_job(
    data: bytes, nu: int = 8, nv: int = 8, smoothing: float = 1e-3, fmt: str = "STL"
) -> tuple[bytes, dict[str, Any]]:
    """fmt: STL (mesh) or XYZ / PLY (point cloud, also the vertices of a PLY mesh)."""
    verts, faces = read_stl(data) if fmt == "STL" else (read_points(data, fmt), None)
    surf, stats = fit_mesh(verts, faces, nu, nv, smoothing)
    maker = BRepBuilderAPI_MakeFace(surf, 1e-6)
    if not maker.IsDone():
        raise GeomError("GEOM_BOOLEAN_FAILED", "the fitted surface could not be made into a face")
    brep, metrics = _edit_job(_check(_fix(maker.Face()), "fitted face is invalid"))
    return brep, {**metrics, "fit": stats}
