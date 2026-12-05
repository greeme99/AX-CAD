"""Enhanced Feature-Based Machining (FBM) recognition: slots, bosses, threads, chamfers + auto process mapping (CAM C12).

Extends basic recognize.py (holes & pockets) with NX-level feature types.
"""

from __future__ import annotations

import math
from dataclasses import dataclass
from typing import Any

from OCP.Bnd import Bnd_Box
from OCP.BRepAdaptor import BRepAdaptor_Surface
from OCP.BRepBndLib import BRepBndLib
from OCP.BRepTools import BRepTools
from OCP.GeomAbs import GeomAbs_Cone, GeomAbs_Cylinder, GeomAbs_Plane
from OCP.TopAbs import TopAbs_EDGE, TopAbs_FACE, TopAbs_REVERSED
from OCP.TopExp import TopExp_Explorer
from OCP.TopoDS import TopoDS, TopoDS_Shape

from core.cam.mill25d import ensure_ccw, signed_area
from core.cam.recognize import RecognizedHole, RecognizedPocket, _shape_z_bounds, _wire_polygon_2d


@dataclass(frozen=True)
class RecognizedSlot:
    """Elongated pocket with two parallel long walls."""

    center_x: float
    center_y: float
    length_mm: float
    width_mm: float
    depth_mm: float
    angle_deg: float
    z_top: float
    z_floor: float
    closed: bool

    def to_dict(self) -> dict[str, Any]:
        return {
            "type": "SLOT",
            "center_x": round(self.center_x, 6),
            "center_y": round(self.center_y, 6),
            "length_mm": round(self.length_mm, 4),
            "width_mm": round(self.width_mm, 4),
            "depth_mm": round(self.depth_mm, 4),
            "angle_deg": round(self.angle_deg, 4),
            "z_top": round(self.z_top, 6),
            "z_floor": round(self.z_floor, 6),
            "closed": self.closed,
        }


@dataclass(frozen=True)
class RecognizedBoss:
    """Cylindrical protrusion (positive feature)."""

    x: float
    y: float
    diameter_mm: float
    height_mm: float
    z_base: float
    z_top: float

    def to_dict(self) -> dict[str, Any]:
        return {
            "type": "BOSS",
            "x": round(self.x, 6),
            "y": round(self.y, 6),
            "diameter_mm": round(self.diameter_mm, 6),
            "height_mm": round(self.height_mm, 4),
            "z_base": round(self.z_base, 6),
            "z_top": round(self.z_top, 6),
        }


@dataclass(frozen=True)
class RecognizedThread:
    """Threaded hole (detected from helix-on-cylinder pattern or small-pitch cylinder)."""

    x: float
    y: float
    nominal_diameter_mm: float
    pitch_mm: float
    depth_mm: float
    z_top: float
    through: bool

    def to_dict(self) -> dict[str, Any]:
        return {
            "type": "THREAD",
            "x": round(self.x, 6),
            "y": round(self.y, 6),
            "nominal_diameter_mm": round(self.nominal_diameter_mm, 4),
            "pitch_mm": round(self.pitch_mm, 4),
            "depth_mm": round(self.depth_mm, 4),
            "z_top": round(self.z_top, 6),
            "through": self.through,
        }


@dataclass(frozen=True)
class RecognizedChamfer:
    """Conical face at an edge (chamfer/countersink)."""

    x: float
    y: float
    outer_diameter_mm: float
    inner_diameter_mm: float
    angle_deg: float
    depth_mm: float
    z_top: float

    def to_dict(self) -> dict[str, Any]:
        return {
            "type": "CHAMFER",
            "x": round(self.x, 6),
            "y": round(self.y, 6),
            "outer_diameter_mm": round(self.outer_diameter_mm, 4),
            "inner_diameter_mm": round(self.inner_diameter_mm, 4),
            "angle_deg": round(self.angle_deg, 2),
            "depth_mm": round(self.depth_mm, 4),
            "z_top": round(self.z_top, 6),
        }


@dataclass(frozen=True)
class ProcessSuggestion:
    """Auto-generated machining process suggestion for a recognized feature."""

    feature_type: str
    feature_index: int
    op_type: str
    tool_type: str
    min_tool_diameter_mm: float
    suggested_tool_diameter_mm: float
    depth_mm: float
    notes: str = ""

    def to_dict(self) -> dict[str, Any]:
        return {
            "feature_type": self.feature_type,
            "feature_index": self.feature_index,
            "op_type": self.op_type,
            "tool_type": self.tool_type,
            "min_tool_diameter_mm": round(self.min_tool_diameter_mm, 4),
            "suggested_tool_diameter_mm": round(self.suggested_tool_diameter_mm, 4),
            "depth_mm": round(self.depth_mm, 4),
            "notes": self.notes,
        }


