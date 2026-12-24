"""FN-21 quote documents through the API: TC-79 (PDF text), TC-80 (on demand, Track 7: no
approval step), TC-81 (XLSX cells)."""

import io
import json
from decimal import Decimal as D

import pytest
from openpyxl import load_workbook
from pypdf import PdfReader

from backend.api import routes_quote
from core.quote_engine.report import korean_amount
from tests.test_api_quote import estimator  # noqa: F401 - fixture
from tests.test_api_quotes import active, upload  # noqa: F401 - fixture

BODY = {"qty": 3, "material_code": "SS400", "thickness_mm": "2"}
WHY = "고객 협의 단가 적용"


def new_quote(client, world, estimator, **body):  # noqa: F811
    rid = upload(client, world)
    r = client.post("/api/quotes", json={"revision_id": rid, **body}, headers=estimator)
    assert r.status_code == 200, r.text
    return r.json()["data"]


REAL = {
    "company": "(주)에이엑스정밀",
    "business_no": "123-45-67890",
    "ceo": "김대표",
    "address": "경기도 안산시 단원구 공단로 1",
    "phone": "031-123-4567",
    "email": "quote@ax.example",
    "validity_days": 30,
    "delivery": "발주 후 14일",
    "payment": "익월 말 현금",
    "note": "운송비 별도",
}


@pytest.fixture
def supplier(tmp_path, monkeypatch):
    f = tmp_path / "supplier.json"
    f.write_text(json.dumps(REAL, ensure_ascii=False), encoding="utf-8")
    monkeypatch.setattr(routes_quote, "SUPPLIER_FILE", f)
    return f


def pdf_text(data):
    return "".join(p.extract_text() for p in PdfReader(io.BytesIO(data)).pages)


def test_tc80_documents_on_demand(client, world, estimator, active, make_user, headers):  # noqa: F811
    q = new_quote(client, world, estimator, **BODY)
    url = f"/api/quotes/{q['quote_id']}/report"
    r = client.get(url, headers=estimator)  # no approval needed (Track 7)
    assert r.status_code == 200 and r.headers["content-type"] == "application/pdf"
    assert r.headers["content-disposition"].endswith(f'"{q["quote_no"]}.pdf"')
    assert r.headers["cache-control"] == "no-store"
    body = pdf_text(r.content)
    assert "샘플 공급자" in body and "산출근거" not in body  # sample supplier is marked
    assert "내부용·대외비" in pdf_text(client.get(f"{url}?basis=true", headers=estimator).content)
    # roles and membership
    for role in ("designer", "viewer"):
        assert client.get(url, headers=world.h[role]).status_code == 403
    uid = make_user("maker", "MANUFACTURING")  # reads quotes, does not export them
    client.post(
        f"/api/projects/{world.pid}/members", json={"user_id": uid}, headers=world.h["admin"]
    )
    assert client.get(url, headers=headers("maker")).status_code == 403
    make_user("outsider", "ESTIMATOR")
    assert client.get(url, headers=headers("outsider")).status_code == 404
    assert client.get(f"{url}?format=docx", headers=estimator).status_code == 422
    assert client.get(f"{url}?official=true", headers=estimator).status_code == 200  # ignored


