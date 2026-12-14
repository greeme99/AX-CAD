"""Tests for core/quote_engine/similarity.py — feature vector and similar quote search."""

from __future__ import annotations

import pytest

from core.quote_engine.similarity import (
    FeatureVector,
    SimilarQuote,
    cosine_similarity,
    extract_vector_2d,
    extract_vector_3d,
    find_similar,
)

# --- FeatureVector ---


class TestFeatureVector:
    def test_numeric_length(self) -> None:
        v = FeatureVector()
        assert len(v.numeric()) == 10

    def test_default_values(self) -> None:
        v = FeatureVector()
        nums = v.numeric()
        assert nums[0] == 0.0  # log_volume
        assert nums[2] == 1.0  # aspect_xy


# --- cosine_similarity ---


class TestCosineSimilarity:
    def test_identical_vectors(self) -> None:
        a = [1.0, 2.0, 3.0]
        assert cosine_similarity(a, a) == pytest.approx(1.0, abs=1e-9)

    def test_orthogonal_vectors(self) -> None:
        a = [1.0, 0.0]
        b = [0.0, 1.0]
        assert cosine_similarity(a, b) == pytest.approx(0.0, abs=1e-9)

    def test_zero_vector(self) -> None:
        assert cosine_similarity([0, 0], [1, 2]) == 0.0

    def test_weighted(self) -> None:
        a = [1.0, 0.0]
        b = [1.0, 1.0]
        w1 = [1.0, 1.0]
        w2 = [10.0, 0.001]
        s1 = cosine_similarity(a, b, w1)
        s2 = cosine_similarity(a, b, w2)
        assert s2 > s1  # heavy weight on matching dim → higher score

    def test_clamps_to_unit(self) -> None:
        a = [1.0, 1.0]
        b = [1.0, 1.0]
        assert cosine_similarity(a, b) <= 1.0


# --- extract_vector_2d ---


class TestExtractVector2D:
    def test_basic_2d(self) -> None:
        metrics = {
            "bbox": {"size": [100.0, 200.0]},
            "net_area_mm2": 15000.0,
            "hole_count": 5,
            "bend_count": 2,
        }
        header = {
            "material_cost": 100,
            "labor_cost": 50,
            "overhead_cost": 30,
            "outsource_cost": 20,
            "material_code": "SUS304",
        }
        v = extract_vector_2d(metrics, header)
        assert v.material_code == "SUS304"
        assert v.log_volume > 0
        assert v.hole_count > 0
        assert v.bend_count > 0
        assert pytest.approx(v.material_ratio, abs=0.01) == 0.5  # 100/200

    def test_empty_metrics(self) -> None:
        v = extract_vector_2d({}, {})
        assert v.log_volume == 0.0
        assert v.material_code == ""


# --- extract_vector_3d ---


class TestExtractVector3D:
    def test_basic_3d(self) -> None:
        metrics = {
            "bodies": [
                {
                    "volume_mm3": 50000.0,
                    "surface_area_mm2": 20000.0,
                    "bbox": {"size": [100.0, 80.0, 60.0]},
                    "holes": [{"diameter_mm": 10.0, "count": 3}],
                }
            ]
        }
        header = {
            "material_cost": 200,
            "labor_cost": 100,
            "overhead_cost": 50,
            "outsource_cost": 50,
            "material_code": "AL6061",
        }
        v = extract_vector_3d(metrics, header)
        assert v.material_code == "AL6061"
        assert v.log_volume > 0
        assert v.log_surface_area > 0
        assert v.hole_count > 0

    def test_empty_bodies(self) -> None:
        v = extract_vector_3d({"bodies": []}, {})
        assert v.log_volume == 0.0


# --- find_similar ---


