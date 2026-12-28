"""Write the Playbook-04 samples: the house plan image's answer drawing, and the office plan PDF
set (a vector PDF at 1:100 with no dimensions, and its answer drawing).

Usage: uv run python docs/samples/make_playbook04_samples.py docs/samples
Input: AXCAD_Sample_House_Plan_Image.jpg (720 x 509 px, 150 dpi, no dimensions on it).
Output: AXCAD_Sample_House_Plan_Traced.dxf, DXF R12 in Korean code page ANSI_949 (cp949), mm.

What is read from the image and what is inferred (Playbook-04 T-2 explains each step):
- scale: every room door's visible opening measures 30-31 px, the bathroom door 26 px and the
  entrance 34 px; read as the clear width inside the frame (frame less 75 mm a side), a 750 mm room
  opening in a 900 frame gives 25 mm per pixel, and 650 (800 frame) and 850 (1,000 frame) check it;
  the openings in this drawing are the frame widths;
- positions: wall centre lines measured in pixels x 25 mm, rounded to 50 mm, origin at the south
  bedroom wall centre line (bottom left);
- wall thickness: outer walls 200, inner walls 150 (the image shows only "thick"); the two walls on
  the porch (x 7,400 and 9,150) are outer walls along their whole length;
- open boundaries (kitchen to hall, hall to living room and entrance) follow the wall lines.
Room areas quoted in frontend/src/lib/guides/playbook04.ts are checked by
tests/test_playbook04_samples.py; change both together.

Office set (12/28, T-7~T-9): AXCAD_Sample_Office_Plan.pdf is drawn here, A4 landscape at 1:100,
vector lines (walls as closed outlines, doors, windows), room names and a title block that states
the scale, no dimensions. Outer walls 200, partitions 100; AXCAD_Sample_Office_Plan_Traced.dxf is
the same plan traced, with rooms, areas and dimensions. The PDF is written with reportlab
(invariant, NanumGothic embedded) so the file is the same on every run."""

import math
import sys
from pathlib import Path

OUT = Path(sys.argv[1]) if len(sys.argv) > 1 else Path(__file__).parent
EXT, INT = 200.0, 150.0


def g(code, value):
    return f"{code:>3}\n{value}\n"


def f(v):
    return f"{v:.4f}"


class Dxf:
    def __init__(self, layers):
        self.layers = layers  # name -> ACI colour
        self.ents = []

    def line(self, layer, a, b):
        self.ents.append(
            g(0, "LINE") + g(8, layer) + g(10, f(a[0])) + g(20, f(a[1])) + g(30, "0.0")
            + g(11, f(b[0])) + g(21, f(b[1])) + g(31, "0.0")
        )

    def arc(self, layer, c, r, a0, a1):
        self.ents.append(
            g(0, "ARC") + g(8, layer) + g(10, f(c[0])) + g(20, f(c[1])) + g(30, "0.0")
            + g(40, f(r)) + g(50, f(a0)) + g(51, f(a1))
        )

    def pline(self, layer, pts):
        """A closed 2D POLYLINE: one room or one wall piece (QTO reads a closed polyline as one outline)."""
        s = g(0, "POLYLINE") + g(8, layer) + g(66, 1) + g(10, "0.0") + g(20, "0.0") + g(30, "0.0") + g(70, 1)
        for x, y in pts:
            s += g(0, "VERTEX") + g(8, layer) + g(10, f(x)) + g(20, f(y)) + g(30, "0.0")
        self.ents.append(s + g(0, "SEQEND") + g(8, layer))

    def text(self, layer, x, y, s, h):
        self.ents.append(g(0, "TEXT") + g(8, layer) + g(10, f(x)) + g(20, f(y)) + g(30, "0.0") + g(40, f(h)) + g(1, s))

    def write(self, name):
        out = g(0, "SECTION") + g(2, "HEADER") + g(9, "$ACADVER") + g(1, "AC1009")
        out += g(9, "$DWGCODEPAGE") + g(3, "ANSI_949") + g(9, "$INSUNITS") + g(70, 4) + g(0, "ENDSEC")
        out += g(0, "SECTION") + g(2, "TABLES")
        out += g(0, "TABLE") + g(2, "LTYPE") + g(70, 1) + g(0, "LTYPE") + g(2, "CONTINUOUS") + g(70, 0) + g(3, "Solid line") + g(72, 65) + g(73, 0) + g(40, "0.0") + g(0, "ENDTAB")
        out += g(0, "TABLE") + g(2, "LAYER") + g(70, len(self.layers))
        for n, c in self.layers.items():
            out += g(0, "LAYER") + g(2, n) + g(70, 0) + g(62, c) + g(6, "CONTINUOUS")
        out += g(0, "ENDTAB") + g(0, "ENDSEC")
        out += g(0, "SECTION") + g(2, "ENTITIES") + "".join(self.ents) + g(0, "ENDSEC") + g(0, "EOF")
        (OUT / name).write_bytes(out.encode("cp949"))


