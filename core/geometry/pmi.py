"""PMI/GD&T: 3D tolerance annotations on B-Rep shapes.

Reads PMI from STEP AP242 via XCAF DimTolTool (when available), and provides
a programmatic API for creating annotations.  Quality cost multipliers feed
into the quote engine.

Tolerance types follow ISO 1101 / ASME Y14.5:
  - Form: flatness, straightness, circularity, cylindricity
  - Orientation: parallelism, perpendicularity, angularity
  - Location: position, concentricity, symmetry
  - Runout: circular_runout, total_runout
  - Profile: profile_line, profile_surface
  - Size: plus_minus, limit (upper/lower deviation)
  - Surface finish: Ra, Rz

Each annotation links to one or more B-Rep faces/edges via their topology index.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from enum import Enum
from typing import Any


class ToleranceKind(str, Enum):
    # Form
    FLATNESS = "flatness"
    STRAIGHTNESS = "straightness"
    CIRCULARITY = "circularity"
    CYLINDRICITY = "cylindricity"
    # Orientation
    PARALLELISM = "parallelism"
    PERPENDICULARITY = "perpendicularity"
    ANGULARITY = "angularity"
    # Location
    POSITION = "position"
    CONCENTRICITY = "concentricity"
    SYMMETRY = "symmetry"
    # Runout
    CIRCULAR_RUNOUT = "circular_runout"
    TOTAL_RUNOUT = "total_runout"
    # Profile
    PROFILE_LINE = "profile_line"
    PROFILE_SURFACE = "profile_surface"
    # Size
    PLUS_MINUS = "plus_minus"
    LIMIT = "limit"


class SurfaceFinishKind(str, Enum):
    RA = "Ra"
    RZ = "Rz"


# ISO 2768-2 geometrical tolerance grades (K, H, L)
ISO_2768_2_GRADES: dict[str, dict[str, list[tuple[float, float]]]] = {
    "H": {
        "flatness": [(10, 0.02), (30, 0.05), (100, 0.1), (300, 0.2), (1000, 0.3), (3000, 0.5)],
        "straightness": [(10, 0.02), (30, 0.05), (100, 0.1), (300, 0.2), (1000, 0.3), (3000, 0.5)],
        "perpendicularity": [
            (100, 0.2),
            (300, 0.3),
            (1000, 0.4),
            (3000, 0.5),
        ],
        "symmetry": [(100, 0.5), (300, 0.5), (1000, 0.5), (3000, 0.5)],
        "circular_runout": [(0, 0.1)],
    },
    "K": {
        "flatness": [(10, 0.05), (30, 0.1), (100, 0.2), (300, 0.4), (1000, 0.6), (3000, 0.8)],
        "straightness": [(10, 0.05), (30, 0.1), (100, 0.2), (300, 0.4), (1000, 0.6), (3000, 0.8)],
        "perpendicularity": [
            (100, 0.4),
            (300, 0.6),
            (1000, 0.8),
            (3000, 1.0),
        ],
        "symmetry": [(100, 0.6), (300, 0.6), (1000, 0.8), (3000, 1.0)],
        "circular_runout": [(0, 0.2)],
    },
    "L": {
        "flatness": [(10, 0.1), (30, 0.2), (100, 0.4), (300, 0.8), (1000, 1.2), (3000, 1.6)],
        "straightness": [(10, 0.1), (30, 0.2), (100, 0.4), (300, 0.8), (1000, 1.2), (3000, 1.6)],
        "perpendicularity": [
            (100, 0.6),
            (300, 1.0),
            (1000, 1.5),
            (3000, 2.0),
        ],
        "symmetry": [(100, 0.6), (300, 1.0), (1000, 1.5), (3000, 2.5)],
        "circular_runout": [(0, 0.3)],
    },
}


@dataclass
class Datum:
    label: str  # A, B, C, ...
    face_indices: list[int] = field(default_factory=list)

    def to_dict(self) -> dict[str, Any]:
        return {"label": self.label, "face_indices": self.face_indices}


@dataclass
class GDTAnnotation:
    kind: ToleranceKind
    value_mm: float
    datum_refs: list[str] = field(default_factory=list)
    face_indices: list[int] = field(default_factory=list)
    edge_indices: list[int] = field(default_factory=list)
    modifier: str | None = None  # MMC, LMC, RFS

    def to_dict(self) -> dict[str, Any]:
        d: dict[str, Any] = {
            "kind": self.kind.value,
            "value_mm": self.value_mm,
        }
        if self.datum_refs:
            d["datum_refs"] = self.datum_refs
        if self.face_indices:
            d["face_indices"] = self.face_indices
        if self.edge_indices:
            d["edge_indices"] = self.edge_indices
        if self.modifier:
            d["modifier"] = self.modifier
        return d


@dataclass
class SizeAnnotation:
    """Plus-minus or limit tolerance on a dimension."""

    kind: ToleranceKind  # PLUS_MINUS or LIMIT
    nominal_mm: float
    upper_mm: float
    lower_mm: float
    face_indices: list[int] = field(default_factory=list)

    def to_dict(self) -> dict[str, Any]:
        return {
            "kind": self.kind.value,
            "nominal_mm": self.nominal_mm,
            "upper_mm": self.upper_mm,
            "lower_mm": self.lower_mm,
            "face_indices": self.face_indices,
        }

    @property
    def tolerance_mm(self) -> float:
        return self.upper_mm - self.lower_mm


@dataclass
class SurfaceFinish:
    kind: SurfaceFinishKind
    value_um: float  # micrometers
    face_indices: list[int] = field(default_factory=list)

    def to_dict(self) -> dict[str, Any]:
        return {
            "kind": self.kind.value,
            "value_um": self.value_um,
            "face_indices": self.face_indices,
        }


@dataclass
class PMIData:
    datums: list[Datum] = field(default_factory=list)
    gdt: list[GDTAnnotation] = field(default_factory=list)
    sizes: list[SizeAnnotation] = field(default_factory=list)
    finishes: list[SurfaceFinish] = field(default_factory=list)

    def to_dict(self) -> dict[str, Any]:
        return {
            "datums": [d.to_dict() for d in self.datums],
            "gdt": [g.to_dict() for g in self.gdt],
            "sizes": [s.to_dict() for s in self.sizes],
            "finishes": [f.to_dict() for f in self.finishes],
        }

    @property
    def annotation_count(self) -> int:
        return len(self.gdt) + len(self.sizes) + len(self.finishes)

    @property
    def tightest_gdt_mm(self) -> float | None:
        if not self.gdt:
            return None
        return min(g.value_mm for g in self.gdt)

    @property
    def tightest_size_tolerance_mm(self) -> float | None:
        if not self.sizes:
            return None
        return min(s.tolerance_mm for s in self.sizes)

    @property
    def finest_finish_um(self) -> float | None:
        if not self.finishes:
            return None
        return min(f.value_um for f in self.finishes)


# --- STEP AP242 PMI reading (XCAF DimTolTool) ---

_GDT_KIND_MAP: dict[int, ToleranceKind] = {
    0: ToleranceKind.FLATNESS,
    1: ToleranceKind.STRAIGHTNESS,
    2: ToleranceKind.CIRCULARITY,
    3: ToleranceKind.CYLINDRICITY,
    4: ToleranceKind.PARALLELISM,
    5: ToleranceKind.PERPENDICULARITY,
    6: ToleranceKind.ANGULARITY,
    7: ToleranceKind.POSITION,
    8: ToleranceKind.CONCENTRICITY,
    9: ToleranceKind.SYMMETRY,
    10: ToleranceKind.CIRCULAR_RUNOUT,
    11: ToleranceKind.TOTAL_RUNOUT,
    12: ToleranceKind.PROFILE_LINE,
    13: ToleranceKind.PROFILE_SURFACE,
}


def read_pmi_xcaf(doc: Any) -> PMIData:
    """Extract PMI annotations from an XCAF document.

    Uses XCAFDoc_DimTolTool when available in the OCP binding.
    Falls back to empty PMIData if the tool is unavailable or the
    document has no PMI.
    """
    pmi = PMIData()
    try:
        from OCP.XCAFDoc import XCAFDoc_DimTolTool as _DimTolTool  # noqa: F401
        from OCP.XCAFDoc import XCAFDoc_DocumentTool

        tool = XCAFDoc_DocumentTool.DimTolTool_s(doc.Main())
    except (ImportError, AttributeError):
        return pmi

    try:
        from OCP.TDF import TDF_LabelSequence

        labels = TDF_LabelSequence()
        tool.GetDimTolLabels(labels)
    except (AttributeError, TypeError):
        return pmi

    for i in range(labels.Length()):
        _parse_dimtol_label(tool, labels.Value(i + 1), pmi)

    return pmi


def _parse_dimtol_label(tool: Any, label: Any, pmi: PMIData) -> None:
    """Parse a single DimTol label into PMI annotations."""
    try:
        from OCP.XCAFDoc import XCAFDoc_Datum, XCAFDoc_DimTol

        dt = XCAFDoc_DimTol()
        if label.FindAttribute(XCAFDoc_DimTol.GetID_s(), dt):
            kind_int = dt.GetKind()
            vals = dt.GetVal()
            if kind_int in _GDT_KIND_MAP and vals and vals.Length() >= 1:
                pmi.gdt.append(
                    GDTAnnotation(
                        kind=_GDT_KIND_MAP[kind_int],
                        value_mm=vals.Value(1),
                    )
                )
            elif vals and vals.Length() >= 3:
                pmi.sizes.append(
                    SizeAnnotation(
                        kind=ToleranceKind.PLUS_MINUS,
                        nominal_mm=vals.Value(1),
                        upper_mm=vals.Value(2),
                        lower_mm=vals.Value(3),
                    )
                )

        datum = XCAFDoc_Datum()
        if label.FindAttribute(XCAFDoc_Datum.GetID_s(), datum):
            name_str = str(datum.GetName().ToCString()) if hasattr(datum, "GetName") else ""
            if name_str:
                pmi.datums.append(Datum(label=name_str))
    except (ImportError, AttributeError, TypeError):
        pass


# --- Quality cost factor for the quote engine ---

# Tolerance grade → cost multiplier for machining time.
# Tighter tolerances require more passes, slower feeds, inspection.
# Source: empirical data from Korean manufacturing (중소기업 가공 원가 분석).
QUALITY_COST_TABLE: list[tuple[float, float]] = [
    # (tolerance_mm_threshold, cost_multiplier)
    (0.005, 3.0),  # IT5 grade: jig boring, grinding
    (0.01, 2.5),  # IT6: precision milling/turning
    (0.02, 2.0),  # IT7: standard CNC with care
    (0.05, 1.5),  # IT8-9: standard CNC
    (0.1, 1.2),  # IT10: general machining
    (0.5, 1.0),  # IT11+: no extra cost
]

FINISH_COST_TABLE: list[tuple[float, float]] = [
    # (Ra_um_threshold, cost_multiplier)
    (0.1, 3.0),  # mirror polish
    (0.4, 2.5),  # fine grinding
    (0.8, 2.0),  # precision grinding
    (1.6, 1.5),  # fine turning/milling
    (3.2, 1.2),  # standard machining
    (6.3, 1.0),  # rough machining
]


def quality_cost_factor(pmi: PMIData) -> float:
    """Compute combined quality cost multiplier from PMI annotations.

    Returns a multiplier >= 1.0 that the quote engine applies to machining
    labor and machine-hour lines.  The factor is the product of the tolerance
    factor and the surface finish factor.
    """
    tol_factor = 1.0
    tightest = pmi.tightest_gdt_mm
    if tightest is None:
        tightest = pmi.tightest_size_tolerance_mm
    if tightest is not None:
        for threshold, mult in QUALITY_COST_TABLE:
            if tightest <= threshold:
                tol_factor = mult
                break

    finish_factor = 1.0
    finest = pmi.finest_finish_um
    if finest is not None:
        for threshold, mult in FINISH_COST_TABLE:
            if finest <= threshold:
                finish_factor = mult
                break

    return tol_factor * finish_factor


def tolerance_grade(tolerance_mm: float, nominal_mm: float = 50.0) -> str:
    """Map a tolerance value to an approximate ISO IT grade string.

    Uses the standard IT grade formula: i = 0.45 * D^(1/3) + 0.001 * D
    where D is the nominal dimension in mm.
    """
    if tolerance_mm <= 0 or nominal_mm <= 0:
        return "IT?"
    i = 0.45 * (nominal_mm ** (1.0 / 3.0)) + 0.001 * nominal_mm
    if i <= 0:
        return "IT?"
    n = tolerance_mm * 1000 / i  # tolerance in um / standard tolerance unit
    # IT grade ~ 10^((n/16)^(1/5)) approximately, but use lookup
    grades = [
        (1, "IT01"),
        (1, "IT0"),
        (1, "IT1"),
        (1.6, "IT2"),
        (2.5, "IT3"),
        (4, "IT4"),
        (7, "IT5"),
        (10, "IT6"),
        (16, "IT7"),
        (25, "IT8"),
        (40, "IT9"),
        (64, "IT10"),
        (100, "IT11"),
        (160, "IT12"),
        (250, "IT13"),
        (400, "IT14"),
    ]
    for threshold, grade in grades:
        if n <= threshold:
            return grade
    return "IT14+"


def pmi_summary(pmi: PMIData) -> dict[str, Any]:
    """Summary dict for embedding in Feature.metrics or QuoteHeader.metrics."""
    summary: dict[str, Any] = {
        "annotation_count": pmi.annotation_count,
        "datum_count": len(pmi.datums),
        "gdt_count": len(pmi.gdt),
        "size_count": len(pmi.sizes),
        "finish_count": len(pmi.finishes),
        "quality_factor": quality_cost_factor(pmi),
    }
    if pmi.tightest_gdt_mm is not None:
        summary["tightest_gdt_mm"] = pmi.tightest_gdt_mm
        summary["tightest_gdt_grade"] = tolerance_grade(pmi.tightest_gdt_mm)
    if pmi.tightest_size_tolerance_mm is not None:
        summary["tightest_size_mm"] = pmi.tightest_size_tolerance_mm
    if pmi.finest_finish_um is not None:
        summary["finest_finish_Ra_um"] = pmi.finest_finish_um
    return summary
