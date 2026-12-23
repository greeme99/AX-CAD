"""12/23 Playbook-03 follow-up: faces picked in the 3D view as CAE restraints and loads.

The study stores the picked faces' signatures ({"face_sigs": [sig, ...]}, as the 3D view sends them,
core/geometry/refs.face_sig). At solve time `attach_faces` finds those faces on the analysed body and
puts the faces themselves on the selector, so `TetMesh.select_face_nodes` can take the mesh nodes on
them. The quick mesh is a voxel-like grid (core/cae/mesh.generate_tet4_mesh): its boundary steps
around a face, so a node counts as on the face within `REACH_SHARE` of the mesh size."""

from __future__ import annotations

import math
from typing import Any

import numpy as np

from core.cae.mesh import CaeError

MAX_PICKED_FACES = 20
REACH_SHARE = 0.6  # of the mesh size: the grid's boundary nodes lie within about half a step
FACE_KINDS = {"PLANE", "CYLINDER", "CONE", "SPHERE", "TORUS", "SURFACE"}


def _check_sig(sig: Any) -> dict[str, Any]:
    if not isinstance(sig, dict) or sig.get("kind") not in FACE_KINDS:
        raise CaeError("CAE_INVALID_PARAM", "선택한 면 정보가 올바르지 않습니다")
    mid = sig.get("mid")
    if not (
        isinstance(mid, list)
        and len(mid) == 3
        and all(isinstance(v, (int, float)) and math.isfinite(v) and abs(v) <= 1e7 for v in mid)
    ):
        raise CaeError("CAE_INVALID_PARAM", "선택한 면의 위치가 올바르지 않습니다")
    out: dict[str, Any] = {"kind": sig["kind"], "mid": [float(v) for v in mid]}
    if sig.get("area") is None:
        raise CaeError("CAE_INVALID_PARAM", "선택한 면의 넓이가 없습니다")
    for key in ("area", "radius"):
        v = sig.get(key)
        if v is not None:
            if not (isinstance(v, (int, float)) and math.isfinite(v) and 0 <= v <= 1e14):
                raise CaeError("CAE_INVALID_PARAM", f"선택한 면의 {key} 값이 올바르지 않습니다")
            out[key] = float(v)
    d = sig.get("dir")
    if d is not None:
        if not (
            isinstance(d, list)
            and len(d) == 3
            and all(isinstance(v, (int, float)) and math.isfinite(v) for v in d)
        ):
            raise CaeError("CAE_INVALID_PARAM", "선택한 면의 방향이 올바르지 않습니다")
        out["dir"] = [float(v) for v in d]
    return out


def picked_sigs(face_ref: dict[str, Any]) -> list[dict[str, Any]] | None:
    """The checked face signatures of a picked-face selector, or None for any other selector."""
    sigs = face_ref.get("face_sigs")
    if sigs is None:
        return None
    if not isinstance(sigs, list) or not 1 <= len(sigs) <= MAX_PICKED_FACES:
        raise CaeError("CAE_INVALID_PARAM", f"면은 1~{MAX_PICKED_FACES}개 고를 수 있습니다")
    return [_check_sig(s) for s in sigs]


def attach_faces(
    shape: Any, items: list[dict[str, Any]], mesh_size_mm: float
) -> list[dict[str, Any]]:
    """Restraints or loads with each picked-face selector given its faces on `shape` (a copy: the
    stored study keeps only the signatures)."""
    from core.geometry.errors import GeomError
    from core.geometry.refs import resolve

    out: list[dict[str, Any]] = []
    for item in items:
        ref = item.get("face_ref", item) if isinstance(item, dict) else item
        sigs = picked_sigs(ref) if isinstance(ref, dict) else None
        if sigs is None:
            out.append(item)
            continue
        if shape is None:
            raise CaeError("CAE_INVALID_PARAM", "면 선택은 3D 형상 해석에서만 쓸 수 있습니다")
        try:
            faces = resolve(shape, sigs, "FACE")
        except GeomError:
            raise CaeError(
                "CAE_INVALID_PARAM", "선택한 면을 형상에서 찾지 못했습니다. 면을 다시 고르세요"
            ) from None
        new_ref = {"_faces": faces, "reach": REACH_SHARE * float(mesh_size_mm)}
        out.append({**item, "face_ref": new_ref} if "face_ref" in item else new_ref)
    return out


def nodes_on_faces(faces: list[Any], pts: np.ndarray, reach: float) -> np.ndarray:
    """Indices of the points within `reach` of any of the faces (bounding-box prefilter, then the
    exact distance to the face)."""
    from OCP.Bnd import Bnd_Box
    from OCP.BRepBndLib import BRepBndLib
    from OCP.BRepBuilderAPI import BRepBuilderAPI_MakeVertex
    from OCP.BRepExtrema import BRepExtrema_DistShapeShape
    from OCP.gp import gp_Pnt

    hit = np.zeros(len(pts), dtype=bool)
    for face in faces:
        box = Bnd_Box()
        BRepBndLib.Add_s(face, box)
        box.Enlarge(reach)
        lo, hi = box.CornerMin(), box.CornerMax()
        inside = np.all(
            (pts >= (lo.X(), lo.Y(), lo.Z())) & (pts <= (hi.X(), hi.Y(), hi.Z())), axis=1
        )
        dist = BRepExtrema_DistShapeShape()
        dist.LoadS1(face)
        for i in np.nonzero(inside & ~hit)[0]:
            x, y, z = (float(v) for v in pts[i])
            dist.LoadS2(BRepBuilderAPI_MakeVertex(gp_Pnt(x, y, z)).Vertex())
            dist.Perform()
            if dist.IsDone() and dist.Value() <= reach:
                hit[i] = True
    return np.nonzero(hit)[0].astype(np.int32)
