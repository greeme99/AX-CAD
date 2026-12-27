"""Track 8 P3-1: projected views (hidden line removal), sheet layout and drawings from 3D."""

import io
import itertools
import json

import ezdxf
import pytest
from OCP.BRepPrimAPI import BRepPrimAPI_MakeBox

from core.dxf.drawing import drawing_dxf, layout
from core.dxf.reader import _drawing_config
from core.geometry import dressup as d
from core.geometry.drawing import project
from core.geometry.errors import GeomError
from tests.test_api_pad import post

ALL = ["FRONT", "TOP", "RIGHT", "ISO"]


def read_config(data: bytes):
    return _drawing_config(ezdxf.read(io.StringIO(data.decode())))


def plate():
    """40 x 30 x 10 plate with a 10 mm hole through its middle."""
    return d.holes(BRepPrimAPI_MakeBox(40, 30, 10).Shape(), [(20, 15)], 10, None)[0]


def lines(es):
    return sorted((tuple(e["start"]), tuple(e["end"])) for e in es if e["type"] == "LINE")


def test_three_views_of_a_plate():
    front = project(plate(), "FRONT")
    assert lines(front["visible"]) == lines(
        [
            {"type": "LINE", "start": [0.0, 0.0], "end": [0.0, 10.0]},
            {"type": "LINE", "start": [0.0, 0.0], "end": [40.0, 0.0]},
            {"type": "LINE", "start": [40.0, 0.0], "end": [40.0, 10.0]},
            {"type": "LINE", "start": [0.0, 10.0], "end": [40.0, 10.0]},
        ]
    )
    # the hole: two hidden walls only (edges behind visible lines are not drawn twice)
    assert sorted(lines(front["hidden"])) == [
        ((15.0, 10.0), (15.0, 0.0)),
        ((25.0, 10.0), (25.0, 0.0)),
    ]
    assert lines(front["center"]) == [((20.0, 13.0), (20.0, -3.0))]
    top = project(plate(), "TOP")
    assert {"type": "CIRCLE", "center": [20.0, 15.0], "radius": 5.0} in top["visible"]
    assert len(top["center"]) == 2  # a cross over the hole
    right = project(plate(), "RIGHT")
    assert max(max(e["start"][0], e["end"][0]) for e in right["visible"]) == pytest.approx(30)
    iso = project(plate(), "ISO")
    assert iso["hidden"] == [] and iso["center"] == [] and len(iso["visible"]) >= 9


@pytest.mark.parametrize("projection", ["THIRD", "FIRST"])
def test_layout_places_views_by_projection(projection):
    views = [project(plate(), v) for v in ALL]
    offsets, scale = layout(views, {"sheet": "A3", "projection": projection})
    assert scale == 2  # a 40 mm part on A3 fits at 2:1
    (fx, fy), (tx, ty), (rx, ry) = offsets["FRONT"], offsets["TOP"], offsets["RIGHT"]
    assert tx == pytest.approx(fx)  # the top view lines up over/under the front view
    assert ry == pytest.approx(fy)  # the side view lines up beside it
    if projection == "THIRD":
        assert ty > fy and rx > fx
    else:
        assert ty < fy and rx < fx


def test_regenerate_keeps_user_entities_and_settings():
    views = [project(plate(), v) for v in ALL]
    cfg = {"views": ALL, "projection": "THIRD", "sheet": "A3", "portrait": False, "scale": None}
    first = drawing_dxf(views, cfg, None)
    doc = ezdxf.read(io.StringIO(first.decode()))
    auditor = doc.audit()
    assert not auditor.has_errors
    layers = {e.dxf.layer for e in doc.modelspace()}
    assert layers == {"AXGEN_OUTLINE", "AXGEN_HIDDEN", "AXGEN_CENTER", "AXGEN_DIM", "AXGEN_FRAME"}
    dim_blocks = sorted(b.name for b in doc.blocks if b.name.startswith("*D"))
    assert read_config(first)["used_scale"] == 2
    # the user adds a note; the part changes; regenerate redraws only the generated layers
    doc.modelspace().add_text("NOTE", dxfattribs={"layer": "TEXT"})
    buf = io.StringIO()
    doc.write(buf)
    longer = d.holes(BRepPrimAPI_MakeBox(60, 30, 10).Shape(), [(20, 15)], 10, None)[0]
    again = drawing_dxf([project(longer, v) for v in ALL], cfg, buf.getvalue().encode())
    doc2 = ezdxf.read(io.StringIO(again.decode()))
    assert [e.dxf.text for e in doc2.modelspace().query("TEXT[layer=='TEXT']")] == ["NOTE"]
    frame = "*[layer=='AXGEN_FRAME']"
    assert len(doc2.modelspace().query(frame)) == len(doc.modelspace().query(frame))  # redrawn once
    xs = [
        p
        for e in doc2.modelspace().query("LINE[layer=='AXGEN_OUTLINE']")
        for p in (e.dxf.start.x, e.dxf.end.x)
    ]
    assert max(xs) - min(xs) > 60  # the longer part (front view + side views)
    assert read_config(again)["views"] == ALL
    # the old dimensions' pictures are gone, not piled up
    assert len([b for b in doc2.blocks if b.name.startswith("*D")]) == len(dim_blocks)


