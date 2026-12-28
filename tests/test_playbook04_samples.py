"""Playbook-04 (tracing a plan image): the numbers it quotes come from the sample image and the
answer drawing in docs/samples. The scale is inferred from the image's door openings; this test
measures them again, converts the image the way an upload does and recomputes the room areas with
the quantity take-off, so the text, the image and the drawing cannot drift apart."""

import math
from itertools import pairwise
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
SAMPLES = ROOT / "docs" / "samples"
IMAGE = SAMPLES / "AXCAD_Sample_House_Plan_Image.jpg"
TRACED = SAMPLES / "AXCAD_Sample_House_Plan_Traced.dxf"
PB04 = (ROOT / "frontend" / "src" / "lib" / "guides" / "playbook04.ts").read_text(encoding="utf-8")
MM_PER_PX = 25.0  # inferred: a room door's clear opening (750 mm inside a 900 frame) spans 30 px

ROOMS = {  # inner-face areas in m² (make_playbook04_samples.py prints them)
    "방1": 9.5594,
    "안방": 8.4812,
    "방2": 8.4362,
    "거실": 15.8313,
    "주방 및 식당": 10.9594,
    "다용도실": 7.2188,
    "홀": 11.3306,
    "욕실1": 2.905,
    "욕실2": 2.7156,
    "드레스룸": 3.9463,
    "현관": 2.5575,
}


def _plain():  # type: ignore[no-untyped-def]
    """Dark pixels as a user sees them: a door opening is measured between the visible wall ends."""
    np = pytest.importorskip("numpy")
    from PIL import Image

    return np.array(Image.open(IMAGE).convert("L")) < 110


def _gap(line, lo: int, hi: int) -> int:  # type: ignore[no-untyped-def]
    """Longest run without wall pixels between lo and hi on a row or column: the opening."""
    best = run = 0
    for v in line[lo:hi]:
        run = 0 if v else run + 1
        best = max(best, run)
    return best


def test_door_openings_set_the_scale() -> None:
    from PIL import Image

    with Image.open(IMAGE) as im:
        assert im.size == (720, 509)
        assert round(im.info["dpi"][0]) == 150
    th = _plain()  # 12/28: the eroded strokes read 34-37 px; a user picks the visible ends (30)
    row = lambda y: th[y]
    col = lambda x: th[:, x]
    rooms = [
        _gap(row(243), 200, 262),
        _gap(row(180), 400, 452),
        _gap(row(243), 478, 530),
    ]  # 방1, 방2, 안방
    assert all(29 <= g <= 31 for g in rooms), rooms
    bath = _gap(col(206), 200, 245)  # 욕실1
    entrance = _gap(row(312), 415, 470)  # 현관
    assert 25 <= bath <= 27 and 33 <= entrance <= 35, (bath, entrance)
    # 750 mm / 30 px = 25 mm per px; the other doors check it (each frame less 150 mm)
    assert 750 / 30 == MM_PER_PX
    assert 26 * MM_PER_PX == 650 and 34 * MM_PER_PX == 850
    assert "약 650 mm" in PB04 and "약 850 mm" in PB04 and "약 5.1 mm(30픽셀)" in PB04
    # wall centre lines: x 116.5 .. 608.5 px, y 68 .. 365 px
    assert (608.5 - 116.5) * MM_PER_PX == pytest.approx(12300)
    assert (365 - 68) * MM_PER_PX == pytest.approx(7425, abs=1)  # 7,400 after rounding to 50 mm
    assert "가로 약 12,300 mm, 세로 약 7,400 mm" in PB04


def test_image_upload_becomes_one_pdf_page(tmp_path: Path) -> None:
    pytest.importorskip("pypdfium2")
    from core.underlay import ops, pdf

    out = tmp_path / "plan.pdf"
    out.write_bytes(ops.convert_image_to_pdf(IMAGE.read_bytes()))
    page = pdf.info(str(out))["pages"][0]
    assert page["width"] == pytest.approx(720 / 150 * 25.4, abs=0.01)  # 121.92
    assert page["height"] == pytest.approx(509 / 150 * 25.4, abs=0.01)  # 86.19
    assert "121.92 × 86.19 mm" in PB04
    page_mm_per_px = 25.4 / 150
    assert round(page_mm_per_px, 4) == 0.1693 and round(30 * page_mm_per_px, 1) == 5.1
    assert round(MM_PER_PX / page_mm_per_px, 1) == 147.6
    assert "축척은 약 147.6" in PB04 and "0.1693 mm" in PB04


def test_traced_plan_rooms_and_areas() -> None:
    from core.quote_engine.qto import compute_qto

    r = compute_qto(str(TRACED))
    rooms = {x["name"]: x["area_m2"] for x in r["rooms"]}
    assert set(rooms) == set(ROOMS)
    for name, m2 in ROOMS.items():
        assert rooms[name] == pytest.approx(m2, abs=1e-3), name
        assert f"{name} {m2:.2f} m²" in PB04  # as the ROOM tool and the drawing write it
    m = r["measures"]
    assert m["room_count"] == 11
    assert m["room_area_m2"] == pytest.approx(83.94, abs=0.005)
    assert "합계 83.94 m²" in PB04 and "실 11개" in PB04
    assert not [w for w in r["warnings"] if w.startswith("QTO_OPEN_ROOM")]
    assert m["wall_length_m"] == 0  # wall outlines sit on S-WALL, not on a WALL* layer


