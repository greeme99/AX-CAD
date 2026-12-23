"""Write the Playbook-02 sample drawings as plain DXF R12 (ASCII labels, mm).

Usage: python docs/samples/make_playbook02_samples.py docs/samples
Quantities are checked by tests/test_playbook02_samples.py; change both together."""
import sys
from pathlib import Path

OUT = Path(sys.argv[1])

def g(code, value):
    return f"{code:>3}\n{value}\n"

class Dxf:
    def __init__(self):
        self.ents = []
    def line(self, layer, a, b):
        self.ents.append(g(0,"LINE")+g(8,layer)+g(10,f"{a[0]:.1f}")+g(20,f"{a[1]:.1f}")+g(30,"0.0")+g(11,f"{b[0]:.1f}")+g(21,f"{b[1]:.1f}")+g(31,"0.0"))
    def rect(self, layer, x0, y0, x1, y1):
        for a, b in [((x0,y0),(x1,y0)),((x1,y0),(x1,y1)),((x1,y1),(x0,y1)),((x0,y1),(x0,y0))]:
            self.line(layer, a, b)
    def poly(self, layer, pts):
        for a, b in zip(pts, pts[1:] + pts[:1]):
            self.line(layer, a, b)
    def insert(self, layer, name, x, y, rot=0):
        self.ents.append(g(0,"INSERT")+g(8,layer)+g(2,name)+g(10,f"{x:.1f}")+g(20,f"{y:.1f}")+g(30,"0.0")+g(50,f"{rot:.1f}"))
    def text(self, x, y, s, h=250):
        self.ents.append(g(0,"TEXT")+g(8,"A-ANNO")+g(10,f"{x:.1f}")+g(20,f"{y:.1f}")+g(30,"0.0")+g(40,f"{h:.1f}")+g(1,s))
    def write(self, path, title):
        self.text(0, -1500, title, 400)
        layers = {"A-WALL":7,"A-PART":8,"A-AREA":9,"A-DOOR":3,"A-GLAZ":4,"A-ANNO":2,"FIX-AC":5,"FIX-FFU":6,"P-REFR":1,"M-DUCT":30}
        out = g(0,"SECTION")+g(2,"HEADER")+g(9,"$ACADVER")+g(1,"AC1009")+g(9,"$INSUNITS")+g(70,4)+g(0,"ENDSEC")
        out += g(0,"SECTION")+g(2,"TABLES")
        out += g(0,"TABLE")+g(2,"LTYPE")+g(70,1)+g(0,"LTYPE")+g(2,"CONTINUOUS")+g(70,0)+g(3,"Solid line")+g(72,65)+g(73,0)+g(40,"0.0")+g(0,"ENDTAB")
        out += g(0,"TABLE")+g(2,"LAYER")+g(70,len(layers))
        for n, c in layers.items():
            out += g(0,"LAYER")+g(2,n)+g(70,0)+g(62,c)+g(6,"CONTINUOUS")
        out += g(0,"ENDTAB")+g(0,"ENDSEC")
        out += g(0,"SECTION")+g(2,"BLOCKS")
        for name, body in BLOCKS.items():
            out += g(0,"BLOCK")+g(8,"0")+g(2,name)+g(70,0)+g(10,"0.0")+g(20,"0.0")+g(30,"0.0")+g(3,name)
            for (a, b) in body:
                out += g(0,"LINE")+g(8,"0")+g(10,f"{a[0]:.1f}")+g(20,f"{a[1]:.1f}")+g(30,"0.0")+g(11,f"{b[0]:.1f}")+g(21,f"{b[1]:.1f}")+g(31,"0.0")
            out += g(0,"ENDBLK")+g(8,"0")
        out += g(0,"ENDSEC")+g(0,"SECTION")+g(2,"ENTITIES")+"".join(self.ents)+g(0,"ENDSEC")+g(0,"EOF")
        Path(path).write_text(out, encoding="ascii", newline="\n")

def box(w, h):
    return [((-w/2,-h/2),(w/2,-h/2)),((w/2,-h/2),(w/2,h/2)),((w/2,h/2),(-w/2,h/2)),((-w/2,h/2),(-w/2,-h/2))]

BLOCKS = {
    "DOOR900": [((0,0),(900,0)),((0,0),(0,900)),((0,900),(900,0))],
    "WIN1800": [((-900,-100),(900,-100)),((-900,100),(900,100)),((-900,-100),(-900,100)),((900,-100),(900,100))],
    "AC_CASSETTE": box(840,840) + [((-420,-420),(420,420)),((-420,420),(420,-420))],
    "FFU_1200x600": box(1200,600) + [((-600,0),(600,0))],
}

