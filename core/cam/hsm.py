"""HSM (High-Speed Machining) toolpath strategies: trochoidal, adaptive clearing, spiral pocket, thread milling (CAM C11)."""

from __future__ import annotations

import math
from typing import Literal

from core.cam.mill25d import (
    Point2D,
    Point3D,
    ToolpathResult,
    ToolpathSegment,
    _append_seg,
    _clean_loop,
    _finalize,
    _z_levels,
    ensure_ccw,
    offset_polygon,
    point_in_polygon,
)
from core.cam.tools import CamError, CamTool, check_finite

MAX_TROCHOID_STEPS = 200_000


def _engagement_angle(ae: float, r: float) -> float:
    """Radial engagement angle (radians) for stepover ae and tool radius r."""
    if ae >= 2 * r:
        return math.pi
    ratio = 1.0 - ae / r
    return math.acos(max(-1.0, min(1.0, ratio)))


def trochoidal_slot(
    start: Point2D,
    end: Point2D,
    tool: CamTool,
    slot_width: float,
    depth: float,
    stepdown: float | None = None,
    *,
    max_engagement_deg: float = 60.0,
    safe_z: float = 20.0,
    top_z: float = 0.0,
) -> ToolpathResult:
    """Trochoidal milling along a linear slot: circular arcs advance along the slot axis.

    Maintains constant radial engagement by limiting arc radius.
    NX-equivalent: "Trochoidal" in Adaptive Milling.
    """
    sw = check_finite(slot_width, "slot_width", positive=True)
    d = check_finite(depth, "depth", positive=True)
    me = check_finite(max_engagement_deg, "max_engagement_deg", positive=True)
    if me > 180.0:
        raise CamError("CAM_INVALID_PARAM", "max_engagement_deg must be <= 180")

    r_tool = tool.radius_mm
    if sw <= tool.diameter_mm:
        raise CamError("CAM_TOOL_TOO_LARGE", "slot width must exceed tool diameter for trochoidal")

    max_ae = r_tool * (1.0 - math.cos(math.radians(me)))
    r_arc = min((sw - tool.diameter_mm) / 2.0, max_ae)
    if r_arc < 0.01:
        raise CamError("CAM_TOOL_TOO_LARGE", "effective trochoidal arc radius too small")

    dx = end[0] - start[0]
    dy = end[1] - start[1]
    slot_len = math.hypot(dx, dy)
    if slot_len < 1e-6:
        raise CamError("CAM_INVALID_PARAM", "slot start and end must be distinct")

    advance_per_circle = r_arc * 0.5
    n_circles = max(1, math.ceil(slot_len / advance_per_circle))
    if n_circles > MAX_TROCHOID_STEPS:
        raise CamError("CAM_LIMIT_EXCEEDED", f"trochoidal circles ({n_circles}) exceed limit")

    sd = tool.stepdown_mm if stepdown is None else stepdown
    sz = check_finite(safe_z, "safe_z")
    levels = _z_levels(d, sd, top_z)

    segments: list[ToolpathSegment] = []
    cur: Point3D = (0.0, 0.0, sz)

    for z in levels:
        cx0, cy0 = start[0], start[1]
        _append_seg(segments, ToolpathSegment("RAPID", cur, (cx0, cy0, sz)))
        _append_seg(
            segments,
            ToolpathSegment("PLUNGE", (cx0, cy0, sz), (cx0, cy0, z), feed=tool.feed_z_mm_min),
        )
        cur = (cx0, cy0, z)

        for ci in range(n_circles):
            t_param = min((ci + 1) * advance_per_circle / slot_len, 1.0)
            cx = start[0] + t_param * dx
            cy = start[1] + t_param * dy

            n_arc_pts = 16
            for ai in range(n_arc_pts):
                a0 = 2.0 * math.pi * ai / n_arc_pts
                a1 = 2.0 * math.pi * (ai + 1) / n_arc_pts
                px0 = cx + r_arc * math.cos(a0)
                py0 = cy + r_arc * math.sin(a0)
                px1 = cx + r_arc * math.cos(a1)
                py1 = cy + r_arc * math.sin(a1)
                _append_seg(
                    segments,
                    ToolpathSegment(
                        "ARC_CCW",
                        (px0, py0, z),
                        (px1, py1, z),
                        center=(cx, cy),
                        feed=tool.feed_xy_mm_min,
                    ),
                )

            cur = (cx + r_arc, cy, z)

        _append_seg(segments, ToolpathSegment("RAPID", cur, (cur[0], cur[1], sz)))
        cur = (cur[0], cur[1], sz)

    return _finalize(segments, tool, len(levels))


