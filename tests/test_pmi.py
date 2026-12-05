"""Tests for core/geometry/pmi.py — PMI data model and quality cost factor."""

from __future__ import annotations

import pytest

from core.geometry.pmi import (
    Datum,
    GDTAnnotation,
    PMIData,
    SizeAnnotation,
    SurfaceFinish,
    SurfaceFinishKind,
    ToleranceKind,
    pmi_summary,
    quality_cost_factor,
    read_pmi_xcaf,
    tolerance_grade,
)

# --- PMIData model ---


def _make_pmi() -> PMIData:
    return PMIData(
        datums=[Datum(label="A", face_indices=[0])],
        gdt=[
            GDTAnnotation(kind=ToleranceKind.FLATNESS, value_mm=0.01, datum_refs=["A"]),
            GDTAnnotation(kind=ToleranceKind.POSITION, value_mm=0.05, datum_refs=["A", "B"]),
        ],
        sizes=[
            SizeAnnotation(
                kind=ToleranceKind.PLUS_MINUS, nominal_mm=50.0, upper_mm=0.02, lower_mm=-0.02
            ),
        ],
        finishes=[
            SurfaceFinish(kind=SurfaceFinishKind.RA, value_um=0.8, face_indices=[1, 2]),
        ],
    )


class TestPMIData:
    def test_annotation_count(self) -> None:
        pmi = _make_pmi()
        assert pmi.annotation_count == 4  # 2 gdt + 1 size + 1 finish

    def test_tightest_gdt(self) -> None:
        pmi = _make_pmi()
        assert pmi.tightest_gdt_mm == 0.01

    def test_tightest_size_tolerance(self) -> None:
        pmi = _make_pmi()
        assert pmi.tightest_size_tolerance_mm == pytest.approx(0.04)

    def test_finest_finish(self) -> None:
        pmi = _make_pmi()
        assert pmi.finest_finish_um == 0.8

    def test_empty_pmi_properties(self) -> None:
        pmi = PMIData()
        assert pmi.annotation_count == 0
        assert pmi.tightest_gdt_mm is None
        assert pmi.tightest_size_tolerance_mm is None
        assert pmi.finest_finish_um is None

    def test_to_dict_round_trip(self) -> None:
        pmi = _make_pmi()
        d = pmi.to_dict()
        assert len(d["datums"]) == 1
        assert d["datums"][0]["label"] == "A"
        assert len(d["gdt"]) == 2
        assert d["gdt"][0]["kind"] == "flatness"
        assert len(d["sizes"]) == 1
        assert len(d["finishes"]) == 1
        assert d["finishes"][0]["kind"] == "Ra"


# --- tolerance_grade ---


class TestToleranceGrade:
    def test_tight_tolerance(self) -> None:
        grade = tolerance_grade(0.005, 50.0)
        assert grade.startswith("IT")
        assert int(grade.replace("IT", "").replace("+", "").replace("?", "0")) <= 6

    def test_loose_tolerance(self) -> None:
        grade = tolerance_grade(1.0, 50.0)
        assert "IT1" in grade or "IT14" in grade  # should be IT12+

    def test_zero_tolerance(self) -> None:
        assert tolerance_grade(0, 50.0) == "IT?"

    def test_zero_nominal(self) -> None:
        assert tolerance_grade(0.01, 0) == "IT?"


# --- quality_cost_factor ---


class TestQualityCostFactor:
    def test_tight_gdt_high_factor(self) -> None:
        pmi = PMIData(
            gdt=[GDTAnnotation(kind=ToleranceKind.FLATNESS, value_mm=0.005)],
        )
        f = quality_cost_factor(pmi)
        assert f >= 2.5  # IT5 tier: 3.0x

    def test_loose_gdt_no_extra(self) -> None:
        pmi = PMIData(
            gdt=[GDTAnnotation(kind=ToleranceKind.FLATNESS, value_mm=1.0)],
        )
        f = quality_cost_factor(pmi)
        assert f == 1.0

    def test_fine_finish_adds_cost(self) -> None:
        pmi = PMIData(
            finishes=[SurfaceFinish(kind=SurfaceFinishKind.RA, value_um=0.1)],
        )
        f = quality_cost_factor(pmi)
        assert f >= 2.5  # mirror polish

    def test_combined_factor_multiplies(self) -> None:
        pmi = PMIData(
            gdt=[GDTAnnotation(kind=ToleranceKind.FLATNESS, value_mm=0.005)],
            finishes=[SurfaceFinish(kind=SurfaceFinishKind.RA, value_um=0.1)],
        )
        f = quality_cost_factor(pmi)
        assert f >= 7.0  # 3.0 * 3.0 = 9.0 theoretically

    def test_empty_pmi_factor_is_one(self) -> None:
        assert quality_cost_factor(PMIData()) == 1.0

    def test_size_tolerance_fallback(self) -> None:
        pmi = PMIData(
            sizes=[
                SizeAnnotation(
                    kind=ToleranceKind.PLUS_MINUS,
                    nominal_mm=50.0,
                    upper_mm=0.005,
                    lower_mm=-0.005,
                )
            ],
        )
        f = quality_cost_factor(pmi)
        assert f >= 2.0  # 0.01 tolerance → IT6 tier


# --- pmi_summary ---


class TestPMISummary:
    def test_summary_keys(self) -> None:
        pmi = _make_pmi()
        s = pmi_summary(pmi)
        assert "annotation_count" in s
        assert "quality_factor" in s
        assert s["annotation_count"] == 4
        assert s["quality_factor"] > 1.0
        assert "tightest_gdt_mm" in s
        assert "tightest_gdt_grade" in s
        assert "finest_finish_Ra_um" in s

    def test_empty_summary(self) -> None:
        s = pmi_summary(PMIData())
        assert s["annotation_count"] == 0
        assert s["quality_factor"] == 1.0
        assert "tightest_gdt_mm" not in s


# --- read_pmi_xcaf graceful fallback ---


class TestReadPMI:
    def test_fallback_on_missing_ocp(self) -> None:
        """When given a non-XCAF object, returns empty PMIData."""
        pmi = read_pmi_xcaf(object())
        assert pmi.annotation_count == 0
