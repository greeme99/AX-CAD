"""Tool life, chip load, MRR-based feed optimization & machine profiles (CAM C14)."""

from __future__ import annotations

import math
from dataclasses import dataclass, field
from typing import Any, Literal

from core.cam.tools import CamTool, check_finite

# --- Taylor Tool Life Model ---


@dataclass(frozen=True)
class TaylorParams:
    """Taylor tool life: V * T^n = C, where V = cutting speed (m/min), T = life (min)."""

    n: float = 0.25
    C: float = 200.0
    min_life_min: float = 15.0

    def life_minutes(self, cutting_speed_m_min: float) -> float:
        v = check_finite(cutting_speed_m_min, "cutting_speed", positive=True)
        if v >= self.C:
            return self.min_life_min
        return max(self.min_life_min, (self.C / v) ** (1.0 / self.n))

    def max_speed_for_life(self, target_life_min: float) -> float:
        t = check_finite(target_life_min, "target_life_min", positive=True)
        return self.C / (t**self.n)


TAYLOR_DEFAULTS: dict[str, TaylorParams] = {
    "STEEL": TaylorParams(n=0.25, C=200.0),
    "STAINLESS": TaylorParams(n=0.20, C=120.0),
    "ALUMINUM": TaylorParams(n=0.35, C=600.0),
    "CAST_IRON": TaylorParams(n=0.28, C=250.0),
    "TITANIUM": TaylorParams(n=0.15, C=60.0),
    "INCONEL": TaylorParams(n=0.12, C=40.0),
}


def cutting_speed(diameter_mm: float, rpm: int) -> float:
    """V = pi * D * N / 1000 (m/min)."""
    return math.pi * diameter_mm * rpm / 1000.0


def rpm_from_speed(diameter_mm: float, speed_m_min: float) -> int:
    """N = 1000 * V / (pi * D)."""
    return max(1, round(1000.0 * speed_m_min / (math.pi * diameter_mm)))


# --- Chip Load & MRR ---


@dataclass(frozen=True)
class ChipLoadResult:
    fz_mm: float
    chip_thinning_factor: float
    effective_fz_mm: float
    mrr_cm3_min: float
    engagement_angle_deg: float
    tool_life_min: float | None


def chip_load_analysis(
    tool: CamTool,
    *,
    stepover_mm: float | None = None,
    stepdown_mm: float | None = None,
    material_group: str | None = None,
) -> ChipLoadResult:
    """Compute chip load, chip thinning factor, MRR, and estimated tool life."""
    ae = stepover_mm if stepover_mm is not None else tool.diameter_mm * tool.stepover_ratio
    ap = stepdown_mm if stepdown_mm is not None else tool.stepdown_mm
    ae = check_finite(ae, "stepover_mm", positive=True)
    ap = check_finite(ap, "stepdown_mm", positive=True)

    fz = tool.feed_xy_mm_min / (tool.spindle_rpm * tool.flutes)
    r = tool.radius_mm

    eng_angle = _engagement_angle(ae, r)
    eng_deg = math.degrees(eng_angle)

    # Chip thinning: effective fz when ae < D (Sandvik formula)
    if ae < tool.diameter_mm:
        hm_factor = math.sin(eng_angle)
        ctf = 1.0 / max(hm_factor, 0.1)
    else:
        ctf = 1.0

    effective_fz = fz * ctf
    mrr = ae * ap * tool.feed_xy_mm_min / 1000.0

    mat = material_group or tool.material_group
    taylor = TAYLOR_DEFAULTS.get(mat)
    life = None
    if taylor:
        vc = cutting_speed(tool.diameter_mm, tool.spindle_rpm)
        life = taylor.life_minutes(vc)

    return ChipLoadResult(
        fz_mm=round(fz, 6),
        chip_thinning_factor=round(ctf, 4),
        effective_fz_mm=round(effective_fz, 6),
        mrr_cm3_min=round(mrr, 4),
        engagement_angle_deg=round(eng_deg, 2),
        tool_life_min=round(life, 1) if life else None,
    )


def _engagement_angle(ae: float, r: float) -> float:
    if ae >= 2 * r:
        return math.pi
    ratio = 1.0 - ae / r
    return math.acos(max(-1.0, min(1.0, ratio)))


# --- Feed Optimization ---


@dataclass(frozen=True)
class OptimizedParams:
    original_feed_mm_min: float
    optimized_feed_mm_min: float
    original_rpm: int
    optimized_rpm: int
    target_fz_mm: float
    actual_fz_mm: float
    tool_life_min: float | None
    mrr_cm3_min: float