class TestFindSimilar:
    def _make_candidate(
        self,
        qid: int,
        vol: float = 50000.0,
        sa: float = 20000.0,
        mat: str = "SUS304",
    ) -> dict:
        return {
            "quote_id": qid,
            "quote_no": f"Q-{qid:04d}",
            "source_kind": "DOCUMENT_3D",
            "metrics": {
                "bodies": [
                    {
                        "volume_mm3": vol,
                        "surface_area_mm2": sa,
                        "bbox": {"size": [100.0, 80.0, 60.0]},
                        "holes": [],
                    }
                ]
            },
            "material_cost": 200,
            "labor_cost": 100,
            "overhead_cost": 50,
            "outsource_cost": 50,
            "total_amount": 500,
            "material_code": mat,
        }

    def test_identical_candidate_scores_high(self) -> None:
        target = extract_vector_3d(
            {
                "bodies": [
                    {
                        "volume_mm3": 50000.0,
                        "surface_area_mm2": 20000.0,
                        "bbox": {"size": [100.0, 80.0, 60.0]},
                        "holes": [],
                    }
                ]
            },
            {
                "material_cost": 200,
                "labor_cost": 100,
                "overhead_cost": 50,
                "outsource_cost": 50,
                "material_code": "SUS304",
            },
        )
        candidates = [self._make_candidate(1)]
        results = find_similar(target, candidates, min_score=0.0)
        assert len(results) == 1
        assert results[0].score > 0.9

    def test_material_match_bonus(self) -> None:
        target = extract_vector_3d(
            {
                "bodies": [
                    {
                        "volume_mm3": 50000.0,
                        "surface_area_mm2": 20000.0,
                        "bbox": {"size": [100.0, 80.0, 60.0]},
                        "holes": [],
                    }
                ]
            },
            {
                "material_cost": 200,
                "labor_cost": 100,
                "overhead_cost": 50,
                "outsource_cost": 50,
                "material_code": "SUS304",
            },
        )
        c_match = self._make_candidate(1, vol=45000.0, sa=18000.0, mat="SUS304")
        c_nomatch = self._make_candidate(2, vol=45000.0, sa=18000.0, mat="AL6061")
        results = find_similar(target, [c_match, c_nomatch], min_score=0.0)
        match_score = next(r.score for r in results if r.quote_id == 1)
        nomatch_score = next(r.score for r in results if r.quote_id == 2)
        assert match_score > nomatch_score

    def test_different_volume_lower_score(self) -> None:
        target = extract_vector_3d(
            {
                "bodies": [
                    {
                        "volume_mm3": 50000.0,
                        "surface_area_mm2": 20000.0,
                        "bbox": {"size": [100.0, 80.0, 60.0]},
                        "holes": [],
                    }
                ]
            },
            {
                "material_cost": 200,
                "labor_cost": 100,
                "overhead_cost": 50,
                "outsource_cost": 50,
                "material_code": "SUS304",
            },
        )
        c_similar = self._make_candidate(1, vol=50000.0, mat="AL6061")
        c_different = self._make_candidate(2, vol=500.0, sa=200.0, mat="AL6061")
        results = find_similar(target, [c_similar, c_different], min_score=0.0)
        scores = {r.quote_id: r.score for r in results}
        assert scores[1] > scores[2]

    def test_limit_and_min_score(self) -> None:
        target = extract_vector_3d(
            {
                "bodies": [
                    {
                        "volume_mm3": 50000.0,
                        "surface_area_mm2": 20000.0,
                        "bbox": {"size": [100.0, 80.0, 60.0]},
                        "holes": [],
                    }
                ]
            },
            {
                "material_cost": 200,
                "labor_cost": 100,
                "overhead_cost": 50,
                "outsource_cost": 50,
                "material_code": "SUS304",
            },
        )
        candidates = [self._make_candidate(i) for i in range(20)]
        results = find_similar(target, candidates, limit=5, min_score=0.0)
        assert len(results) <= 5

    def test_empty_candidates(self) -> None:
        target = FeatureVector()
        assert find_similar(target, []) == []


class TestSimilarQuoteToDict:
    def test_to_dict_keys(self) -> None:
        sq = SimilarQuote(
            quote_id=1,
            quote_no="Q-0001",
            score=0.95,
            material_match=True,
            source_kind="DOCUMENT_3D",
            total_amount=1000.0,
        )
        d = sq.to_dict()
        assert d["quote_id"] == 1
        assert d["score"] == 0.95
        assert d["material_match"] is True