def test_traced_plan_floor_area_and_korean_text() -> None:
    ezdxf = pytest.importorskip("ezdxf")
    doc = ezdxf.readfile(str(TRACED))
    assert doc.encoding == "cp949"
    msp = doc.modelspace()
    texts = {t.dxf.text for t in msp.query("TEXT")}
    assert {"주방 및 식당", "드레스룸", "A = 15.83 m²"} <= texts
    walls = msp.query('POLYLINE[layer=="S-WALL"]')
    assert len(walls) > 20 and all(w.is_closed for w in walls)
    # floor area inside the wall centre lines: 12.3 x 7.4, plus the living room bay, less the porch
    outline = [
        (0, 0),
        (3500, 0),
        (3500, -1300),
        (7400, -1300),
        (7400, 1300),
        (9150, 1300),
        (9150, 0),
        (12300, 0),
        (12300, 7400),
        (0, 7400),
    ]
    a = (
        abs(
            sum(
                p[0] * q[1] - q[0] * p[1]
                for p, q in zip(outline, outline[1:] + outline[:1], strict=True)
            )
        )
        / 2e6
    )
    assert a == pytest.approx(93.815)
    assert round(a / 3.3058, 1) == 28.4
    assert "약 93.8 m²(약 28.4평)" in PB04
    assert math.isclose(a - 83.9412, 9.87, abs_tol=0.01)  # walls: "약 10 m²"
    assert "약 10 m²" in PB04


# --- office set (T-7~T-9): a vector PDF at 1:100 with no dimensions, and its answer drawing ---
OFFICE_PDF = SAMPLES / "AXCAD_Sample_Office_Plan.pdf"
OFFICE_TRACED = SAMPLES / "AXCAD_Sample_Office_Plan_Traced.dxf"
OFFICE_ROOMS = {
    "회의실": 11.9025,
    "대표실": 11.9025,
    "로비": 7.875,
    "탕비실": 3.825,
    "화장실": 3.7125,
    "사무실": 32.7825,
}


OFFICE_SHOWN = {
    "회의실": "11.9",
    "대표실": "11.9",
    "로비": "7.88",
    "탕비실": "3.83",
    "화장실": "3.71",
    "사무실": "32.78",
}


def _office_vectors():  # type: ignore[no-untyped-def]
    pytest.importorskip("pypdfium2")
    from core.underlay import pdf

    return pdf.page_vectors(str(OFFICE_PDF), 0)


def test_office_pdf_is_a_vector_page_at_1_to_100() -> None:
    v = _office_vectors()
    assert v["size"] == [297.0, 210.0] and not v["raster_only"]
    assert "297.0 × 210.0 mm" in PB04
    # what the underlay panel and the import dialog count (T-7, T-8)
    closed = [p for p in v["paths"] if p.get("z")]
    lines = [p for p in v["paths"] if not p.get("z") and len(p["p"]) == 4]
    assert (len(v["paths"]), len(v["arcs"]), len(v["texts"])) == (65, 5, 9)
    assert (len(lines), len(closed)) == (41, 24)
    assert "선 65 · 원/호 5 · 문자 9" in PB04
    assert "객체 79개" in PB04 and "선 41 · 폴리라인 24" in PB04 and "호 5 · 문자 9" in PB04
    names = {t["v"] for t in v["texts"]}
    assert set(OFFICE_ROOMS) <= names and "축척 1:100 (A4 가로) · 치수 기입 없음" in names
    # outer wall faces: 110 x 74 mm on the page = 11,000 x 7,400 mm at 1:100 (centre lines 10,800 x 7,200)
    xs = [x for p in closed for x in p["p"][0::2]]
    ys = [y for p in closed for y in p["p"][1::2]]
    assert (min(xs), max(xs), min(ys), max(ys)) == (94.0, 204.0, 74.0, 148.0)
    # the plan's 0,0 (south-west wall centre line) is 95, 75 mm from the page corner:
    # insert at -9,500, -7,500 with scale 100 puts it on the drawing origin
    assert "-9500" in PB04 and "-7500" in PB04 and "축척 칸에 100" in PB04
    assert "가로 10,800 mm, 세로 7,200 mm" in PB04


def test_office_pdf_door_openings_read_at_scale() -> None:
    v = _office_vectors()
    part = sorted(
        (min(p["p"][1::2]), max(p["p"][1::2]))
        for p in v["paths"]
        if p.get("z") and min(p["p"][0::2]) >= 130 and max(p["p"][0::2]) <= 132
    )  # the partition on x 3,600
    gaps = [b[0] - a[1] for a, b in pairwise(part)]
    assert gaps == [9.0, 9.0]  # 회의실·대표실 doors: 9 mm x 100 = 900 mm
    south = sorted(
        (min(p["p"][0::2]), max(p["p"][0::2]))
        for p in v["paths"]
        if p.get("z") and max(p["p"][1::2]) <= 76
    )
    entrance = [b[0] - a[1] for a, b in pairwise(south)][1]
    assert entrance == 10.0  # 1,000 mm
    assert "9 mm" in PB04 and "900 mm" in PB04 and "1,000 mm" in PB04


def test_office_traced_rooms_and_areas() -> None:
    from core.quote_engine.qto import compute_qto

    r = compute_qto(str(OFFICE_TRACED))
    rooms = {x["name"]: x["area_m2"] for x in r["rooms"]}
    assert set(rooms) == set(OFFICE_ROOMS)
    for name, m2 in OFFICE_ROOMS.items():
        assert rooms[name] == pytest.approx(m2, abs=1e-3), name
        assert f"{name} {OFFICE_SHOWN[name]} m²" in PB04  # as 공사 견적 listed it in production
    m = r["measures"]
    assert m["room_count"] == 6
    assert m["room_area_m2"] == pytest.approx(72.0, abs=0.005)
    assert "실 면적 72 m²" in PB04 and "실 6개" in PB04
    assert not [w for w in r["warnings"] if w.startswith("QTO_OPEN_ROOM")]