def optimize_feed(
    tool: CamTool,
    *,
    stepover_mm: float | None = None,
    stepdown_mm: float | None = None,
    target_fz_mm: float | None = None,
    max_engagement_deg: float = 90.0,
    target_life_min: float = 30.0,
    material_group: str | None = None,
) -> OptimizedParams:
    """Optimize feed rate and RPM for target chip load, engagement, and tool life.

    NX-equivalent: "Optimize Cut Conditions" / feed-rate optimization.
    """
    ae = stepover_mm if stepover_mm is not None else tool.diameter_mm * tool.stepover_ratio
    ap = stepdown_mm if stepdown_mm is not None else tool.stepdown_mm
    r = tool.radius_mm

    eng = _engagement_angle(ae, r)
    eng_deg = math.degrees(eng)
    max_eng = check_finite(max_engagement_deg, "max_engagement_deg", positive=True)

    # Adjust stepover if engagement too high
    if eng_deg > max_eng:
        ae = r * (1.0 - math.cos(math.radians(max_eng)))

    mat = material_group or tool.material_group
    taylor = TAYLOR_DEFAULTS.get(mat, TaylorParams())

    # Find max cutting speed for target life
    max_vc = taylor.max_speed_for_life(target_life_min)
    opt_rpm = min(tool.spindle_rpm, rpm_from_speed(tool.diameter_mm, max_vc))
    opt_rpm = max(100, opt_rpm)

    # Target chip load
    if target_fz_mm is None:
        # Default target by material
        defaults = {
            "STEEL": 0.08,
            "STAINLESS": 0.06,
            "ALUMINUM": 0.15,
            "CAST_IRON": 0.10,
            "TITANIUM": 0.05,
            "INCONEL": 0.03,
        }
        target_fz = defaults.get(mat, 0.08)
    else:
        target_fz = check_finite(target_fz_mm, "target_fz_mm", positive=True)

    # Chip thinning compensation
    if ae < tool.diameter_mm:
        hm = math.sin(_engagement_angle(ae, r))
        compensated_fz = target_fz / max(hm, 0.1)
    else:
        compensated_fz = target_fz

    opt_feed = compensated_fz * opt_rpm * tool.flutes
    actual_fz = opt_feed / (opt_rpm * tool.flutes)
    mrr = ae * ap * opt_feed / 1000.0
    vc = cutting_speed(tool.diameter_mm, opt_rpm)
    life = taylor.life_minutes(vc)

    return OptimizedParams(
        original_feed_mm_min=tool.feed_xy_mm_min,
        optimized_feed_mm_min=round(opt_feed, 1),
        original_rpm=tool.spindle_rpm,
        optimized_rpm=opt_rpm,
        target_fz_mm=round(target_fz, 6),
        actual_fz_mm=round(actual_fz, 6),
        tool_life_min=round(life, 1),
        mrr_cm3_min=round(mrr, 4),
    )


# --- Machine Profile ---


@dataclass(frozen=True)
class MachineProfile:
    """Machine kinematic definition and limits."""

    name: str
    machine_type: Literal["MILL_3AX", "MILL_5AX", "LATHE_2AX", "MILL_TURN"] = "MILL_3AX"
    # Travel limits (mm)
    x_travel: tuple[float, float] = (-500.0, 500.0)
    y_travel: tuple[float, float] = (-400.0, 400.0)
    z_travel: tuple[float, float] = (-300.0, 300.0)
    # Rotary axes (deg) for 5-axis
    a_travel: tuple[float, float] | None = None
    c_travel: tuple[float, float] | None = None
    # Head type for 5-axis IK
    head_type: Literal["AC_TABLE", "BC_HEAD", "AC_MIXED"] = "AC_TABLE"
    # Spindle
    max_rpm: int = 24000
    max_feed_mm_min: float = 15000.0
    rapid_mm_min: float = 30000.0
    # Tool change
    tool_change_time_s: float = 5.0
    # Acceleration (simplified)
    accel_mm_s2: float = 2000.0

    def check_position(self, x: float, y: float, z: float) -> list[str]:
        violations: list[str] = []
        if not (self.x_travel[0] <= x <= self.x_travel[1]):
            violations.append(f"X={x:.3f} outside [{self.x_travel[0]}, {self.x_travel[1]}]")
        if not (self.y_travel[0] <= y <= self.y_travel[1]):
            violations.append(f"Y={y:.3f} outside [{self.y_travel[0]}, {self.y_travel[1]}]")
        if not (self.z_travel[0] <= z <= self.z_travel[1]):
            violations.append(f"Z={z:.3f} outside [{self.z_travel[0]}, {self.z_travel[1]}]")
        return violations

    def check_rotary(self, a: float | None = None, c: float | None = None) -> list[str]:
        violations: list[str] = []
        if (
            a is not None
            and self.a_travel is not None
            and not (self.a_travel[0] <= a <= self.a_travel[1])
        ):
            violations.append(f"A={a:.3f} outside [{self.a_travel[0]}, {self.a_travel[1]}]")
        if (
            c is not None
            and self.c_travel is not None
            and not (self.c_travel[0] <= c <= self.c_travel[1])
        ):
            violations.append(f"C={c:.3f} outside [{self.c_travel[0]}, {self.c_travel[1]}]")
        return violations

    def cycle_time_with_dynamics(
        self,
        cut_length_mm: float,
        rapid_length_mm: float,
        plunge_length_mm: float,
        feed_xy: float,
        feed_z: float,
        n_tool_changes: int = 0,
    ) -> dict[str, float]:
        """Accurate cycle time considering acceleration and tool changes."""

        # Trapezoidal velocity model: short moves can't reach max velocity
        def move_time(length: float, max_v_mm_s: float) -> float:
            if length <= 0:
                return 0.0
            a = self.accel_mm_s2
            # Distance to reach max velocity: d = v^2 / (2a)
            d_accel = max_v_mm_s**2 / (2.0 * a)
            if length < 2 * d_accel:
                # Triangular profile
                return 2.0 * math.sqrt(length / a)
            else:
                # Trapezoidal profile
                t_accel = max_v_mm_s / a
                t_cruise = (length - 2 * d_accel) / max_v_mm_s
                return 2 * t_accel + t_cruise

        cut_time = move_time(cut_length_mm, feed_xy / 60.0)
        rapid_time = move_time(rapid_length_mm, self.rapid_mm_min / 60.0)
        plunge_time = move_time(plunge_length_mm, feed_z / 60.0)
        tc_time = n_tool_changes * self.tool_change_time_s

        total = cut_time + rapid_time + plunge_time + tc_time
        return {
            "cut_time_s": round(cut_time, 2),
            "rapid_time_s": round(rapid_time, 2),
            "plunge_time_s": round(plunge_time, 2),
            "tool_change_time_s": round(tc_time, 2),
            "total_time_s": round(total, 2),
        }


