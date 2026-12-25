"""CAM C10: G-Code Reverse-Parser & Machine Limit / Stock Verifier.

Parses Fanuc / Siemens 840D / Heidenhain TNC / Lathe NC programs back into motion segments,
validates machine travel envelopes, spindle/feed ceilings, modal consistency, and optionally
runs Dexel stock-removal verification against the parsed toolpath.
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field
from typing import Any, Literal

from core.cam.mill25d import ToolpathSegment
from core.cam.stock_sim import simulate_stock_removal

_WORD_RE = re.compile(r"([A-Z])([-+]?\d+(?:\.\d+)?)")
_HH_BLOCK_NO_RE = re.compile(r"^\d+\s+")
_PAREN_COMMENT_RE = re.compile(r"\([^)]*\)")
_DRILL_CYCLES = {73.0, 81.0, 82.0, 83.0, 85.0, 86.0, 89.0}
_CYCLE_KINDS: tuple[Literal["RAPID", "PLUNGE"], ...] = ("RAPID", "RAPID", "PLUNGE", "RAPID")


@dataclass(frozen=True)
class MachineLimits:
    x_min: float = -500.0
    x_max: float = 500.0
    y_min: float = -400.0
    y_max: float = 400.0
    z_min: float = -300.0
    z_max: float = 300.0
    a_min: float = -120.0
    a_max: float = 120.0
    max_rpm: int = 24000
    max_feed_mm_min: float = 15000.0


@dataclass
class GCodeVerifyResult:
    ok: bool
    line_count: int
    segment_count: int
    errors: list[str] = field(default_factory=list)
    warnings: list[str] = field(default_factory=list)
    min_xyz: tuple[float, float, float] = (0.0, 0.0, 0.0)
    max_xyz: tuple[float, float, float] = (0.0, 0.0, 0.0)
    max_rpm_seen: float = 0.0
    max_feed_seen: float = 0.0
    rtcp_active_blocks: int = 0
    stock_sim: dict[str, Any] | None = None

    def to_dict(self) -> dict[str, Any]:
        return {
            "ok": self.ok,
            "line_count": self.line_count,
            "segment_count": self.segment_count,
            "errors": self.errors,
            "warnings": self.warnings,
            "min_xyz": [round(v, 4) for v in self.min_xyz],
            "max_xyz": [round(v, 4) for v in self.max_xyz],
            "max_rpm_seen": self.max_rpm_seen,
            "max_feed_seen": self.max_feed_seen,
            "rtcp_active_blocks": self.rtcp_active_blocks,
            "stock_sim": self.stock_sim,
        }


def _strip_comments(line: str) -> str:
    # Remove (...) and ;... comments; fast-path lines without comment delimiters
    s = _PAREN_COMMENT_RE.sub("", line) if "(" in line else line
    if ";" in s:
        s = s.split(";", 1)[0]
    return s.strip().upper()


def verify_gcode(
    gcode: str,
    *,
    limits: MachineLimits | None = None,
    blank_bbox: tuple[float, float, float, float, float, float] | None = None,
    tool_diameter_mm: float = 10.0,
    grid_step_mm: float = 2.0,
) -> GCodeVerifyResult:
    """Parse G-code program, verify machine limits & modal state, and optionally verify stock."""
    lim = limits or MachineLimits()
    if blank_bbox is None:
        from core.cam.fast_bridge import verify_gcode_fast

        fast = verify_gcode_fast(
            gcode,
            (
                lim.x_min,
                lim.x_max,
                lim.y_min,
                lim.y_max,
                lim.z_min,
                lim.z_max,
                lim.a_min,
                lim.a_max,
                float(lim.max_rpm),
                lim.max_feed_mm_min,
            ),
        )
        if fast is not None:
            line_count, seg_count, rtcp_blocks, min_xyz, max_xyz, max_rpm, max_feed = fast
            return GCodeVerifyResult(
                ok=True,
                line_count=line_count,
                segment_count=seg_count,
                min_xyz=min_xyz,
                max_xyz=max_xyz,
                max_rpm_seen=max_rpm,
                max_feed_seen=max_feed,
                rtcp_active_blocks=rtcp_blocks,
            )
    lines = gcode.splitlines()
    errors: list[str] = []
    warnings: list[str] = []
    need_segs = blank_bbox is not None
    segs: list[ToolpathSegment] = []
    segment_count = 0

    motion_mode: Literal["RAPID", "CUT", "PLUNGE", "ARC_CW", "ARC_CCW"] = "RAPID"
    abs_mode = True
    spindle_on = False
    rtcp_on = False
    rtcp_blocks = 0

    cx = cy = cz = ca = 0.0
    # Where the tool starts is unknown until a block has named X, Y and Z: moves before that are not
    # swept through the stock, or the first approach from an assumed 0,0,0 reads as a rapid collision.
    known_x = known_y = known_z = False
    # Fanuc canned drilling cycles (G73/G81-G89 ... G80): Z is the hole bottom and R the approach
    # plane, not a position, so each X/Y block is a rapid in, a feed to Z and a rapid back out.
    cycle_on = False
    cycle_z = cycle_r = 0.0
    return_initial = True
    feed = 0.0
    max_rpm_seen = 0.0
    max_feed_seen = 0.0

    has_bounds = False
    min_x = min_y = min_z = 0.0
    max_x = max_y = max_z = 0.0

    for lineno, raw in enumerate(lines, start=1):
        clean = _strip_comments(raw)
        if not clean or clean == "%" or (clean[0] == "O" and len(clean.split()) == 1):
            continue

        if "TRAORI" in clean or "G43.4" in clean or "M128" in clean:
            rtcp_on = True
        if "TRAFOOF" in clean or "G49" in clean or "M129" in clean:
            rtcp_on = False

        # Heidenhain TNC numbers every block ("5 L X.. FMAX"): drop the number before reading the block
        if clean[0].isdigit():
            clean = _HH_BLOCK_NO_RE.sub("", clean)

        # Heidenhain L-block support
        if clean.startswith("L "):
            motion_mode = "RAPID" if "FMAX" in clean else "CUT"

        has_x = has_y = has_z = has_a = has_r = has_s = has_f = has_c = False
        vx = vy = vz = va = vr = vs = vf = 0.0
        for m in _WORD_RE.finditer(clean):
            k = m.group(1)
            val = float(m.group(2))
            if k == "X":
                has_x = True
                vx = val
            elif k == "Y":
                has_y = True
                vy = val
            elif k == "Z":
                has_z = True
                vz = val
            elif k == "A":
                has_a = True
                va = val
            elif k == "C":
                has_c = True
            elif k == "R":
                has_r = True
                vr = val
            elif k == "F":
                has_f = True
                vf = val
            elif k == "S":
                has_s = True
                vs = val
            elif k == "G":
                gi = round(val, 1)
                if gi == 0.0:
                    motion_mode = "RAPID"
                elif gi == 1.0:
                    motion_mode = "CUT"
                elif gi == 2.0:
                    motion_mode = "ARC_CW"
                elif gi == 3.0:
                    motion_mode = "ARC_CCW"
                elif gi in _DRILL_CYCLES:
                    cycle_on = True
                elif gi == 80.0:
                    cycle_on = False
                elif gi == 98.0:
                    return_initial = True
                elif gi == 99.0:
                    return_initial = False
                elif gi == 90.0:
                    abs_mode = True
                elif gi == 91.0:
                    abs_mode = False
            elif k == "M":
                mi = round(val)
                if mi in (3, 4):
                    spindle_on = True
                elif mi == 5:
                    spindle_on = False

        if has_s:
            max_rpm_seen = max(max_rpm_seen, vs)
            if vs > lim.max_rpm:
                errors.append(f"Line {lineno}: spindle RPM {vs:.0f} exceeds max {lim.max_rpm}")

        if has_f:
            feed = vf
            max_feed_seen = max(max_feed_seen, feed)
            if feed > lim.max_feed_mm_min:
                errors.append(
                    f"Line {lineno}: feed {feed:.1f} exceeds max {lim.max_feed_mm_min:.1f}"
                )

        if cycle_on:
            if has_z:
                cycle_z = vz
            if has_r:
                cycle_r = vr
        has_axis = has_x or has_y or has_z or has_a or has_c
        if cycle_on and has_axis and abs_mode:
            hx = vx if has_x else cx
            hy = vy if has_y else cy
            for label, v in (("X", hx), ("Y", hy), ("Z", cycle_z), ("Z", cycle_r)):
                lo, hi = (
                    (lim.x_min, lim.x_max)
                    if label == "X"
                    else (lim.y_min, lim.y_max)
                    if label == "Y"
                    else (lim.z_min, lim.z_max)
                )
                if not (lo <= v <= hi):
                    errors.append(f"Line {lineno}: {label}={v:.3f} outside [{lo}, {hi}]")
            if not spindle_on:
                warnings.append(f"Line {lineno}: drilling cycle while spindle is OFF")
            if feed <= 0.0:
                warnings.append(f"Line {lineno}: drilling cycle with F=0")
            # an unknown start height is taken as the R plane; an unknown start X/Y as the hole itself
            z0 = cz if known_z else cycle_r
            back = z0 if return_initial else cycle_r
            pts = [(hx, hy, z0), (hx, hy, cycle_r), (hx, hy, cycle_z), (hx, hy, back)]
            if known_x and known_y:
                pts.insert(0, (cx, cy, z0))
            kinds = _CYCLE_KINDS[-(len(pts) - 1) :]
            for kind, a, b in zip(kinds, pts[:-1], pts[1:], strict=True):
                if a != b:
                    segment_count += 1
                    if need_segs:
                        segs.append(
                            ToolpathSegment(
                                kind=kind, start=a, end=b, feed=feed if kind != "RAPID" else None
                            )
                        )
            known_x = known_y = known_z = True
            cx, cy, cz = hx, hy, back
            if not has_bounds:
                min_x = max_x = cx
                min_y = max_y = cy
                min_z = min(cycle_z, cz)
                max_z = max(cycle_z, cz)
                has_bounds = True
            else:
                if cx < min_x:
                    min_x = cx
                elif cx > max_x:
                    max_x = cx
                if cy < min_y:
                    min_y = cy
                elif cy > max_y:
                    max_y = cy
                zlo = min(cz, cycle_z)
                zhi = max(cz, cycle_z)
                min_z = min(min_z, zlo)
                max_z = max(max_z, zhi)
            continue
        if has_axis:
            nx = (vx if abs_mode else cx + vx) if has_x else cx
            ny = (vy if abs_mode else cy + vy) if has_y else cy
            nz = (vz if abs_mode else cz + vz) if has_z else cz
            na = (va if abs_mode else ca + va) if has_a else ca

            if not (lim.x_min <= nx <= lim.x_max):
                errors.append(f"Line {lineno}: X={nx:.3f} outside [{lim.x_min}, {lim.x_max}]")
            if not (lim.y_min <= ny <= lim.y_max):
                errors.append(f"Line {lineno}: Y={ny:.3f} outside [{lim.y_min}, {lim.y_max}]")
            if not (lim.z_min <= nz <= lim.z_max):
                errors.append(f"Line {lineno}: Z={nz:.3f} outside [{lim.z_min}, {lim.z_max}]")
            if not (lim.a_min <= na <= lim.a_max):
                errors.append(f"Line {lineno}: A={na:.3f} outside [{lim.a_min}, {lim.a_max}]")

            if motion_mode != "RAPID" and not spindle_on:
                warnings.append(f"Line {lineno}: cutting move while spindle is OFF")
            if motion_mode != "RAPID" and feed <= 0.0:
                warnings.append(f"Line {lineno}: cutting move with F=0")

            start_known = known_x and known_y and known_z
            if abs_mode:
                if has_x:
                    known_x = True
                if has_y:
                    known_y = True
                if has_z:
                    known_z = True
            if start_known and (nx != cx or ny != cy or nz != cz):
                segment_count += 1
                if need_segs:
                    segs.append(
                        ToolpathSegment(
                            kind=motion_mode,
                            start=(cx, cy, cz),
                            end=(nx, ny, nz),
                            feed=feed if motion_mode != "RAPID" else None,
                        )
                    )
            if rtcp_on:
                rtcp_blocks += 1

            cx, cy, cz, ca = nx, ny, nz, na
            if not has_bounds:
                min_x = max_x = cx
                min_y = max_y = cy
                min_z = max_z = cz
                has_bounds = True
            else:
                if cx < min_x:
                    min_x = cx
                elif cx > max_x:
                    max_x = cx
                if cy < min_y:
                    min_y = cy
                elif cy > max_y:
                    max_y = cy
                if cz < min_z:
                    min_z = cz
                elif cz > max_z:
                    max_z = cz

    min_xyz = (min_x, min_y, min_z) if has_bounds else (0.0, 0.0, 0.0)
    max_xyz = (max_x, max_y, max_z) if has_bounds else (0.0, 0.0, 0.0)

    stock_dict: dict[str, Any] | None = None
    if blank_bbox is not None and segs:
        sim = simulate_stock_removal(
            segs,
            tool_diameter_mm=tool_diameter_mm,
            blank_bbox=blank_bbox,
            grid_step_mm=grid_step_mm,
        )
        stock_dict = sim.to_dict()
        if sim.rapid_collision_count > 0:
            errors.append(
                f"Stock verification detected {sim.rapid_collision_count} rapid collision(s)"
            )

    return GCodeVerifyResult(
        ok=len(errors) == 0,
        line_count=len(lines),
        segment_count=segment_count,
        errors=errors,
        warnings=warnings,
        min_xyz=min_xyz,
        max_xyz=max_xyz,
        max_rpm_seen=max_rpm_seen,
        max_feed_seen=max_feed_seen,
        rtcp_active_blocks=rtcp_blocks,
        stock_sim=stock_dict,
    )