def test_drawing_from_3d_api(client, world):
    dz = world.h["designer"]
    box = {"kind": "BOX", "length": 40, "width": 30, "height": 10}
    bid = post(client, world, world.doc, "PRIMITIVE", box).json()["data"]["feature_id"]
    hole = {"target_feature_id": bid, "positions": [[20, 15]], "diameter": 10}
    hid = post(client, world, world.doc, "HOLE", hole).json()["data"]["feature_id"]
    url = f"/api/documents/{world.doc}/drawing"
    r = client.post(url, json={"projection": "FIRST"}, headers=dz)
    assert r.status_code == 200, r.text
    rid = r.json()["data"]["revision_id"]
    render = client.get(f"/api/revisions/{rid}/render", headers=dz).json()["data"]
    layers = {e["layer"] for e in render["entities"]}
    assert {"AXGEN_OUTLINE", "AXGEN_HIDDEN", "AXGEN_CENTER", "AXGEN_DIM", "AXGEN_TEXT"} <= layers
    assert all(x.startswith("AXGEN_") or x == "Defpoints" for x in layers)
    # the user writes on it, the hole grows, the drawing is regenerated with the same settings
    note = {"type": "TEXT", "insert": [5, 5], "value": "NOTE", "height": 3.5, "rotation": 0}
    r = client.post(
        f"/api/revisions/{rid}/edits",
        json={"created": [{"layer": "TEXT", "geom": note}]},
        headers=dz,
    )
    assert r.status_code == 200, r.text
    assert (
        client.patch(
            f"/api/features/{hid}", json={"params": hole | {"diameter": 12}}, headers=dz
        ).status_code
        == 200
    )
    r = client.post(url, json={}, headers=dz)
    assert r.status_code == 200, r.text
    assert r.json()["data"]["revision_no"] == "C"
    render = client.get(
        f"/api/revisions/{r.json()['data']['revision_id']}/render", headers=dz
    ).json()["data"]
    assert any(e["layer"] == "TEXT" for e in render["entities"])
    assert any(
        e.get("geom", {}).get("radius") == 6
        for e in render["entities"]
        if e["layer"] == "AXGEN_OUTLINE"
    )
    revs = client.get(f"/api/documents/{world.doc}/revisions", headers=dz).json()["data"]["items"]
    assert [x["note"] for x in revs[::2]] == ["3D에서 도면 다시 생성", "3D에서 도면 생성"]


def test_drawing_refusals(client, world, dxf):
    dz = world.h["designer"]
    url = f"/api/documents/{world.doc}/drawing"
    r = client.post(url, json={}, headers=dz)
    assert r.status_code == 409 and r.json()["error"]["code"] == "MODEL_EMPTY"
    post(
        client, world, world.doc, "PRIMITIVE", {"kind": "BOX", "length": 4, "width": 3, "height": 1}
    )
    assert client.post(url, json={}, headers=world.h["viewer"]).status_code == 403
    assert client.post(url, json={"views": ["FRONT", "FRONT"]}, headers=dz).status_code == 422
    # a drawing drafted by hand is never overwritten
    up = client.post(
        f"/api/documents/{world.doc}/dxf", files={"file": ("a.dxf", dxf())}, headers=dz
    )
    assert up.status_code == 200, up.text
    r = client.post(url, json={}, headers=dz)
    assert r.status_code == 409 and r.json()["error"]["code"] == "DRAWING_NOT_GENERATED"
    # 12/23 Playbook-03: asked for, a fresh sheet becomes the next revision; the plan stays
    hand = client.get(f"/api/documents/{world.doc}/revisions", headers=dz).json()["data"]["items"]
    r = client.post(url, json={"new_sheet": True, "views": ["FRONT"]}, headers=dz)
    assert r.status_code == 200, r.text
    revs = client.get(f"/api/documents/{world.doc}/revisions", headers=dz).json()["data"]["items"]
    assert len(revs) == len(hand) + 1 and revs[0]["note"] == "3D에서 도면 생성"
    assert revs[1]["revision_id"] == hand[0]["revision_id"]
    stored = read_config(
        (main_var(client) / "uploads" / f"{revs[0]['revision_id']}.dxf").read_bytes()
    )
    assert "new_sheet" not in stored and stored["views"] == ["FRONT"]
    assert client.post(url, json={}, headers=dz).status_code == 200  # now it regenerates


