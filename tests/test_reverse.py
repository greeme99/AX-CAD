"""S9 reverse engineering (STL): parse the mesh, recognise planes / spheres / cylinders."""

import struct

import numpy as np
import pytest

from core.geometry.errors import GeomError
from core.geometry.reverse import (
    analyze,
    analyze_points_job,
    analyze_stl_job,
    read_points,
    read_stl,
)


def _quad_grid(origin, du, dv, nu=12, nv=12):
    """A planar patch (nu x nv quads, two triangles each) spanned by du, dv from origin."""
    tris = []
    for i in range(nu):
        for j in range(nv):
            p = lambda a, b: origin + du * (a / nu) + dv * (b / nv)
            tris += [
                [p(i, j), p(i + 1, j), p(i + 1, j + 1)],
                [p(i, j), p(i + 1, j + 1), p(i, j + 1)],
            ]
    return tris


def _sphere(r=10.0, n=24):
    tris = []
    for i in range(n):
        for j in range(2 * n):

            def p(a, b):
                t, ph = np.pi * a / n, np.pi * b / (2 * n)
                return np.array(
                    [r * np.sin(t) * np.cos(ph), r * np.sin(t) * np.sin(ph), r * np.cos(t)]
                )

            tris += [
                [p(i, j), p(i + 1, j), p(i + 1, j + 1)],
                [p(i, j), p(i + 1, j + 1), p(i, j + 1)],
            ]
    return tris


def _cylinder(r=5.0, h=20.0, n=48, rings=6):
    tris = []
    for k in range(rings):
        z0, z1 = h * k / rings, h * (k + 1) / rings
        for j in range(n):
            a0, a1 = 2 * np.pi * j / n, 2 * np.pi * (j + 1) / n
            p = lambda a, z: np.array([r * np.cos(a), r * np.sin(a), z])
            tris += [[p(a0, z0), p(a1, z0), p(a1, z1)], [p(a0, z0), p(a1, z1), p(a0, z1)]]
    return tris


def _binary_stl(tris) -> bytes:
    out = bytearray(80) + struct.pack("<I", len(tris))
    for t in tris:
        out += struct.pack("<12fH", 0, 0, 0, *np.array(t, dtype=np.float32).ravel(), 0)
    return bytes(out)


def _ascii_stl(tris) -> bytes:
    s = "solid x\n"
    for t in tris:
        s += "facet normal 0 0 0\nouter loop\n"
        s += "".join(f"vertex {float(v[0])!r} {float(v[1])!r} {float(v[2])!r}\n" for v in t)
        s += "endloop\nendfacet\n"
    return (s + "endsolid x\n").encode()


def test_reads_binary_and_ascii_alike():
    tris = _quad_grid(np.zeros(3), np.array([10.0, 0, 0]), np.array([0, 10.0, 0]), 3, 3)
    vb, fb = read_stl(_binary_stl(tris))
    va, fa = read_stl(_ascii_stl(tris))
    assert (len(vb), len(fb)) == (16, 18)  # welded: 4x4 grid points
    assert (len(va), len(fa)) == (16, 18)


def test_garbage_is_refused():
    with pytest.raises(GeomError):
        read_stl(b"not an stl at all")
    with pytest.raises(GeomError):
        read_stl(b"solid x\nfacet\nvertex 1 2\nendsolid")


def test_sphere_is_recognised_with_its_radius_and_centre():
    tris = [[v + np.array([3.0, -2.0, 1.0]) for v in t] for t in _sphere(10.0)]
    out = analyze_stl_job(_binary_stl(tris))
    top = out["regions"][0]
    assert top["kind"] == "SPHERE"
    assert top["radius"] == pytest.approx(10.0, abs=0.05)
    assert top["center"] == pytest.approx([3, -2, 1], abs=0.05)
    assert out["coverage_pct"] > 90


def test_cylinder_with_two_planar_caps():
    side = _cylinder(5.0, 20.0)
    bottom = _quad_grid(
        np.array([-5.0, -5, 0]), np.array([10.0, 0, 0]), np.array([0, 10.0, 0]), 6, 6
    )
    top = _quad_grid(np.array([-5.0, -5, 20]), np.array([10.0, 0, 0]), np.array([0, 10.0, 0]), 6, 6)
    out = analyze_stl_job(_binary_stl(side + bottom + top))
    kinds = sorted(r["kind"] for r in out["regions"])
    assert kinds[:1] == ["CYLINDER"] and kinds.count("PLANE") == 2
    cyl = next(r for r in out["regions"] if r["kind"] == "CYLINDER")
    assert cyl["radius"] == pytest.approx(5.0, abs=0.05)
    assert abs(cyl["axis"][2]) == pytest.approx(1.0, abs=1e-3)