def test_tc79_81_documents(client, world, estimator, active, supplier):  # noqa: F811
    q = new_quote(client, world, estimator, **BODY)
    line = q["lines"][0]["quote_line_id"]
    adj = {"field": "amount", "value": "9000", "reason": WHY}
    q = client.patch(f"/api/quote-lines/{line}", json=adj, headers=estimator).json()["data"]
    eff = q["effective"]
    url = f"/api/quotes/{q['quote_id']}/report"

    r = client.get(url, headers=world.h["reviewer"])
    assert r.status_code == 200, r.text
    body = pdf_text(r.content)
    total = D(eff["total_amount"])
    assert "샘플" not in body and REAL["company"] in body and REAL["business_no"] in body
    assert f"{D(eff['supply_amount']):,.0f}" in body and f"{total:,.0f}" in body
    assert f"일금 {korean_amount(int(total))}원정" in body
    assert "산출근거" not in body and WHY not in body  # internal basis only on request

    x = client.get(f"{url}?format=xlsx", headers=estimator)
    assert x.headers["content-disposition"].endswith(f'"{q["quote_no"]}.xlsx"')
    wb = load_workbook(io.BytesIO(x.content))
    assert wb.sheetnames == ["견적서"]
    item = next(r for r in wb["견적서"].iter_rows(values_only=True) if r[0] == 1)
    assert item[3] == BODY["qty"] and D(str(item[6])) == D(eff["supply_amount"])
    assert D(str(item[7])) == D(eff["vat_amount"])

    # always the quote's current values: a later adjustment shows in the next document
    adj["value"] = "19000"
    q = client.patch(f"/api/quote-lines/{line}", json=adj, headers=estimator).json()["data"]
    again = pdf_text(client.get(url, headers=estimator).content)
    assert f"{D(q['effective']['total_amount']):,.0f}" in again


def test_errors_block_real_documents(client, world, estimator, active, supplier, monkeypatch):  # noqa: F811
    q = new_quote(client, world, estimator, **BODY)
    url = f"/api/quotes/{q['quote_id']}/report"
    err = {"severity": "ERROR", "code": "QUOTE_PRICE_MISSING", "message": "x", "line_no": 1}
    monkeypatch.setattr(routes_quote, "_validation", lambda db, h: [err])
    r = client.get(url, headers=estimator)
    assert r.status_code == 409 and r.json()["error"]["code"] == "QUOTE_HAS_ERRORS"
    supplier.write_text(json.dumps({**REAL, "_sample": True}, ensure_ascii=False), encoding="utf-8")
    assert client.get(url, headers=estimator).status_code == 200  # a watermarked draft still prints


def test_sample_master_gives_marked_quotes(client, world, estimator, supplier):  # noqa: F811
    """I1: a new PC can try a quote at once, and nothing from sample prices looks official."""
    url, admin = "/api/master-data/sample", world.h["admin"]
    assert client.post(url, headers=estimator).status_code == 403
    r = client.post(url, headers=admin)
    assert r.status_code == 200, r.text
    v = r.json()["data"]
    assert v["version_code"] == "SAMPLE" and v["status"] == "ACTIVE"
    copy = {"version_code": "REAL", "effective_from": "2026-01-01", "copy_from": v["version_id"]}
    r = client.post("/api/master-versions", json=copy, headers=admin)
    assert r.status_code == 409 and r.json()["error"]["code"] == "MASTER_SAMPLE_COPY"
    fake = {"version_code": "SAMPLE-9", "effective_from": "2026-01-01"}
    r = client.post("/api/master-versions", json=fake, headers=admin)  # the mark goes by the code
    assert r.status_code == 409 and r.json()["error"]["code"] == "MASTER_SAMPLE_CODE"
    r = client.post(url, headers=admin)  # while only samples exist: a newer sample, which wins
    assert r.status_code == 200 and r.json()["data"]["version_code"] == "SAMPLE-2", r.text
    cur = client.get("/api/master-versions/current", headers=estimator).json()["data"]
    assert cur["version_code"] == "SAMPLE-2"
    q = new_quote(client, world, estimator, **BODY)
    assert not q["has_errors"] and D(q["total_amount"]) > 0
    # a 2D drawing is not told about each 3D-only machining rule it has no metric for
    assert not [x for x in q["logs"] if "mill_removed_volume_mm3" in x["message"]]
    logs = client.post(f"/api/quotes/{q['quote_id']}/validate", headers=estimator).json()["data"]
    assert "QUOTE_MASTER_SAMPLE" in {x["code"] for x in logs["logs"]}
    pdf = client.get(f"/api/quotes/{q['quote_id']}/report", headers=estimator)
    assert "샘플 단가" in pdf_text(pdf.content)  # though the supplier is real
    real = {"version_code": "REAL", "effective_from": "2026-01-01"}
    assert client.post("/api/master-versions", json=real, headers=admin).status_code == 200
    r = client.post(url, headers=admin)  # never next to real master data
    assert r.status_code == 409 and r.json()["error"]["code"] == "MASTER_EXISTS"