def test_section_and_detail():
    from core.dxf.drawing import detail
    from core.geometry.drawing import section

    sec = section(plate(), "Y", 15)  # through the hole, seen from the front
    assert sec["hidden"] == [] and len(sec["hatch"]) == 2  # material either side of the hole
    areas = sorted(
        abs(sum(a[0] * b[1] - b[0] * a[1] for a, b in itertools.pairwise(lp))) / 2
        for lp in sec["hatch"]
    )
    assert areas == pytest.approx([150, 150])  # 15 x 10 each
    with pytest.raises(GeomError) as e:
        section(plate(), "Z", 50)
    assert e.value.code == "GEOM_EMPTY_RESULT"
    det = detail(
        project(plate(), "TOP"), {"label": "B", "center": [20, 15], "radius": 8, "factor": 2}
    )
    assert {"type": "CIRCLE", "center": [0.0, 0.0], "radius": 10.0} in det[
        "visible"
    ]  # the hole, x2
    assert det["caption"] == "B (2:1)" and det["thin"][0]["radius"] == 16


def test_section_and_detail_on_the_sheet():
    from core.dxf.drawing import drawing_job
    from core.geometry.serialize import to_brep

    cfg = {
        "views": ["FRONT", "TOP", "RIGHT"],
        "projection": "THIRD",
        "sheet": "A3",
        "sections": [{"label": "A", "axis": "Y", "offset": 15}],
        "details": [{"label": "B", "view": "TOP", "center": [20, 15], "radius": 8, "factor": 2}],
    }
    doc = ezdxf.read(io.StringIO(drawing_job([to_brep(plate())], cfg, None).decode()))
    assert not doc.audit().has_errors
    msp = doc.modelspace()
    (hatch,) = msp.query("HATCH")
    assert len(hatch.paths) == 2 and hatch.dxf.pattern_name == "ANSI31"
    texts = sorted(t.dxf.text for t in msp.query("TEXT[layer=='AXGEN_TEXT']"))
    assert texts == ["A", "A", "A-A", "B", "B (2:1)"]


def test_sections_through_the_api(client, world):
    dz = world.h["designer"]
    box = {"kind": "BOX", "length": 40, "width": 30, "height": 10}
    post(client, world, world.doc, "PRIMITIVE", box)
    url = f"/api/documents/{world.doc}/drawing"
    bad = {
        "views": ["FRONT"],
        "details": [{"label": "B", "view": "TOP", "center": [0, 0], "radius": 5, "factor": 2}],
    }
    r = client.post(url, json=bad, headers=dz)
    assert r.status_code == 422 and r.json()["error"]["code"] == "GEOM_INVALID_PARAM"
    dup = {
        "sections": [
            {"label": "A", "axis": "Y", "offset": 1},
            {"label": "A", "axis": "X", "offset": 1},
        ]
    }
    assert client.post(url, json=dup, headers=dz).status_code == 422
    r = client.post(url, json={"sections": [{"label": "A", "axis": "X", "offset": 20}]}, headers=dz)
    assert r.status_code == 200, r.text
    render = client.get(
        f"/api/revisions/{r.json()['data']['revision_id']}/render", headers=dz
    ).json()["data"]
    assert any(e["type"] == "HATCH" for e in render["entities"])


def test_hole_callout_text():
    from core.dxf.drawing import hole_text

    tap = {"count": 4, "diameter": 5.0, "depth": 10, "thread": {"label": "M6", "length": 8}}
    assert hole_text(tap) == "4×M6 깊이 8"
    bolt = {
        "count": 2,
        "diameter": 9.0,
        "depth": None,
        "head": {"kind": "COUNTERBORE", "diameter": 14, "depth": 8.6},
    }
    assert hole_text(bolt) == "2×Ø9 관통\\P카운터보어 Ø14 깊이 8.6"
    assert (
        hole_text(
            {
                "count": 1,
                "diameter": 6.6,
                "depth": None,
                "head": {"kind": "COUNTERSINK", "diameter": 13.44},
            }
        )
        == "Ø6.6 관통\\P접시 Ø13.44×90°"
    )


