"""Similar quote search: find past quotes with comparable geometry, material, and process.

Feature vector is extracted from QuoteHeader.metrics and Feature.metrics (JSONB).
No new DB columns or migrations needed: the similarity is computed on-the-fly from
existing metrics snapshots stored at quote creation time.

Similarity score is cosine similarity on a normalised feature vector built from:
  - Geometric: volume, surface area, bbox aspect ratios, hole count, bend count
  - Material: material code (exact match bonus)
  - Process: cost category distribution (material/labor/overhead/outsource ratios)
"""

from __future__ import annotations

import math
from dataclasses import dataclass
from typing import Any


@dataclass
class FeatureVector:
    """Normalised descriptor for similarity comparison."""

    # Geometric (log-scaled for size invariance where noted)
    log_volume: float = 0.0
    log_surface_area: float = 0.0
    aspect_xy: float = 1.0
    aspect_xz: float = 1.0
    hole_count: float = 0.0
    bend_count: float = 0.0
    # Material
    material_code: str = ""
    # Cost distribution (fractions summing to ~1)
    material_ratio: float = 0.0
    labor_ratio: float = 0.0
    overhead_ratio: float = 0.0
    outsource_ratio: float = 0.0

    def numeric(self) -> list[float]:
        return [
            self.log_volume,
            self.log_surface_area,
            self.aspect_xy,
            self.aspect_xz,
            self.hole_count,
            self.bend_count,
            self.material_ratio,
            self.labor_ratio,
            self.overhead_ratio,
            self.outsource_ratio,
        ]


# Weights for each dimension of the feature vector.
# Geometric dimensions get higher weight than cost distribution.
WEIGHTS = [
    3.0,  # log_volume
    2.0,  # log_surface_area
    1.5,  # aspect_xy
    1.5,  # aspect_xz
    2.0,  # hole_count
    1.5,  # bend_count
    1.0,  # material_ratio
    1.0,  # labor_ratio
    1.0,  # overhead_ratio
    1.0,  # outsource_ratio
]

MATERIAL_MATCH_BONUS = 0.15


def _safe_log(v: float) -> float:
    return math.log1p(max(v, 0.0))


def _aspect(a: float, b: float) -> float:
    if b <= 0:
        return 1.0
    return min(a / b, 10.0)


def extract_vector_2d(metrics: dict[str, Any], header: dict[str, Any]) -> FeatureVector:
    """Build feature vector from 2D DXF quote metrics."""
    bbox = metrics.get("bbox", {})
    size = bbox.get("size", [0, 0])
    sx, sy = float(size[0]) if len(size) > 0 else 0.0, float(size[1]) if len(size) > 1 else 0.0
    area = float(metrics.get("net_area_mm2", 0))
    cost_dist = _cost_distribution(header)

    return FeatureVector(
        log_volume=_safe_log(area),
        log_surface_area=_safe_log(area),
        aspect_xy=_aspect(max(sx, sy), min(sx, sy)) if min(sx, sy) > 0 else 1.0,
        aspect_xz=1.0,
        hole_count=_safe_log(float(metrics.get("hole_count", 0))),
        bend_count=_safe_log(float(metrics.get("bend_count", 0))),
        material_code=str(header.get("material_code", "")),
        **cost_dist,
    )