# Wall centre lines: (start, end, thickness, openings). An opening is (from, to, kind, hinge, side)
# measured along the wall from its start; kind DOOR (swing), SLIDE (sliding door), WIN, OPEN (no leaf).
# hinge "s"/"e": the jamb the leaf turns on; side +1: the leaf swings to the left of start -> end.
WALLS = [
    # outer walls, counter-clockwise from the south-west corner
    ((0, 0), (3500, 0), EXT, [(750, 2700, "WIN", "", 0)]),  # 방1 south window 1,950
    ((3500, 0), (3500, -1300), EXT, []),  # living room west (bay)
    ((3500, -1300), (7400, -1300), EXT, [(450, 3450, "WIN", "", 0)]),  # 거실 front window 3,000
    ((7400, -1300), (7400, 3050), EXT, []),  # living room east, faces the porch
    ((7400, 1300), (9150, 1300), EXT, [(200, 1200, "DOOR", "s", -1)]),  # 현관 front door 1,000, opens out
    ((9150, 0), (9150, 3050), EXT, []),  # 안방 west, faces the porch
    ((9150, 0), (12300, 0), EXT, [(600, 2550, "WIN", "", 0)]),  # 안방 south window 1,950
    ((12300, 0), (12300, 7400), EXT, [(3300, 3950, "WIN", "", 0)]),  # dressing room window 650
    ((12300, 7400), (0, 7400), EXT, [
        (450, 1100, "WIN", "", 0),  # 욕실2 650
        (2600, 4550, "WIN", "", 0),  # 방2 1,950
        (5650, 6450, "DOOR", "e", -1),  # 다용도실 back door 800 to the deck
        (6850, 7500, "WIN", "", 0),  # 다용도실 650
        (10250, 11400, "WIN", "", 0),  # kitchen 1,150
    ]),
    ((0, 7400), (0, 0), EXT, [
        (700, 2100, "WIN", "", 0),  # kitchen 1,400
        (3250, 3900, "WIN", "", 0),  # 욕실1 650
        (5200, 6600, "WIN", "", 0),  # 방1 1,400
    ]),
    # inner walls
    ((2250, 3050), (2250, 4600), INT, [(100, 900, "DOOR", "s", 1)]),  # 욕실1 door 800, into the bathroom
    ((0, 4600), (2250, 4600), INT, []),
    ((0, 3050), (3500, 3050), INT, [(2500, 3400, "DOOR", "e", -1)]),  # 방1 door 900
    ((3500, 0), (3500, 3050), INT, []),
    ((4350, 4600), (4350, 7400), INT, [(250, 1900, "SLIDE", "", 0)]),  # kitchen - 다용도실 sliding 1,650
    ((4350, 4600), (7250, 4600), INT, []),
    ((7250, 4600), (7250, 7400), INT, []),
    ((7250, 4600), (10200, 4600), INT, [(100, 1000, "DOOR", "s", 1)]),  # 방2 door 900
    ((10200, 3050), (10200, 5250), INT, []),
    ((10200, 5250), (12300, 5250), INT, [(650, 1450, "DOOR", "e", 1)]),  # 욕실2 door 800 from the dressing room
    ((10750, 5250), (10750, 7400), INT, []),
    ((9150, 3050), (12300, 3050), INT, [(100, 1000, "DOOR", "s", -1), (1650, 3150, "OPEN", "", 0)]),  # 안방 door 900, walk-in 1,500
]

