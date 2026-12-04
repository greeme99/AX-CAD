"""S9 reverse engineering, slice 1: read an STL mesh and recognise its analytic faces.

Sequential RANSAC on triangle centroids + normals finds planes, spheres and cylinders; each is
refined by least squares and reported with its deviation from the mesh (mm). Nothing is built
yet: this is the "what surfaces are in this scan" step that B-spline fitting will build on.

Limits (ponytail): centroid-based support (no connectivity, so one region may be several
patches of the same surface), no cones/tori/freeform, no body creation from the result.
"""

from __future__ import annotations

import re
import struct
from typing import Any

import numpy as np
from scipy.optimize import least_squares
from scipy.spatial import cKDTree

from core.geometry.errors import GeomError

MAX_TRIANGLES = 500_000
MAX_REGIONS = 30
MIN_REGION_AREA_FRAC = 0.01
RANSAC_TRIES = 400
NEIGHBOURS = 30
NORMAL_TOL_DEG = 15.0
WELD_DECIMALS = 6
CURVED_MARGIN = 1.05  # a sphere/cylinder must out-support the plane by 5 %


def read_stl(data: bytes) -> tuple[np.ndarray, np.ndarray]:
    """(vertices n x 3, triangles m x 3) of a binary or ASCII STL, welded, degenerates dropped."""
    n = len(data)
    tri: np.ndarray | None = None
    if n >= 84 and 84 + 50 * struct.unpack_from("<I", data, 80)[0] == n:
        count = struct.unpack_from("<I", data, 80)[0]
        if count > MAX_TRIANGLES:
            raise GeomError("GEOM_INVALID_PARAM", f"STL has more than {MAX_TRIANGLES} triangles")
        rec = np.frombuffer(
            data,
            dtype=np.dtype([("n", "<f4", 3), ("v", "<f4", (3, 3)), ("a", "<u2")]),
            offset=84,
            count=count,
        )
        tri = rec["v"].astype(np.float64)
    elif data.lstrip()[:5].lower() == b"solid" and b"facet" in data[:2000].lower():
        nums = re.findall(rb"vertex\s+(\S+)\s+(\S+)\s+(\S+)", data)
        if len(nums) % 3 or len(nums) // 3 > MAX_TRIANGLES:
            raise GeomError("STEP_INVALID_FILE", "Not a valid STL file")
        try:
            tri = np.array(nums, dtype=np.float64).reshape(-1, 3, 3)
        except ValueError:
            raise GeomError("STEP_INVALID_FILE", "Not a valid STL file") from None
    if tri is None or len(tri) == 0 or not np.isfinite(tri).all():
        raise GeomError("STEP_INVALID_FILE", "Not a valid STL file")
    pts = np.round(tri.reshape(-1, 3), WELD_DECIMALS)
    verts, inv = np.unique(pts, axis=0, return_inverse=True)
    faces = inv.reshape(-1, 3)
    keep = (
        (faces[:, 0] != faces[:, 1]) & (faces[:, 1] != faces[:, 2]) & (faces[:, 0] != faces[:, 2])
    )
    faces = faces[keep]
    if len(faces) == 0:
        raise GeomError("STEP_INVALID_FILE", "STL has no usable triangles")
    return verts, faces


def _unit(v: np.ndarray) -> np.ndarray:
    return v / np.maximum(np.linalg.norm(v, axis=-1, keepdims=True), 1e-300)


# ── primitives: residual (signed distance, mm) and normal at points ────────────────────────


class _Prim:
    kind = ""

    def dist(self, p: np.ndarray) -> np.ndarray:
        raise NotImplementedError

    def normal(self, p: np.ndarray) -> np.ndarray:
        raise NotImplementedError

    def params(self) -> dict[str, Any]:
        raise NotImplementedError


class _Plane(_Prim):
    kind = "PLANE"

    def __init__(self, point: np.ndarray, n: np.ndarray) -> None:
        self.point, self.n = point, _unit(n)

    def dist(self, p: np.ndarray) -> np.ndarray:
        return (p - self.point) @ self.n

    def normal(self, p: np.ndarray) -> np.ndarray:
        return np.broadcast_to(self.n, p.shape)

    def params(self) -> dict[str, Any]:
        return {"point": self.point.tolist(), "normal": self.n.tolist()}