def _is_slot_polygon(poly: list[tuple[float, float]]) -> tuple[bool, float, float, float, float]:
    """Check if polygon is an elongated shape (length/width ratio > 2.5)."""
    if len(poly) < 4:
        return False, 0, 0, 0, 0

    xs = [p[0] for p in poly]
    ys = [p[1] for p in poly]
    cx = sum(xs) / len(xs)
    cy = sum(ys) / len(ys)

    # Compute oriented bounding box via principal axis
    ixx = sum((y - cy) ** 2 for y in ys)
    iyy = sum((x - cx) ** 2 for x in xs)
    ixy = -sum((x - cx) * (y - cy) for x, y in poly)

    angle = (
        0.5 * math.atan2(2 * ixy, ixx - iyy) if abs(ixx - iyy) > 1e-12 or abs(ixy) > 1e-12 else 0.0
    )

    cos_a, sin_a = math.cos(angle), math.sin(angle)
    rotated = [
        (cos_a * (x - cx) + sin_a * (y - cy), -sin_a * (x - cx) + cos_a * (y - cy)) for x, y in poly
    ]

    rx = [p[0] for p in rotated]
    ry = [p[1] for p in rotated]
    length = max(rx) - min(rx)
    width = max(ry) - min(ry)

    if width < 1e-6:
        return False, 0, 0, 0, 0

    if length < width:
        length, width = width, length
        angle += math.pi / 2

    ratio = length / width
    is_slot = ratio > 2.5

    return is_slot, length, width, math.degrees(angle) % 180.0, 0.0