def adaptive_clearing(
    outer: list[Point2D],
    islands: list[list[Point2D]] | None,
    tool: CamTool,
    depth: float,
    stepdown: float | None = None,
    *,
    max_engagement_deg: float = 60.0,
    safe_z: float = 20.0,
    top_z: float = 0.0,
) -> ToolpathResult:
    """Adaptive clearing with controlled engagement angle.

    Uses contour-parallel offset rings like standard pocket but limits stepover
    so radial engagement never exceeds max_engagement_deg.
    NX-equivalent: "Adaptive Milling" / Mastercam "Dynamic Motion".
    """
    me = check_finite(max_engagement_deg, "max_engagement_deg", positive=True)
    if me > 180.0:
        raise CamError("CAM_INVALID_PARAM", "max_engagement_deg must be <= 180")

    max_ae = tool.radius_mm * (1.0 - math.cos(math.radians(me)))
    effective_stepover = min(max_ae, tool.diameter_mm * tool.stepover_ratio)
    effective_so_ratio = effective_stepover / tool.diameter_mm

    sd = tool.stepdown_mm if stepdown is None else stepdown
    sz = check_finite(safe_z, "safe_z")
    levels = _z_levels(depth, sd, top_z)
    clean_outer = ensure_ccw(_clean_loop(outer))
    clean_islands = [ensure_ccw(_clean_loop(isl)) for isl in (islands or [])]

    step_mm = tool.diameter_mm * effective_so_ratio
    rings: list[list[Point2D]] = []
    offset_dist = tool.radius_mm
    for _ in range(2000):
        ring = offset_polygon(clean_outer, -offset_dist)
        if ring is None:
            break
        rings.append(ring)
        offset_dist += step_mm

    if not rings:
        raise CamError("CAM_TOOL_TOO_LARGE", "tool diameter exceeds pocket boundary for adaptive")

    island_keepouts: list[list[Point2D]] = []
    for isl in clean_islands:
        keepout = offset_polygon(isl, tool.radius_mm)
        if keepout is not None:
            island_keepouts.append(keepout)

    segments: list[ToolpathSegment] = []
    cur: Point3D = (0.0, 0.0, sz)

    for z in levels:
        first_pt = rings[0][0]
        _append_seg(segments, ToolpathSegment("RAPID", cur, (first_pt[0], first_pt[1], sz)))
        _append_seg(
            segments,
            ToolpathSegment(
                "PLUNGE",
                (first_pt[0], first_pt[1], sz),
                (first_pt[0], first_pt[1], z),
                feed=tool.feed_z_mm_min,
            ),
        )

        for ring in rings:
            filtered: list[Point2D] = []
            for pt in ring:
                inside_island = any(point_in_polygon(pt, ko) for ko in island_keepouts)
                if not inside_island:
                    filtered.append(pt)
            if not filtered:
                continue

            for i in range(len(filtered)):
                a = filtered[i]
                b = filtered[(i + 1) % len(filtered)]
                _append_seg(
                    segments,
                    ToolpathSegment(
                        "CUT",
                        (a[0], a[1], z),
                        (b[0], b[1], z),
                        feed=tool.feed_xy_mm_min,
                    ),
                )

        last = segments[-1].end if segments else (first_pt[0], first_pt[1], z)
        _append_seg(segments, ToolpathSegment("RAPID", last, (last[0], last[1], sz)))
        cur = (last[0], last[1], sz)

    return _finalize(segments, tool, len(levels))