def test_confirmed_quote_document_is_locked(client, world, estimator, active, supplier):  # noqa: F811
    """S3: after 확정 the amounts behind a quote number cannot change."""
    q = new_quote(client, world, estimator, **BODY)
    url, line = f"/api/quotes/{q['quote_id']}", q["lines"][0]["quote_line_id"]
    assert "초안" in pdf_text(client.get(f"{url}/report", headers=estimator).content)
    assert client.post(f"{url}/confirm", headers=world.h["reviewer"]).status_code == 403
    r = client.post(f"{url}/confirm", headers=estimator)
    assert r.status_code == 200 and r.json()["data"]["status"] == "CONFIRMED", r.text
    assert "초안" not in pdf_text(client.get(f"{url}/report", headers=estimator).content)
    adj = {"field": "amount", "value": "9000", "reason": WHY}
    for r in (
        client.patch(f"/api/quote-lines/{line}", json=adj, headers=estimator),
        client.post(f"{url}/confirm", headers=estimator),
    ):
        assert r.status_code == 409 and r.json()["error"]["code"] == "QUOTE_CONFIRMED"


def test_confirm_refuses_errors(client, world, estimator, active, monkeypatch):  # noqa: F811
    q = new_quote(client, world, estimator, **BODY)
    err = {"severity": "ERROR", "code": "QUOTE_PRICE_MISSING", "message": "x", "line_no": 1}
    monkeypatch.setattr(routes_quote, "_validation", lambda db, h: [err])
    r = client.post(f"/api/quotes/{q['quote_id']}/confirm", headers=estimator)
    assert r.status_code == 409 and r.json()["error"]["code"] == "QUOTE_HAS_ERRORS"


def test_recalculated_quotes_form_one_chain(client, world, estimator, active):  # noqa: F811
    """S4: 재산출 links to the quote it replaces; a chain has one latest and one confirmed."""
    a = new_quote(client, world, estimator, **BODY)
    rev_b = upload(client, world)

    def again(parent, **kw):
        body = {"revision_id": rev_b, "parent_quote_id": parent, **BODY, **kw}
        return client.post("/api/quotes", json=body, headers=estimator)

    b = again(a["quote_id"]).json()["data"]
    assert (b["revision_id"], b["parent_quote_id"], b["revision_no"]) == (rev_b, a["quote_id"], 1)
    c = again(a["quote_id"]).json()["data"]  # from the old one again: still no branch
    assert (c["parent_quote_id"], c["revision_no"]) == (b["quote_id"], 2)
    got = client.get(f"/api/quotes/{a['quote_id']}", headers=estimator).json()["data"]
    assert got["latest_quote_id"] == c["quote_id"] == c["latest_quote_id"]
    rows = client.get(f"/api/documents/{world.doc}/quotes", headers=estimator).json()["data"]
    assert [x["is_latest"] for x in rows["items"]] == [True, False, False]

    for q in (a, c):
        r = client.post(f"/api/quotes/{q['quote_id']}/confirm", headers=estimator)
        assert r.status_code == 200, r.text
    got = client.get(f"/api/quotes/{a['quote_id']}", headers=estimator).json()["data"]
    assert got["status"] == "SUPERSEDED"
    # an older draft never takes the place of a newer confirmed quote
    r = client.post(f"/api/quotes/{b['quote_id']}/confirm", headers=estimator)
    assert r.status_code == 409 and r.json()["error"]["code"] == "QUOTE_NEWER_CONFIRMED"

    assert again(999999).status_code == 404
    other = client.post(
        f"/api/projects/{world.pid}/documents",
        json={"doc_no": "D2", "doc_type": "DRAWING", "title": "T2"},
        headers=world.h["designer"],
    ).json()["data"]["document_id"]
    r = client.post(
        "/api/quotes",
        json={"document_id": other, "qty": 1, "parent_quote_id": a["quote_id"]},
        headers=estimator,
    )
    assert r.status_code == 422 and r.json()["error"]["code"] == "QUOTE_PARENT_INVALID"
