"""12/22 점검 S6: supplier.json on a settings screen (GET/PUT /api/supplier)."""

import json

from sqlalchemy import select
from sqlalchemy.orm import Session

from backend.api import routes_quote, routes_supplier
from backend.db.models import AuditLog
from backend.db.session import engine
from tests.test_api_quote_report import REAL


def test_supplier_read_and_write(client, world, make_user, headers, tmp_path, monkeypatch):
    f = tmp_path / "supplier.json"
    monkeypatch.setattr(routes_quote, "SUPPLIER_FILE", f)
    admin = world.h["admin"]
    # not set up yet: shown as such, and this install may write it
    r = client.get("/api/supplier", headers=admin)
    assert r.status_code == 200
    assert r.json()["data"]["configured"] is False and r.json()["data"]["writable"] is True
    # roles: ADMIN and ESTIMATOR read, only ADMIN writes
    make_user("est", "ESTIMATOR")
    assert client.get("/api/supplier", headers=headers("est")).status_code == 200
    assert client.get("/api/supplier", headers=world.h["designer"]).status_code == 403
    assert client.put("/api/supplier", json=REAL, headers=headers("est")).status_code == 403
    # write: the file is replaced, the quote reader takes it, the change is audited
    r = client.put("/api/supplier", json=REAL, headers=admin)
    assert r.status_code == 200, r.text
    assert r.json()["data"]["real"] is True
    assert json.loads(f.read_text(encoding="utf-8"))["company"] == REAL["company"]
    assert routes_quote._supplier()[1] is True
    with Session(engine()) as db:
        log = db.scalars(select(AuditLog).where(AuditLog.object_type == "supplier")).one()
        assert log.action == "UPDATE" and log.old_value is None
        assert log.new_value["business_no"] == REAL["business_no"]
    r = client.get("/api/supplier", headers=admin).json()["data"]
    assert r["configured"] and r["supplier"]["ceo"] == REAL["ceo"]


def test_supplier_rejects_bad_values(client, world, tmp_path, monkeypatch):
    f = tmp_path / "supplier.json"
    monkeypatch.setattr(routes_quote, "SUPPLIER_FILE", f)
    admin = world.h["admin"]
    for bad in (
        {"company": "=HYPERLINK(1)"},  # a spreadsheet formula
        {"company": "   "},  # empty after trimming
        {"address": "줄\n바꿈"},
        {"business_no": "1234567890"},
        {"business_no": "000-00-00000"},
        {"validity_days": 0},
        {"extra": "x"},
    ):
        r = client.put("/api/supplier", json={**REAL, **bad}, headers=admin)
        assert r.status_code == 422, (bad, r.text)
    assert not f.exists()  # nothing was written


def test_supplier_read_only_where_file_managed(client, world, monkeypatch):
    # the sample bundled in the program folder is never written from the screen
    monkeypatch.setattr(routes_quote, "SUPPLIER_FILE", routes_supplier.BUNDLED)
    admin = world.h["admin"]
    assert client.get("/api/supplier", headers=admin).json()["data"]["writable"] is False
    r = client.put("/api/supplier", json=REAL, headers=admin)
    assert r.status_code == 409 and r.json()["error"]["code"] == "SUPPLIER_READ_ONLY"