class _Sphere(_Prim):
    kind = "SPHERE"

    def __init__(self, c: np.ndarray, r: float) -> None:
        self.c, self.r = c, float(r)

    def dist(self, p: np.ndarray) -> np.ndarray:
        return np.linalg.norm(p - self.c, axis=1) - self.r

    def normal(self, p: np.ndarray) -> np.ndarray:
        return _unit(p - self.c)

    def params(self) -> dict[str, Any]:
        return {"center": self.c.tolist(), "radius": self.r}


class _Cylinder(_Prim):
    kind = "CYLINDER"

    def __init__(self, q: np.ndarray, a: np.ndarray, r: float) -> None:
        self.q, self.a, self.r = q, _unit(a), float(r)

    def _radial(self, p: np.ndarray) -> np.ndarray:
        d = p - self.q
        return d - np.outer(d @ self.a, self.a)

    def dist(self, p: np.ndarray) -> np.ndarray:
        return np.linalg.norm(self._radial(p), axis=1) - self.r

    def normal(self, p: np.ndarray) -> np.ndarray:
        return _unit(self._radial(p))

    def params(self) -> dict[str, Any]:
        return {"point": self.q.tolist(), "axis": self.a.tolist(), "radius": self.r}


# ── candidates from 1-2 oriented points ───────────────────────────────────────────────────


def _line_closest(
    p1: np.ndarray, d1: np.ndarray, p2: np.ndarray, d2: np.ndarray
) -> np.ndarray | None:
    """Midpoint of the closest approach of two lines (None when nearly parallel)."""
    w = p1 - p2
    b = d1 @ d2
    den = 1.0 - b * b
    if den < 1e-6:
        return None
    d, e = d1 @ w, d2 @ w
    s = (b * e - d) / den
    t = (e - b * d) / den
    return ((p1 + s * d1) + (p2 + t * d2)) / 2


def _sphere_from(c: np.ndarray, n: np.ndarray, diag: float) -> _Sphere | None:
    ctr = _line_closest(c[0], n[0], c[1], n[1])
    if ctr is None:
        return None
    r = float(np.mean(np.linalg.norm(c - ctr, axis=1)))
    return _Sphere(ctr, r) if 1e-6 < r < 10 * diag else None


def _cylinder_from(c: np.ndarray, n: np.ndarray, diag: float) -> _Cylinder | None:
    ax = np.cross(n[0], n[1])
    if np.linalg.norm(ax) < 0.1:  # normals within ~6 deg: no axis
        return None
    ax = _unit(ax)
    n2 = _unit(n - np.outer(n @ ax, ax))
    ctr = _line_closest(c[0], n2[0], c[1], n2[1])
    if ctr is None:
        return None
    r = float(np.mean(np.linalg.norm((c - ctr) - np.outer((c - ctr) @ ax, ax), axis=1)))
    return _Cylinder(ctr, ax, r) if 1e-6 < r < 10 * diag else None


# ── support and refinement ─────────────────────────────────────────────────────────────────


def _support(prim: _Prim, c: np.ndarray, n: np.ndarray, area: np.ndarray, tol: float) -> np.ndarray:
    ok = np.abs(prim.dist(c)) < tol
    ok &= np.abs(np.einsum("ij,ij->i", n, prim.normal(c))) > np.cos(np.radians(NORMAL_TOL_DEG))
    return ok


def _refine(prim: _Prim, pts: np.ndarray, w: np.ndarray) -> _Prim:
    if isinstance(prim, _Plane):
        ctr = np.average(pts, axis=0, weights=w)
        _, _, vt = np.linalg.svd((pts - ctr) * np.sqrt(w)[:, None], full_matrices=False)
        n = vt[2] if vt[2] @ prim.n >= 0 else -vt[2]
        return _Plane(ctr, n)
    if isinstance(prim, _Sphere):
        a = np.hstack([2 * pts, np.ones((len(pts), 1))])
        b = (pts**2).sum(axis=1)
        sol, *_ = np.linalg.lstsq(a * np.sqrt(w)[:, None], b * np.sqrt(w), rcond=None)
        r2 = sol[3] + sol[:3] @ sol[:3]
        return _Sphere(sol[:3], float(np.sqrt(r2))) if r2 > 0 else prim
    assert isinstance(prim, _Cylinder)
    a0 = prim.a
    u = _unit(np.cross(a0, [1.0, 0.0, 0.0] if abs(a0[0]) < 0.9 else [0.0, 1.0, 0.0]))
    v = np.cross(a0, u)
    q0 = prim.q - (prim.q @ a0) * a0  # axis point in the plane through the origin normal to a0

    def build(x: np.ndarray) -> _Cylinder:
        ax = _unit(a0 + x[0] * u + x[1] * v)
        q = q0 + x[2] * u + x[3] * v
        return _Cylinder(q, ax, x[4])

    res = least_squares(
        lambda x: build(x).dist(pts) * np.sqrt(w),
        np.array([0.0, 0.0, 0.0, 0.0, prim.r]),
        loss="soft_l1",
        f_scale=max(prim.r * 1e-3, 1e-6),
    )
    out = build(res.x)
    return out if out.r > 1e-6 else prim


