"""Playbook-03 sample drawings: each profile layer extrudes as the guide says.

frontend/src/lib/guides/playbook03.ts quotes the volumes and heights below; this test rebuilds the
bodies from docs/samples the way the 2D -> 3D dialog does (one layer's lines/arcs/circles, holes
nested), so the guide, the drawings and the kernel cannot drift.
"""

import math
from pathlib import Path

import pytest

from core.dxf.reader import parse_dxf
from core.geometry.gear import gear_profile

ROOT = Path(__file__).resolve().parents[1]
SAMPLES = ROOT / "docs" / "samples"
PB03 = (ROOT / "frontend" / "src" / "lib" / "guides" / "playbook03.ts").read_text(encoding="utf-8")


def layer(name: str, lay: str) -> list[dict]:  # type: ignore[type-arg]
    payload = parse_dxf(str(SAMPLES / f"AXCAD_Sample_{name}.dxf"))
    return [e["geom"] for e in payload["entities"] if e["layer"] == lay and "geom" in e]


def pad(name: str, lay: str, distance: float, offset: float = 0.0):  # type: ignore[no-untyped-def]
    from core.geometry.metrics import measure
    from core.geometry.pad import solid

    shape = solid(
        layer(name, lay), {"distance": distance, "direction": "+Z", "offset": offset}, None
    )
    m = measure(shape)
    return shape, m["volume_mm3"], m["bbox"]["min"][2], m["bbox"]["max"][2]


def test_profile_layers_hold_only_lines_arcs_circles() -> None:
    for name, lays in {
        "House_2F": [
            "1F-WALL",
            "1F-DOOR",
            "1F-WINDOW",
            "2F-SLAB",
            "BALCONY",
            "2F-WALL",
            "2F-WINDOW",
            "ROOF",
        ],
        "Electronics_Case": ["CASE-OUTLINE", "CASE-BOSS"],
        "Spur_Gear_m2z20": ["GEAR", "GEAR-PITCH"],
    }.items():
        for lay in lays:
            geoms = layer(name, lay)
            assert geoms and {g["type"] for g in geoms} <= {"LINE", "ARC", "CIRCLE"}, (name, lay)
    assert len(layer("Spur_Gear_m2z20", "GEAR")) == 401  # 400 involute/root segments + the bore


@pytest.mark.parametrize(
    ("lay", "distance", "offset", "m3", "z0", "z1"),
    [
        ("1F-WALL", 3000, 0, 23.52, 0, 3000),
        ("2F-SLAB", 200, 3000, 19.2, 3000, 3200),
        ("BALCONY", 200, 3000, 1.8, 3000, 3200),
        ("2F-WALL", 2800, 3200, 17.472, 3200, 6000),
        ("ROOF", 200, 6000, 12.8, 6000, 6200),
    ],
)
def test_house_floors_stack(lay, distance, offset, m3, z0, z1) -> None:  # type: ignore[no-untyped-def]
    pytest.importorskip("OCP")
    _, vol, lo, hi = pad("House_2F", lay, distance, offset)
    assert vol / 1e9 == pytest.approx(m3, rel=1e-9)
    assert (lo, hi) == (pytest.approx(z0), pytest.approx(z1))
    assert f"{m3:g} m³" in PB03


def test_house_openings_cut_from_the_walls() -> None:
    """12/23 batch extrude: door and window layers, extruded by their sill and height, cut out of the
    wall bodies (1F door 1000 x 2100, two 1F windows 1500 x 1200, one 2F window 2000 x 1200)."""
    pytest.importorskip("OCP")
    from core.geometry.features import boolean
    from core.geometry.metrics import measure

    wall1, _, _, _ = pad("House_2F", "1F-WALL", 3000)
    door, _, _, _ = pad("House_2F", "1F-DOOR", 2100)
    win1, _, _, _ = pad("House_2F", "1F-WINDOW", 1200, 900)
    cut1 = boolean("CUT", boolean("CUT", wall1, door), win1)
    assert measure(cut1)["volume_mm3"] / 1e9 == pytest.approx(22.38, rel=1e-9)
    wall2, _, _, _ = pad("House_2F", "2F-WALL", 2800, 3200)
    win2, _, _, _ = pad("House_2F", "2F-WINDOW", 1200, 4100)
    assert measure(boolean("CUT", wall2, win2))["volume_mm3"] / 1e9 == pytest.approx(
        16.992, rel=1e-9
    )
    assert "22.38 m³" in PB03 and "16.992 m³" in PB03