# Rooms: inner faces of the walls (outer 100, inner 75 from the centre line); open sides on the wall line.
ROOMS = [
    ("방1", [(100, 100), (3425, 100), (3425, 2975), (100, 2975)]),
    ("욕실1", [(100, 3125), (2175, 3125), (2175, 4525), (100, 4525)]),
    ("주방 및 식당", [(100, 4675), (4275, 4675), (4275, 7300), (100, 7300)]),
    ("다용도실", [(4425, 4675), (7175, 4675), (7175, 7300), (4425, 7300)]),
    ("방2", [(7325, 4675), (10125, 4675), (10125, 5325), (10675, 5325), (10675, 7300), (7325, 7300)]),
    ("욕실2", [(10825, 5325), (12200, 5325), (12200, 7300), (10825, 7300)]),
    ("드레스룸", [(10275, 3125), (12200, 3125), (12200, 5175), (10275, 5175)]),
    ("안방", [(9250, 100), (12200, 100), (12200, 2975), (9250, 2975)]),
    ("현관", [(7500, 1400), (9050, 1400), (9050, 3050), (7500, 3050)]),
    ("거실", [(3575, -1200), (7300, -1200), (7300, 3050), (3575, 3050)]),
    ("홀", [(2325, 3125), (3575, 3125), (3575, 3050), (9050, 3050), (9050, 3125), (10125, 3125), (10125, 4525), (2325, 4525)]),
]
ROOM_TEXT = 250.0


def area_m2(pts):
    return abs(sum(a[0] * b[1] - b[0] * a[1] for a, b in zip(pts, pts[1:] + pts[:1]))) / 2 / 1e6


def area_text(m2):
    return f"A = {m2:.2f} m²"  # longer than any room name: QTO names a room by its shortest text


def piece(d, a, u, n, t, s0, s1, ext0, ext1):
    """Wall piece from s0 to s1 along the centre line as a closed outline, stretched over the corner."""
    s0, s1 = s0 - ext0, s1 + ext1
    h = t / 2
    p = lambda s, k: (a[0] + u[0] * s + n[0] * k, a[1] + u[1] * s + n[1] * k)
    d.pline("S-WALL", [p(s0, -h), p(s1, -h), p(s1, h), p(s0, h)])


def opening(d, a, u, n, t, s0, s1, kind, hinge, side):
    h = t / 2
    p = lambda s, k: (a[0] + u[0] * s + n[0] * k, a[1] + u[1] * s + n[1] * k)
    if kind == "WIN":  # jambs and two glass lines
        d.line("A-WIND", p(s0, -h), p(s0, h))
        d.line("A-WIND", p(s1, -h), p(s1, h))
        for k in (-h / 3, h / 3):
            d.line("A-WIND", p(s0, k), p(s1, k))
    elif kind == "SLIDE":  # two leaves, each a little over half the opening
        mid = (s0 + s1) / 2
        d.pline("A-DOOR", [p(s0, -h / 2), p(mid + 50, -h / 2), p(mid + 50, 0), p(s0, 0)])
        d.pline("A-DOOR", [p(mid - 50, 0), p(s1, 0), p(s1, h / 2), p(mid - 50, h / 2)])
    elif kind == "DOOR":  # leaf open at 90 degrees and its swing
        w = s1 - s0
        hs, other = (s0, s1) if hinge == "s" else (s1, s0)
        c = p(hs, side * h)
        tip = (c[0] + n[0] * side * w, c[1] + n[1] * side * w)
        d.line("A-DOOR", c, tip)
        jamb = p(other, side * h)
        a_leaf = math.degrees(math.atan2(tip[1] - c[1], tip[0] - c[0]))
        a_jamb = math.degrees(math.atan2(jamb[1] - c[1], jamb[0] - c[0]))
        lv, jv = (tip[0] - c[0], tip[1] - c[1]), (jamb[0] - c[0], jamb[1] - c[1])
        ccw = lv[0] * jv[1] - lv[1] * jv[0] > 0  # leaf -> jamb counter-clockwise
        d.arc("A-DOOR", c, w, *((a_leaf, a_jamb) if ccw else (a_jamb, a_leaf)))