def test_dimensions_callouts_notes_and_title_block(client, world):
    from pypdf import PdfReader

    dz = world.h["designer"]
    box = {"kind": "BOX", "length": 40, "width": 30, "height": 10}
    bid = post(client, world, world.doc, "PRIMITIVE", box).json()["data"]["feature_id"]
    spec = {"size": "M6", "kind": "TAPPED", "thread_depth": 6}
    post(
        client,
        world,
        world.doc,
        "HOLE",
        {"target_feature_id": bid, "positions": [[10, 10], [30, 20]], "depth": 8, "spec": spec},
    )
    body = {"views": ["FRONT", "TOP", "RIGHT"], "roughness": 3.2, "material": "SS400"}
    r = client.post(f"/api/documents/{world.doc}/drawing", json=body, headers=dz)
    assert r.status_code == 200, r.text
    rid = r.json()["data"]["revision_id"]
    src = (main_var(client) / "uploads" / f"{rid}.dxf").read_bytes()
    doc = ezdxf.read(io.StringIO(src.decode()))
    measured = sorted(round(d.get_measurement(), 6) for d in doc.modelspace().query("DIMENSION"))
    # width 40, height 10, depth 30, and the first hole 10 / 10 from the lower left corner
    assert measured == [10, 10, 10, 30, 40]
    (ml,) = doc.modelspace().query("MULTILEADER")
    assert ml.context.mtext.default_content == "2×M6 깊이 6"
    (note,) = doc.modelspace().query("MTEXT")
    assert "KS B ISO 2768-m" in note.text and "Ra 3.2" in note.text
    # 12/27: the sheet frame and title block are in the DXF, at the drawing's 2:1 scale
    frame = doc.modelspace().query("*[layer=='AXGEN_FRAME']")
    cells = [e.dxf.text for e in frame.query("TEXT")]
    for want in ("도면명", "SS400", "제3각법", "2:1", "A3", "mm", "A"):  # its first revision
        assert want in cells, want
    assert world_title(client, world) in cells
    right = max(p[0] for e in frame.query("LWPOLYLINE") for p in e.get_points("xy"))
    assert right == pytest.approx((420 - 10) / 2)  # A3 landscape frame, right edge at 2:1
    pdf = client.post(f"/api/revisions/{rid}/pdf", json={"paper": "A3"}, headers=dz)
    assert pdf.status_code == 200, pdf.text
    text = "".join(p.extract_text() for p in PdfReader(io.BytesIO(pdf.content)).pages)
    assert text.count("투상법") == 1  # the PDF draws its own title block, not a second one
    assert (
        "SS400" in text and "제3각법" in text and pdf.headers["x-plot-scale"] == "2:1"
    )  # 3 views of a 40 mm part and their dimensions fit A3 at 2:1 (5:1 put them past the frame)


def world_title(client, world):
    r = client.get(f"/api/documents/{world.doc}", headers=world.h["designer"])
    return r.json()["data"]["title"]


def main_var(client):
    from backend.api import main

    return main.VAR_DIR


def test_stored_settings_are_checked_like_a_request(client, world):
    """BUG-50: the settings come back from the file; a tampered drawing cannot steer generation
    or break its PDF, and a field sent as null goes back to the default."""
    from core.dxf.template import CONFIG_KEY

    dz = world.h["designer"]
    url = f"/api/documents/{world.doc}/drawing"
    post(
        client,
        world,
        world.doc,
        "PRIMITIVE",
        {"kind": "BOX", "length": 40, "width": 30, "height": 10},
    )
    r = client.post(url, json={"scale": 0.5}, headers=dz)
    assert r.status_code == 200, r.text
    rid = r.json()["data"]["revision_id"]
    render = lambda rid: client.get(f"/api/revisions/{rid}/render", headers=dz).json()["data"]
    assert render(rid)["drawing"]["used_scale"] == 0.5
    r = client.post(url, json={"scale": None}, headers=dz)  # back to fitting the sheet
    assert render(r.json()["data"]["revision_id"])["drawing"]["used_scale"] == 2
    src = (main_var(client) / "uploads" / f"{r.json()['data']['revision_id']}.dxf").read_text(
        encoding="utf-8"
    )
    doc = ezdxf.read(io.StringIO(src))
    bad = {"sheet": "A9", "views": ["FRONT"] * 5000, "used_scale": "x", "projection": [1]}
    doc.header.custom_vars.replace(CONFIG_KEY, json.dumps(bad))
    buf = io.StringIO()
    doc.write(buf)
    up = client.post(
        f"/api/documents/{world.doc}/dxf",
        files={"file": ("t.dxf", buf.getvalue().encode())},
        headers=dz,
    )
    assert up.status_code == 200, up.text
    r = client.post(url, json={}, headers=dz)
    assert r.status_code == 409 and r.json()["error"]["code"] == "DRAWING_CONFIG_INVALID"
    pdf = client.post(
        f"/api/revisions/{up.json()['data']['revision_id']}/pdf",
        json={"paper": "A3"},
        headers=world.h["viewer"],
    )
    assert pdf.status_code == 200  # fitted like any drawing, the odd values ignored
    assert client.post(url, json={"scale": 1e-9}, headers=dz).status_code == 422


