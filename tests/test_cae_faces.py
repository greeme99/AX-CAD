"""12/23: faces picked in the 3D view as restraints and loads of a structural analysis."""

from __future__ import annotations

import math

import pytest

from core.cae.faces import attach_faces, picked_sigs
from core.cae.mesh import CaeError
from tests.test_api_pad import post

CYL = {"kind": "CYLINDER", "mid": [0, 0, 5], "area": 314.159, "dir": [0, 0, 1], "radius": 5}


@pytest.mark.parametrize(
    "ref",
    [
        {"face_sigs": []},
        {"face_sigs": [CYL] * 21},
        {"face_sigs": [{**CYL, "kind": "BLOB"}]},
        {"face_sigs": [{**CYL, "mid": [0, 0]}]},
        {"face_sigs": [{**CYL, "mid": [0, 0, math.inf]}]},
        {"face_sigs": [{**CYL, "area": None}]},
        {"face_sigs": [{**CYL, "radius": -1}]},
        {"face_sigs": [{**CYL, "dir": [0, "z", 1]}]},
        {"face_sigs": "x"},
    ],
)
def test_picked_faces_are_checked(ref) -> None:  # type: ignore[no-untyped-def]
    with pytest.raises(CaeError) as e:
        picked_sigs(ref)
    assert e.value.code == "CAE_INVALID_PARAM"


def test_other_selectors_pass_through() -> None:
    items = [{"axis": "x", "value": 0}, {"type": "FORCE", "face_ref": {"axis": "x", "value": 9}}]
    assert attach_faces(None, items, 5) == items
    assert picked_sigs({"axis": "x", "value": 0}) is None
    with pytest.raises(CaeError):  # a box study has no faces to pick
        attach_faces(None, [{"face_sigs": [CYL]}], 5)


def test_bore_nodes_of_a_plate() -> None:
    """A 60 x 40 x 10 plate with a bore r5: the picked bore takes the nodes round it, nothing else."""
    from OCP.BRepAlgoAPI import BRepAlgoAPI_Cut
    from OCP.BRepPrimAPI import BRepPrimAPI_MakeBox, BRepPrimAPI_MakeCylinder
    from OCP.gp import gp_Ax2, gp_Dir, gp_Pnt

    from core.cae.mesh import generate_tet4_mesh

    box = BRepPrimAPI_MakeBox(gp_Pnt(-30, -20, 0), 60, 40, 10).Shape()
    cyl = BRepPrimAPI_MakeCylinder(gp_Ax2(gp_Pnt(0, 0, -1), gp_Dir(0, 0, 1)), 5, 12).Shape()
    plate = BRepAlgoAPI_Cut(box, cyl).Shape()
    mesh = generate_tet4_mesh(plate, 2.0)
    (ref,) = attach_faces(plate, [{"face_sigs": [CYL]}], 2.0)
    ids = mesh.select_face_nodes(ref)
    assert ids.size > 20
    r = (mesh.nodes[ids, 0] ** 2 + mesh.nodes[ids, 1] ** 2) ** 0.5
    # the voxel mesh is staircase, so a node of an edge tet can sit just inside the hole: all are
    # within 0.6 x mesh size of the bore surface, and none reach the plate's outer sides
    assert abs(r - 5).max() <= 1.2 + 1e-6
    assert abs(mesh.nodes[ids, 0]).max() < 25 and abs(mesh.nodes[ids, 1]).max() < 15
    with pytest.raises(CaeError):  # a face the body does not have
        attach_faces(plate, [{"face_sigs": [{**CYL, "radius": 7}]}], 2.0)


def test_gear_fixed_at_its_bore_and_pushed_on_its_top(client, world) -> None:
    """The API stores the picked faces and solves with them (the bore is not a box side)."""
    h = world.h["designer"]
    gear = {"kind": "SPUR_GEAR", "module": 2, "teeth": 20, "height": 10, "bore": 5}
    fid = post(client, world, world.doc, "PRIMITIVE", gear).json()["data"]["feature_id"]
    faces = client.get(f"/api/features/{fid}/mesh", headers=h).json()["data"]["faces"]
    sigs = [f["sig"] for f in faces if f.get("sig")]
    bore = next(s for s in sigs if s["kind"] == "CYLINDER" and abs(s["radius"] - 5) < 1e-6)
    top = max((s for s in sigs if s["kind"] == "PLANE"), key=lambda s: s["mid"][2])
    study = {
        "feature_id": fid,
        "material_code": "SS400",
        "youngs_modulus_mpa": 206_000.0,
        "poissons_ratio": 0.3,
        "yield_strength_mpa": 245.0,
        "mesh_size_mm": 2.0,
        "restraints": [{"face_sigs": [bore]}],
        "loads": [{"type": "FORCE", "face_ref": {"face_sigs": [top]}, "vector_n": [0, 0, -500]}],
    }
    url = f"/api/documents/{world.doc}/cae/studies"
    sid = client.post(url, headers=h, json=study).json()["data"]["study_id"]
    r = client.post(f"/api/cae/studies/{sid}/solve", headers=h, json={})
    assert r.status_code == 200, r.text
    d = r.json()["data"]
    assert d["status"] == "SOLVED" and d["max_disp_mm"] > 0 and d["min_safety_factor"] > 1
    assert d["restraints"] == [{"face_sigs": [bore]}]  # stored as picked, no kernel objects
