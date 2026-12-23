"""12/23 Playbook-03: involute spur gear profile (pure) and solid (OCCT)."""

import math

import pytest

from core.geometry.gear import GearError, check_bore, gear_dims, gear_profile


def area(pts):
    n = len(pts)
    return (
        sum(pts[i][0] * pts[(i + 1) % n][1] - pts[(i + 1) % n][0] * pts[i][1] for i in range(n)) / 2
    )


@pytest.mark.parametrize(("m", "z"), [(2, 20), (1, 12), (3, 40), (0.5, 200), (2, 8)])
def test_profile_stays_between_root_and_tip(m, z):
    d = gear_dims(m, z)
    pts = gear_profile(m, z)
    rs = [math.hypot(x, y) for x, y in pts]
    assert min(rs) == pytest.approx(d["root_diameter_mm"] / 2, rel=1e-9)
    assert max(rs) == pytest.approx(d["tip_diameter_mm"] / 2, rel=1e-9)
    # counter-clockwise, and the polar angle never goes back (a simple, star-shaped outline)
    assert area(pts) > 0
    angs = [math.atan2(y, x) % (2 * math.pi) for x, y in pts]
    steps = [
        (b - a + math.pi) % (2 * math.pi) - math.pi
        for a, b in zip(angs, angs[1:] + angs[:1], strict=True)
    ]
    assert all(-1e-9 < s < math.pi / z for s in steps)
    assert sum(steps) == pytest.approx(2 * math.pi)
    assert len(set(pts)) == len(pts)
    # the area sits between the root and tip circles
    assert math.pi * min(rs) ** 2 < area(pts) < math.pi * max(rs) ** 2


def test_pitch_circle_tooth_thickness_is_half_the_pitch():
    """At the pitch circle a standard tooth is half the circular pitch thick (πm/2)."""
    m, z = 2.0, 20
    r = m * z / 2
    alpha = math.radians(20)
    rb = r * math.cos(alpha)
    inv = math.tan(alpha) - alpha
    theta0 = math.pi / (2 * z) + inv
    half_at_r = theta0 - (math.tan(math.acos(rb / r)) - math.acos(rb / r))
    assert 2 * half_at_r * r == pytest.approx(math.pi * m / 2, rel=1e-12)


def test_dims_and_limits():
    assert gear_dims(2, 20) == pytest.approx(
        {
            "pitch_diameter_mm": 40,
            "base_diameter_mm": 40 * math.cos(math.radians(20)),
            "tip_diameter_mm": 44,
            "root_diameter_mm": 35,
        }
    )
    for m, z in [(0.1, 20), (2, 7), (2, 201), (math.nan, 20), (60, 20)]:
        with pytest.raises(GearError):
            gear_dims(m, z)
    with pytest.raises(GearError):
        gear_dims(2, 20.0)  # type: ignore[arg-type]
    check_bore(2, 20, 0)
    check_bore(2, 20, 15.4)
    with pytest.raises(GearError):
        check_bore(2, 20, 15.5)
    with pytest.raises(GearError):
        check_bore(2, 20, -1)


def test_gear_solid_volume_and_metrics():
    pytest.importorskip("OCP")
    from core.geometry.metrics import measure
    from core.geometry.pad import primitive, primitive_job

    p = {
        "kind": "SPUR_GEAR",
        "module": 2,
        "teeth": 20,
        "height": 10,
        "bore": 5,
        "origin": [1, 2, 3],
    }
    want = (area(gear_profile(2, 20)) - math.pi * 25) * 10
    m = measure(primitive(p))
    assert m["volume_mm3"] == pytest.approx(want, rel=1e-6)
    assert m["bbox"]["min"][2] == pytest.approx(3) and m["bbox"]["max"][2] == pytest.approx(13)
    assert m["bbox"]["max"][0] == pytest.approx(1 + 22, abs=1e-6)
    _, metrics = primitive_job(p)
    assert metrics["gear"]["pitch_diameter_mm"] == 40 and metrics["gear"]["teeth"] == 20


def test_span_measurement_matches_the_tables():
    """Base tangent length W of standard 20° gears (KS B ISO 21771-1 tables, W/m)."""
    from core.geometry.gear import span_measurement

    for m, z, k, w_per_m in [
        (2, 20, 3, 7.6604),
        (3, 40, 5, 13.8448),
        (1, 12, 2, 4.5963),
        (1, 100, 12, 35.3501),
    ]:
        kk, w = span_measurement(m, z)
        assert kk == k and w == pytest.approx(w_per_m * m, abs=2e-4 * m)


def test_mating_gears_turned_into_each_others_gaps():
    """m2 z20 at the origin and z40 at the centre distance 60: turned by half a pitch the teeth fall in
    the gaps (no overlap); not turned, tooth meets tooth."""
    pytest.importorskip("OCP")
    from OCP.BRepAlgoAPI import BRepAlgoAPI_Common
    from OCP.BRepGProp import BRepGProp
    from OCP.GProp import GProp_GProps

    from core.geometry.metrics import measure
    from core.geometry.pad import primitive

    g1 = primitive(
        {"kind": "SPUR_GEAR", "module": 2, "teeth": 20, "height": 10, "origin": [0, 0, 0]}
    )
    one = measure(g1)["volume_mm3"]

    def overlap(angle: float) -> float:
        p = {"kind": "SPUR_GEAR", "module": 2, "teeth": 40, "height": 10, "origin": [60, 0, 0]}
        g2 = primitive({**p, "angle_deg": angle})
        props = GProp_GProps()  # an empty common has no bounding box, so read the volume directly
        BRepGProp.VolumeProperties_s(BRepAlgoAPI_Common(g1, g2).Shape(), props)
        return abs(props.Mass())

    assert overlap(4.5) < 1e-3 * one
    assert overlap(0) > 0.5  # mm³: two teeth tip against tip
    turned = primitive(
        {
            "kind": "SPUR_GEAR",
            "module": 2,
            "teeth": 20,
            "height": 10,
            "origin": [0, 0, 0],
            "angle_deg": 9,
        }
    )
    assert measure(turned)["volume_mm3"] == pytest.approx(one, rel=1e-9)
