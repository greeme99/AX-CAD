"""Write the Playbook-03 sample drawings as plain DXF R12 (LINE, ARC, CIRCLE, TEXT; mm).

Usage: python docs/samples/make_playbook03_samples.py docs/samples
Each profile layer holds closed outlines drawn as separate lines and arcs, the way 2D drawings
usually arrive; the 2D -> 3D dialog extrudes one layer at a time (holes nest inside outlines).
Volumes quoted in frontend/src/lib/guides/playbook03.ts are checked by
tests/test_playbook03_samples.py; change both together."""

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
from core.geometry.gear import gear_profile  # the same involute as the 3D gear

OUT = Path(sys.argv[1]) if len(sys.argv) > 1 else Path(__file__).parent


def g(code, value):
    return f"{code:>3}\n{value}\n"


def f(v):
    return f"{v:.6f}"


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

    def circle(self, layer, c, r):
        self.ents.append(g(0, "CIRCLE") + g(8, layer) + g(10, f(c[0])) + g(20, f(c[1])) + g(30, "0.0") + g(40, f(r)))

    def poly(self, layer, pts):
        for a, b in zip(pts, pts[1:] + pts[:1]):
            self.line(layer, a, b)

    def rect(self, layer, x0, y0, x1, y1):
        self.poly(layer, [(x0, y0), (x1, y0), (x1, y1), (x0, y1)])

    def text(self, x, y, s, h):
        self.ents.append(g(0, "TEXT") + g(8, "A-ANNO") + g(10, f(x)) + g(20, f(y)) + g(30, "0.0") + g(40, f(h)) + g(1, s))

    def write(self, name):
        layers = {**self.layers, "A-ANNO": 2}
        out = g(0, "SECTION") + g(2, "HEADER") + g(9, "$ACADVER") + g(1, "AC1009") + g(9, "$INSUNITS") + g(70, 4) + g(0, "ENDSEC")
        out += g(0, "SECTION") + g(2, "TABLES")
        out += g(0, "TABLE") + g(2, "LTYPE") + g(70, 1) + g(0, "LTYPE") + g(2, "CONTINUOUS") + g(70, 0) + g(3, "Solid line") + g(72, 65) + g(73, 0) + g(40, "0.0") + g(0, "ENDTAB")
        out += g(0, "TABLE") + g(2, "LAYER") + g(70, len(layers))
        for n, c in layers.items():
            out += g(0, "LAYER") + g(2, n) + g(70, 0) + g(62, c) + g(6, "CONTINUOUS")
        out += g(0, "ENDTAB") + g(0, "ENDSEC")
        out += g(0, "SECTION") + g(2, "ENTITIES") + "".join(self.ents) + g(0, "ENDSEC") + g(0, "EOF")
        (OUT / name).write_text(out, encoding="ascii", newline="\n")


def rounded_rect(d, layer, w, h, r):
    """Outline w x h with corner radius r, corner at the origin: 4 lines and 4 arcs."""
    d.line(layer, (r, 0), (w - r, 0))
    d.arc(layer, (w - r, r), r, 270, 360)
    d.line(layer, (w, r), (w, h - r))
    d.arc(layer, (w - r, h - r), r, 0, 90)
    d.line(layer, (w - r, h), (r, h))
    d.arc(layer, (r, h - r), r, 90, 180)
    d.line(layer, (0, h - r), (0, r))
    d.arc(layer, (r, r), r, 180, 270)


# ---- two-storey house (12 x 8 m, walls 200 mm) ----
def house():
    d = Dxf(
        {"1F-WALL": 7, "1F-DOOR": 1, "1F-WINDOW": 4, "2F-SLAB": 8, "BALCONY": 4, "2F-WALL": 3, "2F-WINDOW": 4, "ROOF": 5}
    )
    d.rect("1F-WALL", 0, 0, 12000, 8000)
    d.rect("1F-WALL", 200, 200, 11800, 7800)
    d.rect("2F-SLAB", 0, 0, 12000, 8000)
    d.rect("BALCONY", 3000, 8000, 9000, 9500)  # cantilever 1.5 m off the 2F slab's north edge
    d.rect("2F-WALL", 0, 0, 8000, 8000)  # 2F set back: the east 4 m is a roof terrace
    d.rect("2F-WALL", 200, 200, 7800, 7800)
    d.rect("ROOF", 0, 0, 8000, 8000)
    # openings drawn across the wall (50 mm past both faces), cut out of the walls by height
    d.rect("1F-DOOR", 5500, -50, 6500, 250)  # front door 1000 wide: sill 0, height 2100
    d.rect("1F-WINDOW", 2000, 7750, 3500, 8050)  # north windows 1500 wide: sill 900, height 1200
    d.rect("1F-WINDOW", 8500, 7750, 10000, 8050)
    d.rect("2F-WINDOW", 2000, -50, 4000, 250)  # south window 2000 wide: sill 4100 (2F + 900), h 1200
    d.text(0, -1200, "AX-CAD SAMPLE: TWO-STOREY HOUSE 12 x 8 m (1F h3000, slab 200, 2F h2800, roof 200)", 250)
    d.text(0, -1700, "LAYERS: 1F-WALL 1F-DOOR 1F-WINDOW / 2F-SLAB BALCONY / 2F-WALL 2F-WINDOW / ROOF", 250)
    d.write("AXCAD_Sample_House_2F.dxf")


# ---- small electronics case (120 x 80 mm, R8 corners, 4 screw bosses) ----
def case():
    d = Dxf({"CASE-OUTLINE": 7, "CASE-BOSS": 3})
    rounded_rect(d, "CASE-OUTLINE", 120, 80, 8)
    for x, y in [(10, 10), (110, 10), (10, 70), (110, 70)]:
        d.circle("CASE-BOSS", (x, y), 3.5)  # boss OD 7
        d.circle("CASE-BOSS", (x, y), 1.25)  # pilot hole for an M3 self-tapping screw
    d.text(0, -10, "AX-CAD SAMPLE: ELECTRONICS CASE 120 x 80 x 30 (R8, wall 2, bosses OD7 / ID2.5)", 3)
    d.write("AXCAD_Sample_Electronics_Case.dxf")


# ---- precision spur gear (m2, z20, bore 10) ----
GEAR = {"module": 2.0, "teeth": 20, "bore_r": 5.0}


def gear():
    d = Dxf({"GEAR": 7, "GEAR-PITCH": 1})
    d.poly("GEAR", gear_profile(GEAR["module"], GEAR["teeth"]))
    d.circle("GEAR", (0, 0), GEAR["bore_r"])
    d.circle("GEAR-PITCH", (0, 0), GEAR["module"] * GEAR["teeth"] / 2)  # construction: pitch circle
    d.text(-22, -30, "AX-CAD SAMPLE: SPUR GEAR m2 z20 (20 deg), bore 10, face width 10", 2)
    d.write("AXCAD_Sample_Spur_Gear_m2z20.dxf")


if __name__ == "__main__":
    house()
    case()
    gear()