def _best_candidate(
    c: np.ndarray,
    n: np.ndarray,
    area: np.ndarray,
    live: np.ndarray,
    tree: cKDTree,
    tol: float,
    diag: float,
    rng: np.random.Generator,
) -> tuple[_Prim, np.ndarray] | None:
    idx = np.flatnonzero(live)
    best: tuple[float, _Prim, np.ndarray] | None = None
    plane_score = 0.0
    for _ in range(RANSAC_TRIES):
        i = int(rng.choice(idx))
        near = [j for j in tree.query(c[i], k=NEIGHBOURS)[1] if live[j] and j != i]
        cands: list[_Prim] = [_Plane(c[i], n[i])]
        if near:
            j = int(rng.choice(near))
            pair = [i, j]
            for make in (_sphere_from, _cylinder_from):
                p = make(c[pair], n[pair], diag)
                if p is not None:
                    cands.append(p)
        for prim in cands:
            ok = _support(prim, c, n, area, tol) & live
            score = float(area[ok].sum())
            if isinstance(prim, _Plane):
                plane_score = max(plane_score, score)
            else:
                score /= CURVED_MARGIN  # prefer the simpler surface on near-ties
            if best is None or score > best[0]:
                best = (score, prim, ok)
    return None if best is None else (best[1], best[2])


def analyze(
    verts: np.ndarray, faces: np.ndarray, tol_mm: float | None = None, seed: int = 0
) -> dict[str, Any]:
    """Recognise planes / spheres / cylinders. tol_mm defaults to 0.1 % of the bbox diagonal."""
    if len(faces) > MAX_TRIANGLES:
        raise GeomError("GEOM_INVALID_PARAM", f"too many triangles (max {MAX_TRIANGLES})")
    a, b, c3 = verts[faces[:, 0]], verts[faces[:, 1]], verts[faces[:, 2]]
    cross = np.cross(b - a, c3 - a)
    area = np.linalg.norm(cross, axis=1) / 2
    n = _unit(cross)
    c = (a + b + c3) / 3
    diag = float(np.linalg.norm(verts.max(axis=0) - verts.min(axis=0)))
    if diag <= 0:
        raise GeomError("GEOM_INVALID_PARAM", "the mesh has no extent")
    tol = tol_mm if tol_mm is not None else diag * 1e-3
    if not tol > 0:
        raise GeomError("GEOM_INVALID_PARAM", "tolerance must be > 0")
    total = float(area.sum())
    tree = cKDTree(c)
    rng = np.random.default_rng(seed)
    live = np.ones(len(faces), dtype=bool)
    regions: list[dict[str, Any]] = []
    while len(regions) < MAX_REGIONS and live.any():
        found = _best_candidate(c, n, area, live, tree, tol, diag, rng)
        if found is None:
            break
        prim, ok = found
        for _ in range(2):  # refine on the inliers, then re-collect them
            if ok.sum() < 3:
                break
            prim = _refine(prim, c[ok], area[ok])
            ok = _support(prim, c, n, area, tol) & live
        if area[ok].sum() < MIN_REGION_AREA_FRAC * total:
            break
        tv = np.unique(faces[ok])
        dev = np.abs(prim.dist(verts[tv]))
        regions.append(
            {
                "kind": prim.kind,
                **prim.params(),
                "triangles": int(ok.sum()),
                "area_mm2": float(area[ok].sum()),
                "area_pct": float(100 * area[ok].sum() / total),
                "rms_mm": float(np.sqrt(np.mean(dev**2))),
                "max_mm": float(dev.max()),
            }
        )
        live &= ~ok
    covered = float(area[~live].sum())
    return {
        "triangles": len(faces),
        "vertices": len(verts),
        "bbox_diag_mm": diag,
        "tol_mm": tol,
        "regions": regions,
        "coverage_pct": float(100 * covered / total),
    }


def analyze_stl_job(data: bytes, tol_mm: float | None = None) -> dict[str, Any]:
    verts, faces = read_stl(data)
    return analyze(verts, faces, tol_mm)