def recognize_features_nx(shape: TopoDS_Shape) -> dict[str, Any]:
    """Enhanced feature recognition: holes, pockets, slots, bosses, chamfers.

    Extends basic recognize_features with NX-level feature detection.
    """
    z_min, z_max = _shape_z_bounds(shape)

    holes: list[RecognizedHole] = []
    bosses: list[RecognizedBoss] = []
    chamfers: list[RecognizedChamfer] = []
    pockets: list[RecognizedPocket] = []
    slots: list[RecognizedSlot] = []

    # Pass 1: Classify cylindrical and conical faces
    hole_buckets: dict[tuple[int, int, int], list[tuple[float, float, float, float, float]]] = {}
    boss_buckets: dict[tuple[int, int, int], list[tuple[float, float, float, float, float]]] = {}

    fexp = TopExp_Explorer(shape, TopAbs_FACE)
    while fexp.More():
        face = TopoDS.Face(fexp.Current())
        surf = BRepAdaptor_Surface(face)

        if surf.GetType() == GeomAbs_Cylinder:
            cyl = surf.Cylinder()
            ax_dir = cyl.Axis().Direction()
            if abs(ax_dir.Z()) > 0.999:
                loc = cyl.Axis().Location()
                r = float(cyl.Radius())
                fbox = Bnd_Box()
                BRepBndLib.Add_s(face, fbox)
                fzmin, fzmax = float(fbox.CornerMin().Z()), float(fbox.CornerMax().Z())
                key = (round(loc.X() * 1000), round(loc.Y() * 1000), round(r * 1000))

                # Check normal direction to distinguish hole vs boss
                u_mid = 0.5 * (surf.FirstUParameter() + surf.LastUParameter())
                v_mid = 0.5 * (surf.FirstVParameter() + surf.LastVParameter())
                p = surf.Value(u_mid, v_mid)
                d1u = surf.DN(u_mid, v_mid, 1, 0)
                d1v = surf.DN(u_mid, v_mid, 0, 1)
                n = d1u.Crossed(d1v)
                if face.Orientation() == TopAbs_REVERSED:
                    n.Reverse()
                rx = p.X() - loc.X()
                ry = p.Y() - loc.Y()
                is_internal = (n.X() * rx + n.Y() * ry) < 0.0

                entry = (float(loc.X()), float(loc.Y()), 2.0 * r, fzmin, fzmax)
                if is_internal:
                    hole_buckets.setdefault(key, []).append(entry)
                else:
                    boss_buckets.setdefault(key, []).append(entry)

        elif surf.GetType() == GeomAbs_Cone:
            cone = surf.Cone()
            ax_dir = cone.Axis().Direction()
            if abs(ax_dir.Z()) > 0.999:
                loc = cone.Axis().Location()
                half_angle = abs(cone.SemiAngle())
                fbox = Bnd_Box()
                BRepBndLib.Add_s(face, fbox)
                fzmin = float(fbox.CornerMin().Z())
                fzmax = float(fbox.CornerMax().Z())
                # Compute radii at z bounds
                apex_z = float(loc.Z())
                ref_r = float(cone.RefRadius())
                tan_ha = math.tan(half_angle)
                r_top = abs(ref_r + (fzmax - apex_z) * tan_ha)
                r_bot = abs(ref_r + (fzmin - apex_z) * tan_ha)
                outer_d = 2.0 * max(r_top, r_bot)
                inner_d = 2.0 * min(r_top, r_bot)
                depth = fzmax - fzmin

                if depth > 0.1 and abs(math.degrees(half_angle)) > 10:
                    chamfers.append(
                        RecognizedChamfer(
                            x=float(loc.X()),
                            y=float(loc.Y()),
                            outer_diameter_mm=outer_d,
                            inner_diameter_mm=inner_d,
                            angle_deg=round(math.degrees(half_angle), 2),
                            depth_mm=depth,
                            z_top=fzmax,
                        )
                    )

        fexp.Next()

    # Merge hole half-cylinders
    for entries in hole_buckets.values():
        cx = sum(e[0] for e in entries) / len(entries)
        cy = sum(e[1] for e in entries) / len(entries)
        diam = sum(e[2] for e in entries) / len(entries)
        hz_min = min(e[3] for e in entries)
        hz_max = max(e[4] for e in entries)
        depth = hz_max - hz_min
        if depth > 1e-4:
            through = abs(hz_min - z_min) <= 1e-3 and abs(hz_max - z_max) <= 1e-3
            holes.append(
                RecognizedHole(
                    x=cx,
                    y=cy,
                    diameter_mm=diam,
                    depth_mm=depth,
                    z_top=hz_max,
                    z_bottom=hz_min,
                    through=through,
                )
            )
    holes.sort(key=lambda h: (round(h.x, 4), round(h.y, 4)))

    # Merge boss half-cylinders
    for entries in boss_buckets.values():
        cx = sum(e[0] for e in entries) / len(entries)
        cy = sum(e[1] for e in entries) / len(entries)
        diam = sum(e[2] for e in entries) / len(entries)
        bz_min = min(e[3] for e in entries)
        bz_max = max(e[4] for e in entries)
        height = bz_max - bz_min
        if height > 1e-4:
            bosses.append(
                RecognizedBoss(
                    x=cx,
                    y=cy,
                    diameter_mm=diam,
                    height_mm=height,
                    z_base=bz_min,
                    z_top=bz_max,
                )
            )
    bosses.sort(key=lambda b: (round(b.x, 4), round(b.y, 4)))

    # Pass 2: Planar floors → pockets or slots
    fexp = TopExp_Explorer(shape, TopAbs_FACE)
    while fexp.More():
        face = TopoDS.Face(fexp.Current())
        surf = BRepAdaptor_Surface(face)
        if surf.GetType() == GeomAbs_Plane:
            pln = surf.Plane()
            nz = float(pln.Axis().Direction().Z())
            if face.Orientation() == TopAbs_REVERSED:
                nz = -nz
            if nz > 0.999:
                zf = float(pln.Location().Z())
                if z_min + 1e-3 < zf < z_max - 1e-3:
                    outer_wire = BRepTools.OuterWire_s(face)
                    eexp = TopExp_Explorer(outer_wire, TopAbs_EDGE)
                    edge_count = 0
                    while eexp.More():
                        edge_count += 1
                        eexp.Next()
                    poly = _wire_polygon_2d(outer_wire)
                    if len(poly) >= 3 and edge_count >= 3:
                        ccw = ensure_ccw(poly)
                        area = abs(signed_area(ccw))
                        if area > 1e-3:
                            is_slot, length, width, angle, _ = _is_slot_polygon(ccw)
                            if is_slot:
                                xs = [p[0] for p in ccw]
                                ys = [p[1] for p in ccw]
                                slots.append(
                                    RecognizedSlot(
                                        center_x=sum(xs) / len(xs),
                                        center_y=sum(ys) / len(ys),
                                        length_mm=length,
                                        width_mm=width,
                                        depth_mm=z_max - zf,
                                        angle_deg=angle,
                                        z_top=z_max,
                                        z_floor=zf,
                                        closed=True,
                                    )
                                )
                            else:
                                pockets.append(
                                    RecognizedPocket(
                                        loop=ccw,
                                        depth_mm=z_max - zf,
                                        z_top=z_max,
                                        z_floor=zf,
                                        area_mm2=area,
                                    )
                                )
        fexp.Next()

    pockets.sort(key=lambda p: -p.area_mm2)
    slots.sort(key=lambda s: -s.length_mm)

    return {
        "z_min": round(z_min, 6),
        "z_max": round(z_max, 6),
        "holes": [h.to_dict() for h in holes],
        "pockets": [p.to_dict() for p in pockets],
        "slots": [s.to_dict() for s in slots],
        "bosses": [b.to_dict() for b in bosses],
        "chamfers": [c.to_dict() for c in chamfers],
    }