def test_regenerate_only_drops_dimension_pictures():
    """BUG-50: a generated-layer dimension pointing at a user block does not take it along."""
    views = [project(plate(), v) for v in ALL]
    cfg = {"views": ALL, "projection": "THIRD", "sheet": "A3", "portrait": False, "scale": None}
    doc = ezdxf.read(io.StringIO(drawing_dxf(views, cfg, None).decode()))
    doc.blocks.new("LOGO").add_circle((0, 0), 5)
    doc.modelspace().add_blockref("LOGO", (0, 0), dxfattribs={"layer": "TEXT"})
    doc.modelspace().query("DIMENSION").first.dxf.geometry = "LOGO"
    buf = io.StringIO()
    doc.write(buf)
    again = ezdxf.read(io.StringIO(drawing_dxf(views, cfg, buf.getvalue().encode()).decode()))
    assert "LOGO" in again.blocks and len(again.modelspace().query("INSERT")) == 1
    assert not again.audit().has_errors


def test_crlf_dxf_preserves_user_entities():
    """CRLF line endings (Windows) must not silently empty the drawing."""
    views = [project(plate(), v) for v in ALL]
    cfg = {"views": ALL, "projection": "THIRD", "sheet": "A3", "portrait": False, "scale": None}
    first = drawing_dxf(views, cfg, None)
    doc = ezdxf.read(io.StringIO(first.decode()))
    doc.modelspace().add_text("USER_NOTE", dxfattribs={"layer": "TEXT"})
    buf = io.StringIO()
    doc.write(buf)
    crlf_bytes = buf.getvalue().replace("\n", "\r\n").encode("utf-8")
    result = drawing_dxf(views, cfg, crlf_bytes)
    doc2 = ezdxf.read(io.StringIO(result.decode()))
    texts = [e.dxf.text for e in doc2.modelspace().query("TEXT")]
    assert "USER_NOTE" in texts, "CRLF input lost user entities"
    layers = {e.dxf.layer for e in doc2.modelspace()}
    assert "AXGEN_OUTLINE" in layers, "CRLF input lost generated layers"


def test_drawing_replaces_an_untouched_sheet_only(client, world):
    """I4: "새 도면 -> 3D 모델" starts with a template sheet; it must not block the drawing."""
    dz = world.h["designer"]
    url = f"/api/documents/{world.doc}"
    sheet = client.post(f"{url}/blank", json={"template": "COMPANY_INTERNAL"}, headers=dz)
    assert sheet.status_code == 200, sheet.text
    box = {"kind": "BOX", "length": 4, "width": 3, "height": 1}
    post(client, world, world.doc, "PRIMITIVE", box)
    r = client.post(f"{url}/drawing", json={}, headers=dz)
    assert r.status_code == 200, r.text
    revs = client.get(f"{url}/revisions", headers=dz).json()["data"]["items"]
    assert [x["revision_no"] for x in revs] == ["B", "A"]  # the sheet stays in the history
    assert client.post(f"{url}/drawing", json={}, headers=dz).status_code == 200  # regenerates


def test_upload_cannot_pose_as_a_blank_sheet(client, world, dxf):
    dz, url = world.h["designer"], f"/api/documents/{world.doc}"
    up = client.post(
        f"{url}/dxf",
        files={"file": ("a.dxf", dxf())},
        data={"note": "빈 도면에서 시작"},
        headers=dz,
    )
    assert up.status_code == 200, up.text
    box = {"kind": "BOX", "length": 4, "width": 3, "height": 1}
    post(client, world, world.doc, "PRIMITIVE", box)
    r = client.post(f"{url}/drawing", json={}, headers=dz)
    assert r.status_code == 409 and r.json()["error"]["code"] == "DRAWING_NOT_GENERATED"


