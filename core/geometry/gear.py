"""12/23 Playbook-03: an involute spur gear (KS B ISO 53 basic rack: 20° pressure angle, addendum
1 m, dedendum 1.25 m). The profile is pure geometry (testable without OCCT); `gear_solid` turns it
into a prism with an optional bore. Used by the PRIMITIVE feature (kind SPUR_GEAR) and by the
sample 2D gear drawing (docs/samples)."""

from __future__ import annotations

import math
from typing import Any

PRESSURE_ANGLE_DEG = 20.0
MIN_TEETH, MAX_TEETH = 8, 200
MIN_MODULE, MAX_MODULE = 0.3, 50.0
FLANK_POINTS = 6  # involute samples per flank: smooth enough for drawings, light enough to mesh
TIP_POINTS = 3
ROOT_POINTS = 3


class GearError(ValueError):
    pass


def _inv(a: float) -> float:
    return math.tan(a) - a


def gear_dims(module: float, teeth: int) -> dict[str, float]:
    """Pitch, base, tip and root diameters (mm) of a standard spur gear."""
    if not (MIN_MODULE <= module <= MAX_MODULE) or not math.isfinite(module):
        raise GearError(f"모듈은 {MIN_MODULE}~{MAX_MODULE} mm입니다")
    if not isinstance(teeth, int) or not MIN_TEETH <= teeth <= MAX_TEETH:
        raise GearError(f"잇수는 {MIN_TEETH}~{MAX_TEETH}개입니다")
    d = module * teeth
    return {
        "pitch_diameter_mm": d,
        "base_diameter_mm": d * math.cos(math.radians(PRESSURE_ANGLE_DEG)),
        "tip_diameter_mm": d + 2 * module,
        "root_diameter_mm": d - 2.5 * module,
    }


def span_measurement(module: float, teeth: int) -> tuple[int, float]:
    """12/23: base tangent length (걸치기 이두께) of a standard (unshifted) gear: the span number k
    and W = m cos(a) [pi (k - 0.5) + z inv(a)] in mm (KS B ISO 21771-1)."""
    gear_dims(module, teeth)
    alpha = math.radians(PRESSURE_ANGLE_DEG)
    k = max(2, round(teeth * PRESSURE_ANGLE_DEG / 180 + 0.5))
    w = module * math.cos(alpha) * (math.pi * (k - 0.5) + teeth * _inv(alpha))
    return k, w


def gear_profile(module: float, teeth: int) -> list[tuple[float, float]]:
    """The outline of the gear, counter-clockwise, centred on the origin (closed: last != first)."""
    dims = gear_dims(module, teeth)
    rb, ra, rf = (dims[k] / 2 for k in ("base_diameter_mm", "tip_diameter_mm", "root_diameter_mm"))
    alpha = math.radians(PRESSURE_ANGLE_DEG)
    # half the tooth's angular thickness, measured from the tooth centre, at radius rr
    theta0 = math.pi / (2 * teeth) + _inv(alpha)

    def half(rr: float) -> float:
        if rr <= rb:
            return theta0
        return theta0 - _inv(math.acos(rb / rr))

    r_start = max(rb, rf)
    flank = [r_start + (ra - r_start) * k / (FLANK_POINTS - 1) for k in range(FLANK_POINTS)]
    pitch = 2 * math.pi / teeth
    if half(ra) <= 0:
        raise GearError("이끝이 뾰족해집니다. 잇수를 늘리세요")
    pts: list[tuple[float, float]] = []

    def at(rr: float, ang: float) -> tuple[float, float]:
        return (rr * math.cos(ang), rr * math.sin(ang))

    for i in range(teeth):
        c = i * pitch
        right, left = c - half(r_start), c + half(r_start)
        if rf < rb:  # radial line from the root circle up to the base circle
            pts.append(at(rf, right))
        pts.extend(at(rr, c - half(rr)) for rr in flank)
        a0, a1 = c - half(ra), c + half(ra)
        pts.extend(at(ra, a0 + (a1 - a0) * k / (TIP_POINTS + 1)) for k in range(1, TIP_POINTS + 1))
        pts.extend(at(rr, c + half(rr)) for rr in reversed(flank))
        if rf < rb:
            pts.append(at(rf, left))
        # root arc to the next tooth
        nxt = c + pitch - half(r_start)
        pts.extend(
            at(rf, left + (nxt - left) * k / (ROOT_POINTS + 1)) for k in range(1, ROOT_POINTS + 1)
        )
    return pts


def check_bore(module: float, teeth: int, bore: float) -> None:
    rf = gear_dims(module, teeth)["root_diameter_mm"] / 2
    if bore < 0 or (bore > 0 and bore >= rf - module):
        raise GearError(
            f"축 구멍 반지름은 {round(rf - module, 3)} mm보다 작아야 합니다 (이뿌리 아래 1 모듈을 남김)"
        )


def gear_solid(p: dict[str, Any]) -> Any:
    """The gear as a prism of face width `height` on the XY plane at `origin`, minus the bore."""
    from OCP.BRepAlgoAPI import BRepAlgoAPI_Cut
    from OCP.BRepBuilderAPI import BRepBuilderAPI_MakeFace, BRepBuilderAPI_MakePolygon
    from OCP.BRepPrimAPI import BRepPrimAPI_MakeCylinder, BRepPrimAPI_MakePrism
    from OCP.gp import gp_Ax2, gp_Dir, gp_Pnt, gp_Vec

    module, teeth, width = float(p["module"]), int(p["teeth"]), float(p["height"])
    bore = float(p.get("bore") or 0.0)
    check_bore(module, teeth, bore)
    ox, oy, oz = (float(v) for v in p.get("origin") or (0, 0, 0))
    turn = math.radians(float(p.get("angle_deg") or 0.0))  # 12/23: phase a mating gear's teeth
    cos_t, sin_t = math.cos(turn), math.sin(turn)
    poly = BRepBuilderAPI_MakePolygon()
    for x, y in gear_profile(module, teeth):
        poly.Add(gp_Pnt(ox + cos_t * x - sin_t * y, oy + sin_t * x + cos_t * y, oz))
    poly.Close()
    face = BRepBuilderAPI_MakeFace(poly.Wire(), True).Face()
    shape = BRepPrimAPI_MakePrism(face, gp_Vec(0, 0, width)).Shape()
    if bore > 0:
        cyl = BRepPrimAPI_MakeCylinder(
            gp_Ax2(gp_Pnt(ox, oy, oz - 1), gp_Dir(0, 0, 1)), bore, width + 2
        )
        shape = BRepAlgoAPI_Cut(shape, cyl.Shape()).Shape()
    return shape
