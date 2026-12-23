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