DEFAULT_MACHINES: dict[str, MachineProfile] = {
    "GENERIC_3AX": MachineProfile(name="Generic 3-Axis VMC"),
    "GENERIC_5AX": MachineProfile(
        name="Generic 5-Axis VMC",
        machine_type="MILL_5AX",
        a_travel=(-120.0, 120.0),
        c_travel=(-360.0, 360.0),
        max_rpm=18000,
        head_type="AC_TABLE",
    ),
    "GENERIC_LATHE": MachineProfile(
        name="Generic CNC Lathe",
        machine_type="LATHE_2AX",
        x_travel=(0.0, 300.0),
        y_travel=(0.0, 0.0),
        z_travel=(-500.0, 0.0),
        max_rpm=4000,
        max_feed_mm_min=5000.0,
        tool_change_time_s=3.0,
    ),
}


# --- Multi-Setup / WCS ---


@dataclass
class WCSDefinition:
    """Work Coordinate System (G54-G59, G54.1 P1-P48)."""

    wcs_id: str  # "G54", "G55", ..., "G54.1P1"
    origin: tuple[float, float, float] = (0.0, 0.0, 0.0)
    rotation_deg: tuple[float, float, float] = (0.0, 0.0, 0.0)
    description: str = ""

    def to_dict(self) -> dict[str, Any]:
        return {
            "wcs_id": self.wcs_id,
            "origin": [round(v, 6) for v in self.origin],
            "rotation_deg": [round(v, 4) for v in self.rotation_deg],
            "description": self.description,
        }


@dataclass
class StockDefinition:
    """Workpiece stock (blank) definition."""

    stock_type: Literal["BOX", "CYLINDER", "FROM_SHAPE"] = "BOX"
    # Box: (xmin, ymin, zmin, xmax, ymax, zmax)
    bbox: tuple[float, float, float, float, float, float] | None = None
    # Cylinder: center, radius, height
    center: tuple[float, float, float] | None = None
    radius_mm: float | None = None
    height_mm: float | None = None
    # Uniform margin added to part
    margin_mm: float = 1.0

    def to_dict(self) -> dict[str, Any]:
        d: dict[str, Any] = {"stock_type": self.stock_type, "margin_mm": self.margin_mm}
        if self.bbox:
            d["bbox"] = [round(v, 4) for v in self.bbox]
        if self.center:
            d["center"] = [round(v, 4) for v in self.center]
        if self.radius_mm is not None:
            d["radius_mm"] = round(self.radius_mm, 4)
        if self.height_mm is not None:
            d["height_mm"] = round(self.height_mm, 4)
        return d


@dataclass
class SetupPlan:
    """Multi-setup machining plan: ordered setups with WCS and stock."""

    setups: list[SetupEntry] = field(default_factory=list)

    def to_dict(self) -> dict[str, Any]:
        return {"setups": [s.to_dict() for s in self.setups]}


@dataclass
class SetupEntry:
    setup_number: int
    wcs: WCSDefinition
    stock: StockDefinition
    description: str = ""
    operations: list[str] = field(default_factory=list)

    def to_dict(self) -> dict[str, Any]:
        return {
            "setup_number": self.setup_number,
            "wcs": self.wcs.to_dict(),
            "stock": self.stock.to_dict(),
            "description": self.description,
            "operations": self.operations,
        }