def dim(d, a, b, off, label):
    """A plain dimension: extension lines, dimension line, ticks and the value (A-DIM)."""
    ux, uy = b[0] - a[0], b[1] - a[1]
    L = math.hypot(ux, uy)
    ux, uy = ux / L, uy / L
    nx, ny = -uy, ux
    pa = (a[0] + nx * off, a[1] + ny * off)
    pb = (b[0] + nx * off, b[1] + ny * off)
    d.line("A-DIM", a, (pa[0] + nx * 150, pa[1] + ny * 150))
    d.line("A-DIM", b, (pb[0] + nx * 150, pb[1] + ny * 150))
    d.line("A-DIM", pa, pb)
    for q in (pa, pb):
        d.line("A-DIM", (q[0] - 100 * (ux + nx), q[1] - 100 * (uy + ny)), (q[0] + 100 * (ux + nx), q[1] + 100 * (uy + ny)))
    mid = ((pa[0] + pb[0]) / 2, (pa[1] + pb[1]) / 2)
    d.text("A-DIM", mid[0] - len(label) * 90 + nx * 80, mid[1] + ny * 80, label, 200)


def draw_walls(d, walls):
    """Wall outlines and their doors and windows, on any sink with line / arc / pline."""
    for a, b, t, ops in walls:
        L = math.hypot(b[0] - a[0], b[1] - a[1])
        u = ((b[0] - a[0]) / L, (b[1] - a[1]) / L)
        n = (-u[1], u[0])
        cuts = sorted((s0, s1) for s0, s1, *_ in ops)
        start = 0.0
        for s0, s1 in [*cuts, (L, L)]:
            if s0 - start > 1e-6:
                piece(d, a, u, n, t, start, s0, t / 2 if start == 0 else 0, t / 2 if s0 == L else 0)
            start = s1
        for s0, s1, kind, hinge, side in ops:
            if kind != "OPEN":
                opening(d, a, u, n, t, s0, s1, kind, hinge, side)


def draw_rooms(d, rooms):
    for name, pts in rooms:
        d.pline("ROOM", pts)
        xs, ys = [p[0] for p in pts], [p[1] for p in pts]
        cx, cy = (min(xs) + max(xs)) / 2, (min(ys) + max(ys)) / 2
        d.text("ROOM", cx - len(name) * ROOM_TEXT / 2, cy + 50, name, ROOM_TEXT)
        at = area_text(area_m2(pts))
        d.text("ROOM", cx - len(at) * ROOM_TEXT * 0.7 * 0.3, cy - 300, at, ROOM_TEXT * 0.7)


def house_traced():
    d = Dxf({"S-WALL": 7, "A-DOOR": 3, "A-WIND": 4, "ROOM": 6, "A-DIM": 2, "A-ANNO": 2})
    draw_walls(d, WALLS)
    draw_rooms(d, ROOMS)
    dim(d, (0, 7400), (12300, 7400), 1200, "12,300")
    dim(d, (0, 0), (0, 7400), 1200, "7,400")
    dim(d, (3500, -1300), (7400, -1300), -1000, "3,900")
    dim(d, (7400, -1300), (7400, 0), -800, "1,300")
    d.text("A-ANNO", 0, -2900, "AX-CAD 예제: 단층 주택 평면도 (이미지 따라 그리기 결과)  1:100", 300)
    d.text("A-ANNO", 0, -3400, "치수는 벽 중심선 기준 mm. 문 폭 900에서 축척 유추(이미지 1픽셀 = 25 mm), 50 mm 단위 반올림", 220)
    d.write("AXCAD_Sample_House_Plan_Traced.dxf")