def test_plane_is_not_mistaken_for_a_curved_surface():
    tris = _quad_grid(np.zeros(3), np.array([30.0, 0, 0]), np.array([0, 20.0, 0]))
    out = analyze_stl_job(_binary_stl(tris))
    assert [r["kind"] for r in out["regions"]] == ["PLANE"]
    assert out["regions"][0]["max_mm"] < 1e-5


def test_noise_shows_up_as_deviation_not_as_a_missed_surface():
    rng = np.random.default_rng(1)
    tris = np.array(_sphere(10.0))
    noisy = tris + rng.normal(0, 0.02, tris.shape)  # 0.02 mm scan noise
    out = analyze(*read_stl(_binary_stl(noisy)), tol_mm=0.2)
    top = out["regions"][0]
    assert top["kind"] == "SPHERE" and top["radius"] == pytest.approx(10.0, abs=0.05)
    assert 0.005 < top["rms_mm"] < 0.05


def test_tolerance_must_be_positive():
    tris = _quad_grid(np.zeros(3), np.array([1.0, 0, 0]), np.array([0, 1.0, 0]), 2, 2)
    with pytest.raises(GeomError, match="tolerance"):
        analyze_stl_job(_binary_stl(tris), tol_mm=0)


# ── point clouds ──────────────────────────────────────────────────────────────────────────


def _cloud_sphere(r=10.0, n=3000, seed=0):
    rng = np.random.default_rng(seed)
    v = rng.normal(size=(n, 3))
    return r * v / np.linalg.norm(v, axis=1, keepdims=True) + np.array([1.0, 2.0, 3.0])


def _xyz(pts, sep=" ") -> bytes:
    return ("# x y z\n" + "\n".join(sep.join(f"{c:.6f}" for c in p) for p in pts)).encode()


def _ply(pts, fmt="binary_little_endian", extra=False) -> bytes:
    props = "property float x\nproperty float y\nproperty float z\n"
    if extra:
        props += "property uchar red\n"
    head = f"ply\nformat {fmt} 1.0\nelement vertex {len(pts)}\n{props}end_header\n"
    if fmt == "ascii":
        return (
            head + "\n".join(" ".join(f"{c:.6f}" for c in p) + (" 7" if extra else "") for p in pts)
        ).encode()
    dt = [("x", "<f4"), ("y", "<f4"), ("z", "<f4")] + ([("red", "u1")] if extra else [])
    rec = np.zeros(len(pts), dtype=dt)
    for i, k in enumerate("xyz"):
        rec[k] = pts[:, i]
    return head.encode() + rec.tobytes()


@pytest.mark.parametrize("sep", [" ", ",", ";", "\t"])
def test_xyz_reads_any_separator_and_ignores_extra_columns(sep):
    pts = _cloud_sphere(n=50)
    assert read_points(_xyz(pts, sep), "XYZ") == pytest.approx(pts, abs=1e-5)
    extra = _xyz(np.hstack([pts, np.ones((50, 1))]), sep)
    assert read_points(extra, "XYZ").shape == (50, 3)


@pytest.mark.parametrize(
    ("fmt", "extra"),
    [
        ("binary_little_endian", False),
        ("binary_little_endian", True),
        ("ascii", False),
        ("ascii", True),
    ],
)
def test_ply_ascii_and_binary_agree(fmt, extra):
    pts = _cloud_sphere(n=50)
    assert read_points(_ply(pts, fmt, extra), "PLY") == pytest.approx(pts, abs=1e-4)


def test_bad_point_files_are_refused():
    with pytest.raises(GeomError):
        read_points(b"hello world", "XYZ")
    with pytest.raises(GeomError):
        read_points(b"ply\nformat ascii 1.0\nelement face 3\nend_header\n", "PLY")
    with pytest.raises(GeomError):
        read_points(b"nothing", "PLY")


def test_sphere_cloud_is_recognised():
    out = analyze_points_job(_xyz(_cloud_sphere()), "XYZ", tol_mm=0.2)
    top = out["regions"][0]
    assert top["kind"] == "SPHERE" and top["radius"] == pytest.approx(10.0, abs=0.05)
    assert top["center"] == pytest.approx([1, 2, 3], abs=0.05)
    assert out["points"] == 3000 and out["coverage_pct"] > 90


def test_cylinder_and_plane_cloud():
    rng = np.random.default_rng(3)
    a, z = rng.uniform(0, 2 * np.pi, 3000), rng.uniform(0, 20, 3000)
    cyl = np.column_stack([5 * np.cos(a), 5 * np.sin(a), z])
    xy = rng.uniform(-15, 15, (3000, 2))
    plane = np.column_stack([xy + [30, 0], np.zeros(3000)])
    out = analyze_points_job(_ply(np.vstack([cyl, plane])), "PLY", tol_mm=0.1)
    kinds = sorted(r["kind"] for r in out["regions"][:2])
    assert kinds == ["CYLINDER", "PLANE"]