# ---- office layout change (18 m x 10 m) ----
def office(after):
    d = Dxf()
    d.rect("A-WALL", 0, 0, 18000, 10000)
    d.line("A-PART", (12000,0), (12000,10000))
    d.line("A-PART", (4000,0), (4000,4000))
    d.line("A-PART", (0,4000), (4000,4000))
    d.rect("A-AREA", 50, 50, 3950, 3950); d.text(800, 2000, "TEA ROOM")
    d.poly("A-AREA", [(4050,50),(11950,50),(11950,9950),(50,9950),(50,4050),(4050,4050)]); d.text(6000, 6000, "OPEN OFFICE")
    d.insert("A-DOOR", "DOOR900", 6000, 0, 0)
    d.insert("A-DOOR", "DOOR900", 4000, 2000, 90)
    for x in (3000, 9000, 15000):
        d.insert("A-GLAZ", "WIN1800", x, 10000, 0)
    if not after:
        d.line("A-PART", (12000,5000), (18000,5000))
        d.rect("A-AREA", 12050, 5050, 17950, 9950); d.text(13500, 7500, "MEETING")
        d.rect("A-AREA", 12050, 50, 17950, 4950); d.text(13500, 2500, "EXEC OFFICE")
        d.insert("A-DOOR", "DOOR900", 12000, 7500, 90)
        d.insert("A-DOOR", "DOOR900", 12000, 2500, 90)
        d.write(OUT / "AXCAD_Sample_Office_Layout_Before.dxf", "AX-CAD SAMPLE: OFFICE LAYOUT BEFORE (18 x 10 m)")
    else:
        d.line("A-PART", (12000,6000), (18000,6000))
        d.line("A-PART", (12000,3000), (18000,3000))
        d.rect("A-AREA", 12050, 6050, 17950, 9950); d.text(13500, 8000, "MEETING A")
        d.rect("A-AREA", 12050, 3050, 17950, 5950); d.text(13500, 4500, "MEETING B")
        d.rect("A-AREA", 12050, 50, 17950, 2950); d.text(13500, 1500, "FOCUS ROOM")
        d.insert("A-DOOR", "DOOR900", 12000, 8000, 90)
        d.insert("A-DOOR", "DOOR900", 12000, 4500, 90)
        d.insert("A-DOOR", "DOOR900", 12000, 1500, 90)
        d.write(OUT / "AXCAD_Sample_Office_Layout_After.dxf", "AX-CAD SAMPLE: OFFICE LAYOUT AFTER (18 x 10 m)")

# ---- factory (40 m x 20 m): existing, AC expansion, SMT cleanroom ----
def factory(kind):
    d = Dxf()
    d.rect("A-WALL", 0, 0, 40000, 20000)
    d.line("A-PART", (15000,0), (15000,20000))
    d.line("A-PART", (30000,0), (30000,20000))
    d.rect("A-AREA", 50, 50, 14950, 19950); d.text(5000, 10500, "ASSEMBLY")
    d.rect("A-AREA", 30050, 50, 39950, 19950); d.text(33000, 10500, "WAREHOUSE")
    for x, y, r in ((7500,0,0),(22500,0,0),(15000,6000,90),(30000,10000,90)):
        d.insert("A-DOOR", "DOOR900", x, y, r)
    for x in (7500, 22500, 35000):
        d.insert("A-GLAZ", "WIN1800", x, 20000, 0)
    # existing ceiling cassettes on one refrigerant header (outdoor unit at the west wall)
    for x, y in ((7500,5000),(7500,15000),(22500,5000),(22500,15000)):
        d.insert("FIX-AC", "AC_CASSETTE", x, y)
    d.line("P-REFR", (0,10000), (22500,10000))
    for x in (7500, 22500):
        d.line("P-REFR", (x,10000), (x,5000)); d.line("P-REFR", (x,10000), (x,15000))
    if kind == "cleanroom":
        d.line("A-PART", (15000,12000), (30000,12000))
        d.line("A-PART", (18000,9000), (18000,12000))
        d.line("A-PART", (15000,9000), (18000,9000))
        d.rect("A-AREA", 15050, 12050, 29950, 19950); d.text(20000, 16000, "CLEANROOM ISO 7")
        d.rect("A-AREA", 15050, 9050, 17950, 11950); d.text(15500, 10500, "ANTEROOM", 200)
        d.poly("A-AREA", [(15050,50),(29950,50),(29950,11950),(18050,11950),(18050,8950),(15050,8950)]); d.text(22000, 4000, "SMT SUPPORT")
        d.insert("A-DOOR", "DOOR900", 16500, 12000, 0)
        d.insert("A-DOOR", "DOOR900", 18000, 10500, 90)
        for x in (16875, 20625, 24375, 28125):
            for y in (14000, 18000):
                d.insert("FIX-FFU", "FFU_1200x600", x, y)
        d.line("M-DUCT", (29000,12500), (29000,19500))
    else:
        d.rect("A-AREA", 15050, 50, 29950, 19950); d.text(20000, 10500, "SMT LINE")
    if kind == "ac":
        d.line("P-REFR", (22500,10000), (26250,10000))
        d.line("P-REFR", (26250,10000), (26250,5000)); d.line("P-REFR", (26250,10000), (26250,15000))
        d.insert("FIX-AC", "AC_CASSETTE", 26250, 5000)
        d.insert("FIX-AC", "AC_CASSETTE", 26250, 15000)
    name = {"before": "Factory_Before", "ac": "Factory_AC_After", "cleanroom": "Factory_Cleanroom_After"}[kind]
    d.write(OUT / f"AXCAD_Sample_{name}.dxf", f"AX-CAD SAMPLE: FACTORY {kind.upper()} (40 x 20 m)")

office(False); office(True)
for k in ("before", "ac", "cleanroom"):
    factory(k)