def test_house_total_concrete() -> None:
    total = 23.52 + 19.2 + 1.8 + 17.472 + 12.8
    assert total == pytest.approx(74.792)
    assert "74.8 m³" in PB03 and "약 180 t" in PB03  # x 2,400 kg/m³ = 179.5 t
    after = 22.38 + 19.2 + 1.8 + 16.992 + 12.8  # openings cut
    assert after == pytest.approx(73.172)
    assert "73.2 m³" in PB03 and "약 176 t" in PB03


def test_case_outline_shell_and_bosses() -> None:
    pytest.importorskip("OCP")
    from core.geometry.dressup import shell
    from core.geometry.metrics import measure

    box, vol, lo, hi = pad("Electronics_Case", "CASE-OUTLINE", 30)
    assert vol == pytest.approx(9600 * 30 - (4 - math.pi) * 64 * 30, rel=1e-9)  # R8 corners
    assert (lo, hi) == (pytest.approx(0), pytest.approx(30))
    walls = measure(shell(box, 2, "TOP"))["volume_mm3"]
    inner = 116 * 76 - (4 - math.pi) * 36  # inner corners R6
    assert walls == pytest.approx(vol - inner * 28, rel=1e-6)
    _, boss, lo, hi = pad("Electronics_Case", "CASE-BOSS", 26, 2)
    assert boss == pytest.approx(4 * math.pi * (3.5**2 - 1.25**2) * 26, rel=1e-9)
    assert (lo, hi) == (pytest.approx(2), pytest.approx(28))
    assert "286.4 cm³" in PB03 and "40.4 cm³" in PB03 and "3.5 cm³" in PB03


def test_gear_drawing_and_3d_gear_agree() -> None:
    """The DXF gear extruded 10 mm and the 3D gear primitive m2 z20 B10 bore r5 are one shape."""
    pts = gear_profile(2, 20)
    n = len(pts)
    area = (
        sum(pts[i][0] * pts[(i + 1) % n][1] - pts[(i + 1) % n][0] * pts[i][1] for i in range(n)) / 2
    )
    want = (area - math.pi * 25) * 10
    assert want == pytest.approx(11466.2, abs=0.1)
    assert "11.47 cm³" in PB03 and "약 90 g" in PB03  # x 7,850 kg/m³
    pytest.importorskip("OCP")
    from core.geometry.metrics import measure
    from core.geometry.pad import primitive

    _, vol, _, _ = pad("Spur_Gear_m2z20", "GEAR", 10)
    assert vol == pytest.approx(want, rel=1e-6)
    prim = primitive(
        {
            "kind": "SPUR_GEAR",
            "module": 2,
            "teeth": 20,
            "height": 10,
            "bore": 5,
            "origin": [0, 0, 0],
        }
    )
    assert measure(prim)["volume_mm3"] == pytest.approx(vol, rel=1e-6)


def test_gear_pitch_layer_must_stay_out() -> None:
    """The pitch circle crosses the teeth: picked with them, the profile is refused (pick GEAR only)."""
    pytest.importorskip("OCP")
    from core.geometry.errors import GeomError
    from core.geometry.pad import solid

    geoms = layer("Spur_Gear_m2z20", "GEAR") + layer("Spur_Gear_m2z20", "GEAR-PITCH")
    with pytest.raises(GeomError):
        solid(geoms, {"distance": 10, "direction": "+Z"}, None)