# --- office set (T-7~T-9): a vector PDF at 1:100 and its answer drawing ---
PART = 100.0  # office partitions
OFFICE_WALLS = [
    # outer walls, counter-clockwise from the south-west corner
    ((0, 0), (10800, 0), EXT, [
        (900, 2700, "WIN", "", 0),  # 회의실 1,800
        (4900, 5900, "DOOR", "s", 1),  # 로비 entrance 1,000, opens in
        (7700, 8500, "WIN", "", 0),  # 탕비실 800
        (9600, 10200, "WIN", "", 0),  # 화장실 600
    ]),
    ((10800, 0), (10800, 7200), EXT, [(3600, 6000, "WIN", "", 0)]),  # 사무실 2,400
    ((10800, 7200), (0, 7200), EXT, [
        (1500, 3300, "WIN", "", 0),  # 사무실 1,800
        (4500, 6300, "WIN", "", 0),  # 사무실 1,800
        (8100, 9900, "WIN", "", 0),  # 대표실 1,800
    ]),
    ((0, 7200), (0, 0), EXT, [
        (900, 2700, "WIN", "", 0),  # 대표실 1,800
        (4500, 6300, "WIN", "", 0),  # 회의실 1,800
    ]),
    # partitions
    ((3600, 0), (3600, 7200), PART, [
        (1300, 2200, "DOOR", "s", 1),  # 회의실 900, into the room
        (4300, 5200, "DOOR", "s", 1),  # 대표실 900, into the room
    ]),
    ((0, 3600), (3600, 3600), PART, []),
    ((3600, 2400), (10800, 2400), PART, [
        (900, 2700, "OPEN", "", 0),  # 로비 to 사무실, no door
        (4000, 4800, "DOOR", "s", -1),  # 탕비실 800
        (5900, 6700, "DOOR", "e", -1),  # 화장실 800
    ]),
    ((7200, 0), (7200, 2400), PART, []),
    ((9000, 0), (9000, 2400), PART, []),
]
OFFICE_ROOMS = [  # inner faces: outer walls 100, partitions 50 from the centre line
    ("회의실", [(100, 100), (3550, 100), (3550, 3550), (100, 3550)]),
    ("대표실", [(100, 3650), (3550, 3650), (3550, 7100), (100, 7100)]),
    ("로비", [(3650, 100), (7150, 100), (7150, 2350), (3650, 2350)]),
    ("탕비실", [(7250, 100), (8950, 100), (8950, 2350), (7250, 2350)]),
    ("화장실", [(9050, 100), (10700, 100), (10700, 2350), (9050, 2350)]),
    ("사무실", [(3650, 2450), (10700, 2450), (10700, 7100), (3650, 7100)]),
]
PDF_SCALE = 100.0  # 1:100 on the page
PDF_ORIGIN = (95.0, 75.0)  # page mm of the plan's 0,0 (south-west wall centre line)
FONT = Path(__file__).resolve().parents[2] / "backend" / "assets" / "fonts" / "NanumGothic-Regular.ttf"


