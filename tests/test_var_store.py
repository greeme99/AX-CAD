"""12/24: data files kept in Postgres survive a wiped disk (Render free plan restarts)."""

import shutil

import pytest
from sqlalchemy import text

from backend.api import main, var_store
from backend.db.session import engine


@pytest.fixture
def store(client, monkeypatch):
    monkeypatch.setenv("AXCAD_VAR_IN_DB", "1")
    monkeypatch.setattr(main, "_var_engine", None)
    with engine().begin() as conn:
        conn.execute(text("TRUNCATE var_files"))
    var_store.reset()
    yield main.VAR_DIR
    var_store.reset()


def rows():
    with engine().connect() as conn:
        return dict(conn.execute(text("SELECT path, data FROM var_files")).all())


def test_sync_and_restore_files(store):
    root = store
    (root / "revisions").mkdir(parents=True)
    (root / "brep").mkdir()
    (root / "revisions" / "r1.json").write_text('{"a": 1}')
    (root / "revisions" / ".half.tmp").write_text("x")  # temp files stay out
    (root / "brep" / "k.brep").write_text("cache")  # rebuildable caches stay out
    var_store.sync(root, engine())
    assert {k: bytes(v) for k, v in rows().items()} == {"revisions/r1.json": b'{"a": 1}'}

    shutil.rmtree(root)  # the host's disk is wiped on restart
    var_store.reset()
    assert var_store.restore(root, engine()) == 1
    assert (root / "revisions" / "r1.json").read_text() == '{"a": 1}'

    (root / "revisions" / "r1.json").unlink()  # a deleted file leaves the table too
    var_store.sync(root, engine())
    assert rows() == {}


def test_upload_survives_a_wiped_disk(store, client, world, dxf):
    d = world.h["designer"]
    r = client.post(f"/api/documents/{world.doc}/dxf", files={"file": ("a.dxf", dxf(2))}, headers=d)
    rid = r.json()["data"]["revision_id"]
    assert f"revisions/{rid}.json" in rows() and f"uploads/{rid}.dxf" in rows()

    shutil.rmtree(store)  # restart: disk gone, the table keeps the files
    var_store.reset()
    r = client.get(f"/api/revisions/{rid}/render", headers=d)
    assert r.status_code == 200 and len(r.json()["data"]["entities"]) == 2


def test_off_by_default(client, world, dxf, monkeypatch):
    monkeypatch.delenv("AXCAD_VAR_IN_DB", raising=False)
    with engine().begin() as conn:
        conn.execute(text("TRUNCATE var_files"))
    d = world.h["designer"]
    client.post(f"/api/documents/{world.doc}/dxf", files={"file": ("a.dxf", dxf(1))}, headers=d)
    assert rows() == {}