def extract_vector_3d(metrics: dict[str, Any], header: dict[str, Any]) -> FeatureVector:
    """Build feature vector from 3D body quote metrics."""
    bodies = metrics.get("bodies", [])
    total_vol = sum(float(b.get("volume_mm3", 0)) for b in bodies)
    total_sa = sum(float(b.get("surface_area_mm2", 0)) for b in bodies)

    # Aggregate bbox from all bodies
    all_sizes: list[list[float]] = []
    for b in bodies:
        bbox = b.get("bbox", {})
        s = bbox.get("size", [0, 0, 0])
        if len(s) >= 3:
            all_sizes.append([float(v) for v in s])

    if all_sizes:
        sx = max(s[0] for s in all_sizes)
        sy = max(s[1] for s in all_sizes)
        sz = max(s[2] for s in all_sizes)
    else:
        sx, sy, sz = 0.0, 0.0, 0.0

    hole_count = sum(sum(int(h.get("count", 1)) for h in b.get("holes", [])) for b in bodies)

    cost_dist = _cost_distribution(header)

    dims = sorted([sx, sy, sz], reverse=True)

    return FeatureVector(
        log_volume=_safe_log(total_vol),
        log_surface_area=_safe_log(total_sa),
        aspect_xy=_aspect(dims[0], dims[1]) if dims[1] > 0 else 1.0,
        aspect_xz=_aspect(dims[0], dims[2]) if dims[2] > 0 else 1.0,
        hole_count=_safe_log(float(hole_count)),
        bend_count=0.0,
        material_code=str(header.get("material_code", "")),
        **cost_dist,
    )


def _cost_distribution(header: dict[str, Any]) -> dict[str, float]:
    """Extract cost category ratios from quote header totals."""
    mat = abs(float(header.get("material_cost", 0)))
    lab = abs(float(header.get("labor_cost", 0)))
    ovh = abs(float(header.get("overhead_cost", 0)))
    out = abs(float(header.get("outsource_cost", 0)))
    total = mat + lab + ovh + out
    if total <= 0:
        return {
            "material_ratio": 0.0,
            "labor_ratio": 0.0,
            "overhead_ratio": 0.0,
            "outsource_ratio": 0.0,
        }
    return {
        "material_ratio": mat / total,
        "labor_ratio": lab / total,
        "overhead_ratio": ovh / total,
        "outsource_ratio": out / total,
    }


def cosine_similarity(a: list[float], b: list[float], weights: list[float] | None = None) -> float:
    """Weighted cosine similarity in [0, 1]."""
    w = weights or [1.0] * len(a)
    dot = sum(ai * bi * wi for ai, bi, wi in zip(a, b, w))
    na = math.sqrt(sum(ai * ai * wi for ai, wi in zip(a, w)))
    nb = math.sqrt(sum(bi * bi * wi for bi, wi in zip(b, w)))
    if na <= 0 or nb <= 0:
        return 0.0
    return max(0.0, min(1.0, dot / (na * nb)))


@dataclass
class SimilarQuote:
    quote_id: int
    quote_no: str
    score: float
    material_match: bool
    source_kind: str
    total_amount: float

    def to_dict(self) -> dict[str, Any]:
        return {
            "quote_id": self.quote_id,
            "quote_no": self.quote_no,
            "score": round(self.score, 4),
            "material_match": self.material_match,
            "source_kind": self.source_kind,
            "total_amount": self.total_amount,
        }


def find_similar(
    target_vector: FeatureVector,
    candidates: list[dict[str, Any]],
    limit: int = 10,
    min_score: float = 0.3,
) -> list[SimilarQuote]:
    """Score and rank candidate quotes against the target.

    Each candidate is a dict with keys:
      quote_id, quote_no, source_kind, metrics, material_cost, labor_cost,
      overhead_cost, outsource_cost, total_amount, material_code
    """
    target_num = target_vector.numeric()
    results: list[SimilarQuote] = []

    for c in candidates:
        metrics = c.get("metrics") or {}
        source_kind = c.get("source_kind", "")

        if source_kind == "DOCUMENT_3D":
            vec = extract_vector_3d(metrics, c)
        else:
            vec = extract_vector_2d(metrics, c)

        score = cosine_similarity(target_num, vec.numeric(), WEIGHTS)

        mat_match = (
            bool(target_vector.material_code) and target_vector.material_code == vec.material_code
        )
        if mat_match:
            score = min(1.0, score + MATERIAL_MATCH_BONUS)

        if score >= min_score:
            results.append(
                SimilarQuote(
                    quote_id=c["quote_id"],
                    quote_no=c["quote_no"],
                    score=score,
                    material_match=mat_match,
                    source_kind=source_kind,
                    total_amount=float(c.get("total_amount", 0)),
                )
            )

    results.sort(key=lambda r: r.score, reverse=True)
    return results[:limit]