def test_drawing_keeps_a_drafted_sheet(client, world):
    dz = world.h["designer"]
    url = f"/api/documents/{world.doc}"
    rid = client.post(f"{url}/blank", json={"template": "COMPANY_INTERNAL"}, headers=dz).json()[
        "data"
    ]["revision_id"]
    line = {"type": "LINE", "start": [10, 10], "end": [110, 10]}
    edit = {"created": [{"layer": "OUTLINE", "geom": line}]}
    assert client.post(f"/api/revisions/{rid}/edits", json=edit, headers=dz).status_code == 200
    box = {"kind": "BOX", "length": 4, "width": 3, "height": 1}
    post(client, world, world.doc, "PRIMITIVE", box)
    r = client.post(f"{url}/drawing", json={}, headers=dz)
    assert r.status_code == 409 and r.json()["error"]["code"] == "DRAWING_NOT_GENERATED"


def test_drawing_again_when_the_host_lost_the_file(client, world):
    """12/27: a drawing whose DXF the host lost (a wiped disk) is drawn again on a fresh sheet,
    not a 500."""
    dz = world.h["designer"]
    box = {"kind": "BOX", "length": 40, "width": 30, "height": 10}
    post(client, world, world.doc, "PRIMITIVE", box)
    url = f"/api/documents/{world.doc}/drawing"
    first = client.post(url, json={}, headers=dz)
    assert first.status_code == 200, first.text
    (main_var(client) / "uploads" / f"{first.json()['data']['revision_id']}.dxf").unlink()
    again = client.post(url, json={}, headers=dz)
    assert again.status_code == 200, again.text
    rid = again.json()["data"]["revision_id"]
    doc = ezdxf.read(io.StringIO((main_var(client) / "uploads" / f"{rid}.dxf").read_text()))
    assert len(doc.modelspace().query("LWPOLYLINE[layer=='AXGEN_FRAME']")) == 2


def test_gear_drawing_carries_the_gear_data(client, world):
    """12/23 Playbook-03: a drawn spur gear gets its data (module, teeth, diameters) in the notes,
    also when a later feature (here a pattern of two) took it as input - once per gear feature."""
    dz = world.h["designer"]
    p = {"kind": "SPUR_GEAR", "module": 2, "teeth": 20, "height": 10, "bore": 5}
    gid = post(client, world, world.doc, "PRIMITIVE", p).json()["data"]["feature_id"]
    pat = {"target_feature_id": gid, "kind": "LINEAR", "copies": 2, "step": [50, 0, 0]}
    r = post(client, world, world.doc, "PATTERN", pat)
    assert r.status_code == 200, r.text
    r = client.post(
        f"/api/documents/{world.doc}/drawing", json={"views": ["FRONT", "TOP"]}, headers=dz
    )
    assert r.status_code == 200, r.text
    src = (main_var(client) / "uploads" / f"{r.json()['data']['revision_id']}.dxf").read_bytes()
    (note,) = ezdxf.read(io.StringIO(src.decode())).modelspace().query("MTEXT")
    assert "기어 요목: 평기어" in note.text and "모듈 2, 잇수 20" in note.text
    assert "피치원 지름 Ø40" in note.text and "이뿌리원 지름 Ø35" in note.text
    assert note.text.count("기어 요목") == 1
    assert "걸치기 이두께 W(k=3) 15.321" in note.text


def test_gear_note_without_tolerance():
    from core.dxf.drawing import gear_note

    g = {
        "module": 1.5,
        "teeth": 30,
        "pitch_diameter_mm": 45,
        "tip_diameter_mm": 48,
        "root_diameter_mm": 41.25,
    }
    assert gear_note(g).endswith(
        "모듈 1.5, 잇수 30, 피치원 지름 Ø45, 이끝원 지름 Ø48, 이뿌리원 지름 Ø41.25"
    )
    views = [project(plate(), v) for v in ["FRONT"]]
    cfg = {
        "views": ["FRONT"],
        "projection": "THIRD",
        "sheet": "A3",
        "portrait": False,
        "scale": None,
    }
    doc = ezdxf.read(io.StringIO(drawing_dxf(views, cfg, None, None, [g]).decode()))
    (note,) = doc.modelspace().query("MTEXT")
    assert note.text.startswith("1. 기어 요목")
