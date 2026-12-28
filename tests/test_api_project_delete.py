"""12/28: deleting a project from the projects screen. The project is marked DELETED, leaves every
list and screen, keeps its documents and audit trail, and an ADMIN can restore it."""

from backend.api.routes_admin import QUICK_CODE


def _codes(client, h, status=None):
    q = f"?status={status}" if status else ""
    r = client.get(f"/api/projects{q}", headers=h)
    assert r.status_code == 200, r.text
    return [p["project_code"] for p in r.json()["data"]["items"]]


def test_delete_hides_the_project_and_restore_brings_it_back(client, world):
    adm, des = world.h["admin"], world.h["designer"]
    assert "P1" in _codes(client, des)

    r = client.delete(f"/api/projects/{world.pid}", headers=adm)
    assert r.status_code == 200 and r.json()["data"]["status"] == "DELETED"

    # gone from the lists, the project screen and its documents, for members and ADMIN alike
    assert "P1" not in _codes(client, des) and "P1" not in _codes(client, adm)
    for h in (adm, des):
        assert client.get(f"/api/projects/{world.pid}", headers=h).status_code == 404
        assert client.get(f"/api/documents/{world.doc}", headers=h).status_code == 404
    assert client.delete(f"/api/projects/{world.pid}", headers=adm).status_code == 404

    # ADMIN finds it under 삭제됨 and restores it with its document
    assert _codes(client, adm, "DELETED") == ["P1"]
    assert client.get("/api/projects?status=DELETED", headers=des).status_code == 403
    r = client.post(f"/api/projects/{world.pid}/restore", headers=adm)
    assert r.status_code == 200 and r.json()["data"]["status"] == "ACTIVE"
    assert r.json()["data"]["document_count"] == 1
    assert client.get(f"/api/documents/{world.doc}", headers=des).status_code == 200
    assert client.post(f"/api/projects/{world.pid}/restore", headers=adm).status_code == 404

    # the audit trail shows both changes
    q = f"/api/audit-logs?object_type=projects&object_id={world.pid}"
    log = client.get(q, headers=adm).json()["data"]["items"]
    statuses = [(e.get("new_value") or {}).get("status") for e in log]
    assert "DELETED" in statuses


def test_only_admin_deletes_and_the_shared_quick_project_stays(client, world):
    for who in ("designer", "reviewer", "viewer"):
        r = client.delete(f"/api/projects/{world.pid}", headers=world.h[who])
        assert r.status_code == 403, who
        r = client.post(f"/api/projects/{world.pid}/restore", headers=world.h[who])
        assert r.status_code == 403, who
    assert "P1" in _codes(client, world.h["admin"])

    quick = client.post("/api/quick-cad", headers=world.h["designer"]).json()["data"]
    assert quick["project_code"] == QUICK_CODE
    r = client.delete(f"/api/projects/{quick['project_id']}", headers=world.h["admin"])
    assert r.status_code == 409 and r.json()["error"]["code"] == "PROJECT_SHARED"
