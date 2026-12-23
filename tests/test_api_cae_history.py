"""12/23: past structural analyses of a document can be listed and opened again."""

from __future__ import annotations

STUDY = {
    "material_code": "SS400",
    "youngs_modulus_mpa": 210_000.0,
    "poissons_ratio": 0.3,
    "yield_strength_mpa": 250.0,
    "mesh_size_mm": 5.0,
    "restraints": [{"axis": "x", "value": 0.0}],
    "loads": [
        {"type": "FORCE", "face_ref": {"axis": "x", "value": 200.0}, "vector_n": [0.0, 0.0, -100.0]}
    ],
}


def test_lists_studies_newest_first_for_members_only(client, world, make_user, headers) -> None:
    h = world.h["designer"]
    url = f"/api/documents/{world.doc}/cae/studies"
    ids = [client.post(url, headers=h, json=STUDY).json()["data"]["study_id"] for _ in range(3)]

    res = client.get(url, headers=world.h["viewer"])
    assert res.status_code == 200
    studies = res.json()["data"]["studies"]
    assert [s["study_id"] for s in studies] == ids[::-1]
    assert studies[0]["status"] == "PENDING"
    assert studies[0]["material_code"] == "SS400"
    assert studies[0]["created_at"]

    assert len(client.get(f"{url}?limit=2", headers=h).json()["data"]["studies"]) == 2
    assert client.get(f"{url}?feature_id=999999", headers=h).json()["data"]["studies"] == []
    assert client.get(f"{url}?limit=0", headers=h).status_code == 422
    assert client.get(f"{url}?limit=51", headers=h).status_code == 422

    assert client.get(url).status_code == 401
    make_user("outsider", "DESIGNER")
    assert client.get(url, headers=headers("outsider")).status_code in (403, 404)