class PdfSink:
    """The DXF sink's line / arc / pline / text, drawn on a reportlab page at 1:100 (model mm in)."""

    def __init__(self, c):
        from reportlab.lib.units import mm

        self.c, self.mm = c, mm

    def pt(self, x, y):
        return ((PDF_ORIGIN[0] + x / PDF_SCALE) * self.mm, (PDF_ORIGIN[1] + y / PDF_SCALE) * self.mm)

    def line(self, layer, a, b):
        self.c.line(*self.pt(*a), *self.pt(*b))

    def arc(self, layer, c, r, a0, a1):
        cx, cy = self.pt(*c)
        rr = r / PDF_SCALE * self.mm
        p = self.c.beginPath()
        p.arc(cx - rr, cy - rr, cx + rr, cy + rr, startAng=a0, extent=(a1 - a0) % 360)
        self.c.drawPath(p, stroke=1, fill=0)

    def pline(self, layer, pts):
        p = self.c.beginPath()
        p.moveTo(*self.pt(*pts[0]))
        for q in pts[1:]:
            p.lineTo(*self.pt(*q))
        p.close()
        wall = layer == "S-WALL"
        self.c.setFillGray(0.82)
        self.c.drawPath(p, stroke=1, fill=1 if wall else 0)

    def text(self, layer, x, y, s, h, size=None):
        self.c.setFillGray(0)
        self.c.setFont("Nanum", size or h / PDF_SCALE * self.mm)
        self.c.drawString(*self.pt(x, y), s)


def office_pdf():
    """A4 landscape, 1:100: walls, doors, windows and room names; no dimensions, no areas."""
    from reportlab.lib.pagesizes import A4, landscape
    from reportlab.lib.units import mm
    from reportlab.pdfbase import pdfmetrics
    from reportlab.pdfbase.ttfonts import TTFont
    from reportlab.pdfgen import canvas

    pdfmetrics.registerFont(TTFont("Nanum", str(FONT)))
    c = canvas.Canvas(str(OUT / "AXCAD_Sample_Office_Plan.pdf"), pagesize=landscape(A4), invariant=1)
    c.setTitle("AX-CAD 예제: 소형 사무실 평면도")
    c.setLineWidth(0.35)
    d = PdfSink(c)
    draw_walls(d, OFFICE_WALLS)
    for name, pts in OFFICE_ROOMS:
        xs, ys = [p[0] for p in pts], [p[1] for p in pts]
        size = 10.0
        w = pdfmetrics.stringWidth(name, "Nanum", size) / mm * PDF_SCALE  # model mm
        cy = 1700 if name == "로비" else (min(ys) + max(ys)) / 2 - 150  # 로비: above the entrance door's swing
        d.text("ROOM", (min(xs) + max(xs)) / 2 - w / 2, cy, name, 0, size)
    c.setFont("Nanum", 12)
    c.drawString(20 * mm, 30 * mm, "AX-CAD 예제: 소형 사무실 평면도")
    c.setFont("Nanum", 9)
    c.drawString(20 * mm, 24 * mm, "축척 1:100 (A4 가로)  ·  치수 기입 없음")
    c.drawString(20 * mm, 19 * mm, "Playbook-04 T-7~T-9 연습용 벡터 PDF")
    c.showPage()
    c.save()


def office_traced():
    d = Dxf({"S-WALL": 7, "A-DOOR": 3, "A-WIND": 4, "ROOM": 6, "A-DIM": 2, "A-ANNO": 2})
    draw_walls(d, OFFICE_WALLS)
    draw_rooms(d, OFFICE_ROOMS)
    dim(d, (0, 7200), (10800, 7200), 1200, "10,800")
    dim(d, (0, 0), (0, 7200), 1200, "7,200")
    d.text("A-ANNO", 0, -1800, "AX-CAD 예제: 소형 사무실 평면도 (PDF 따라 그리기 결과)  1:100", 300)
    d.text("A-ANNO", 0, -2300, "치수는 벽 중심선 기준 mm. PDF 1:100에서 벽면 끝점에 스냅해 읽음, 외벽 200·칸막이 100", 220)
    d.write("AXCAD_Sample_Office_Plan_Traced.dxf")


if __name__ == "__main__":
    house_traced()
    for name, pts in ROOMS:
        print(f"{name}\t{area_m2(pts):.4f}")
    print("total", round(sum(area_m2(p) for _, p in ROOMS), 4))
    office_pdf()
    office_traced()
    for name, pts in OFFICE_ROOMS:
        print(f"{name}\t{area_m2(pts):.4f}")
    print("office total", round(sum(area_m2(p) for _, p in OFFICE_ROOMS), 4))