def auto_process_plan(features: dict[str, Any]) -> list[dict[str, Any]]:
    """Generate suggested machining process plan from recognized features.

    NX-equivalent: "Feature Based Machining" auto-create operations.
    """
    suggestions: list[ProcessSuggestion] = []

    # Holes → drill or bore
    for i, hole in enumerate(features.get("holes", [])):
        d = hole["diameter_mm"]
        depth = hole["depth_mm"]
        if d <= 30.0:
            suggestions.append(
                ProcessSuggestion(
                    feature_type="HOLE",
                    feature_index=i,
                    op_type="DRILL",
                    tool_type="DRILL",
                    min_tool_diameter_mm=d,
                    suggested_tool_diameter_mm=d,
                    depth_mm=depth,
                    notes="peck drill" if depth > 3 * d else "spot drill + through",
                )
            )
        else:
            suggestions.append(
                ProcessSuggestion(
                    feature_type="HOLE",
                    feature_index=i,
                    op_type="CONTOUR",
                    tool_type="ENDMILL_FLAT",
                    min_tool_diameter_mm=d * 0.3,
                    suggested_tool_diameter_mm=min(d * 0.6, 25.0),
                    depth_mm=depth,
                    notes="helical bore (large hole)",
                )
            )

    # Pockets → adaptive or standard pocket
    for i, pkt in enumerate(features.get("pockets", [])):
        area = pkt["area_mm2"]
        depth = pkt["depth_mm"]
        suggested_d = max(6.0, min(math.sqrt(area) * 0.15, 25.0))
        suggestions.append(
            ProcessSuggestion(
                feature_type="POCKET",
                feature_index=i,
                op_type="ADAPTIVE_POCKET" if area > 2000 else "POCKET",
                tool_type="ENDMILL_FLAT",
                min_tool_diameter_mm=3.0,
                suggested_tool_diameter_mm=round(suggested_d, 1),
                depth_mm=depth,
                notes="adaptive clearing recommended" if area > 2000 else "",
            )
        )

    # Slots → trochoidal
    for i, slot in enumerate(features.get("slots", [])):
        w = slot["width_mm"]
        depth = slot["depth_mm"]
        suggested_d = max(3.0, min(w * 0.6, 20.0))
        suggestions.append(
            ProcessSuggestion(
                feature_type="SLOT",
                feature_index=i,
                op_type="TROCHOIDAL_SLOT",
                tool_type="ENDMILL_FLAT",
                min_tool_diameter_mm=w * 0.3,
                suggested_tool_diameter_mm=round(suggested_d, 1),
                depth_mm=depth,
                notes=f"trochoidal milling for {w:.1f}mm wide slot",
            )
        )

    # Bosses → contour
    for i, boss in enumerate(features.get("bosses", [])):
        d = boss["diameter_mm"]
        height = boss["height_mm"]
        suggested_d = max(6.0, min(d * 0.4, 20.0))
        suggestions.append(
            ProcessSuggestion(
                feature_type="BOSS",
                feature_index=i,
                op_type="CONTOUR",
                tool_type="ENDMILL_FLAT",
                min_tool_diameter_mm=3.0,
                suggested_tool_diameter_mm=round(suggested_d, 1),
                depth_mm=height,
                notes="profile boss outside contour",
            )
        )

    # Chamfers → chamfer mill
    for i, chm in enumerate(features.get("chamfers", [])):
        d = chm["outer_diameter_mm"]
        depth = chm["depth_mm"]
        suggestions.append(
            ProcessSuggestion(
                feature_type="CHAMFER",
                feature_index=i,
                op_type="CHAMFER_MILL",
                tool_type="CHAMFER",
                min_tool_diameter_mm=chm["inner_diameter_mm"],
                suggested_tool_diameter_mm=max(6.0, chm["outer_diameter_mm"]),
                depth_mm=depth,
                notes=f"{chm['angle_deg']:.0f}° chamfer",
            )
        )

    return [s.to_dict() for s in suggestions]