def spiral_pocket(
    outer: list[Point2D],
    tool: CamTool,
    depth: float,
    stepdown: float | None = None,
    stepover: float | None = None,
    *,
    safe_z: float = 20.0,
    top_z: float = 0.0,
) -> ToolpathResult:
    """Archimedean spiral pocket clearing from center outward.

    Provides smooth, continuous engagement with no retracts between rings.
    NX-equivalent: "Spiral" pocket strategy.
    """
    sd = tool.stepdown_mm if stepdown is None else stepdown
    so_ratio = tool.stepover_ratio if stepover is None else stepover
    check_finite(so_ratio, "stepover", positive=True)
    sz = check_finite(safe_z, "safe_z")
    levels = _z_levels(depth, sd, top_z)
    clean = ensure_ccw(_clean_loop(outer))

    step_mm = tool.diameter_mm * so_ratio

    xs = [p[0] for p in clean]
    ys = [p[1] for p in clean]
    cx = sum(xs) / len(xs)
    cy = sum(ys) / len(ys)

    max_r = max(math.hypot(p[0] - cx, p[1] - cy) for p in clean) - tool.radius_mm
    if max_r <= 0:
        raise CamError("CAM_TOOL_TOO_LARGE", "tool too large for spiral pocket")

    n_revs = max(1, math.ceil(max_r / step_mm))
    pts_per_rev = 36
    total_pts = n_revs * pts_per_rev

    segments: list[ToolpathSegment] = []
    cur: Point3D = (0.0, 0.0, sz)

    for z in levels:
        _append_seg(segments, ToolpathSegment("RAPID", cur, (cx, cy, sz)))
        _append_seg(
            segments,
            ToolpathSegment(
                "PLUNGE",
                (cx, cy, sz),
                (cx, cy, z),
                feed=tool.feed_z_mm_min,
            ),
        )

        prev = (cx, cy, z)
        for i in range(1, total_pts + 1):
            t = i / total_pts
            r = max_r * t
            angle = 2.0 * math.pi * n_revs * t
            px = cx + r * math.cos(angle)
            py = cy + r * math.sin(angle)
            if point_in_polygon((px, py), clean):
                pt = (px, py, z)
                _append_seg(segments, ToolpathSegment("CUT", prev, pt, feed=tool.feed_xy_mm_min))
                prev = pt

        _append_seg(segments, ToolpathSegment("RAPID", prev, (prev[0], prev[1], sz)))
        cur = (prev[0], prev[1], sz)

    return _finalize(segments, tool, len(levels))


def thread_mill(
    center: Point2D,
    tool: CamTool,
    *,
    major_diameter_mm: float,
    pitch_mm: float,
    depth_mm: float,
    thread_type: Literal["EXTERNAL", "INTERNAL"] = "INTERNAL",
    safe_z: float = 20.0,
    top_z: float = 0.0,
) -> ToolpathResult:
    """Single-point thread milling via helical interpolation.

    NX-equivalent: "Thread Milling" operation.
    """
    md = check_finite(major_diameter_mm, "major_diameter_mm", positive=True)
    p = check_finite(pitch_mm, "pitch_mm", positive=True)
    d = check_finite(depth_mm, "depth_mm", positive=True)
    sz = check_finite(safe_z, "safe_z")

    if thread_type == "INTERNAL":
        r_helix = (md - tool.diameter_mm) / 2.0
    else:
        r_helix = (md + tool.diameter_mm) / 2.0

    if r_helix <= 0:
        raise CamError(
            "CAM_TOOL_TOO_LARGE", "tool diameter incompatible with thread major diameter"
        )

    n_threads = math.ceil(d / p)
    pts_per_thread = 36
    total_pts = n_threads * pts_per_thread

    segments: list[ToolpathSegment] = []
    cx, cy = center

    _append_seg(segments, ToolpathSegment("RAPID", (0, 0, sz), (cx, cy, sz)))
    entry_x = cx + r_helix
    _append_seg(segments, ToolpathSegment("RAPID", (cx, cy, sz), (entry_x, cy, sz)))
    _append_seg(
        segments,
        ToolpathSegment(
            "PLUNGE",
            (entry_x, cy, sz),
            (entry_x, cy, top_z),
            feed=tool.feed_z_mm_min,
        ),
    )

    # Arc entry to thread radius
    _append_seg(
        segments,
        ToolpathSegment(
            "ARC_CCW",
            (entry_x, cy, top_z),
            (entry_x, cy, top_z),
            center=(cx, cy),
            feed=tool.feed_xy_mm_min * 0.5,
        ),
    )

    prev = (entry_x, cy, top_z)
    for i in range(1, total_pts + 1):
        t = i / total_pts
        angle = 2.0 * math.pi * t * n_threads
        z = top_z - d * t
        px = cx + r_helix * math.cos(angle)
        py = cy + r_helix * math.sin(angle)
        _append_seg(segments, ToolpathSegment("CUT", prev, (px, py, z), feed=tool.feed_xy_mm_min))
        prev = (px, py, z)

    _append_seg(segments, ToolpathSegment("RAPID", prev, (cx, cy, prev[2])))
    _append_seg(segments, ToolpathSegment("RAPID", (cx, cy, prev[2]), (cx, cy, sz)))

    dummy_tool = tool
    return _finalize(segments, dummy_tool, n_threads)
