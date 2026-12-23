"""The quantities quoted in the in-app playbooks come from the QTO engine on docs/samples.

frontend/src/lib/guides/playbook02.ts (and Playbook-01 C-1/C-2 in playbooks.ts) state what
compute_qto returns for these drawings; this test recomputes them so text and engine cannot drift.
"""

from pathlib import Path

import pytest

from core.quote_engine.qto import compute_qto, layers_from_mapping

ROOT = Path(__file__).resolve().parents[1]
SAMPLES = ROOT / "docs" / "samples"
GUIDES = ROOT / "frontend" / "src" / "lib" / "guides"
PB01 = (GUIDES / "playbooks.ts").read_text(encoding="utf-8")
PB02 = (GUIDES / "playbook02.ts").read_text(encoding="utf-8")


def qto(name: str, base: str | None = None, **kw):  # type: ignore[no-untyped-def]
    return compute_qto(
        str(SAMPLES / f"AXCAD_Sample_{name}.dxf"),
        base_path=str(SAMPLES / f"AXCAD_Sample_{base}.dxf") if base else None,
        **kw,
    )


def test_office_layout_change_split() -> None:
    r = qto("Office_Layout_After", "Office_Layout_Before")
    m = r["measures"]
    assert m["new_partition_length_m"] == pytest.approx(12)
    assert m["demo_partition_length_m"] == pytest.approx(6)
    assert m["keep_partition_length_m"] == pytest.approx(18)
    assert (m["new_door_count"], m["demo_door_count"]) == (3, 2)
    assert (m["new_room_count"], m["demo_room_count"]) == (3, 2)
    assert m["room_area_m2"] == pytest.approx(174.25)
    assert m["wall_length_m"] == pytest.approx(56)
    assert sorted(x["name"] for x in r["rooms"] if x["status"] == "NEW") == [
        "FOCUS ROOM",
        "MEETING A",
        "MEETING B",
    ]
    assert not [w for w in r["warnings"] if w.startswith("QTO_OPEN_ROOM")]
    assert "칸막이 신설 12 m · 철거 6 m · 유지 18 m" in PB02
    assert "문 신설 3개 · 철거 2개, 실 신설 3개 · 철거 2개" in PB02
    assert "174.25㎡" in PB02
    # L-2: new partitions x ceiling height
    assert m["new_partition_length_m"] * 2.7 == pytest.approx(32.4)
    assert "32.4㎡" in PB02 and "64.8㎡" in PB02


def test_factory_ac_expansion_split() -> None:
    m = qto("Factory_AC_After", "Factory_Before")["measures"]
    assert (m["new_fixture_count"], m["keep_fixture_count"]) == (2, 4)
    assert m["new_pipe_length_m"] == pytest.approx(13.75)
    assert m["keep_pipe_length_m"] == pytest.approx(42.5)
    assert "실내기 신설 2대 · 유지 4대, 냉매배관 신설 13.75 m · 유지 42.5 m" in PB02
    # H-2 combination ratio on the example capacities (11.2 kW units, 45 kW outdoor unit)
    before = m["keep_fixture_count"] * 11.2
    after = m["fixture_count"] * 11.2
    assert round(before / 45 * 100, 1) == 99.6 and round(after / 45 * 100) == 149
    assert "99.6%" in PB02 and "149%" in PB02


def test_factory_cleanroom_split() -> None:
    r = qto("Factory_Cleanroom_After", "Factory_Before")
    m = r["measures"]
    assert m["new_partition_length_m"] == pytest.approx(21)
    assert (m["new_room_count"], m["demo_room_count"]) == (3, 1)
    assert (m["new_door_count"], m["new_fixture_count"]) == (2, 8)
    assert m["new_duct_length_m"] == pytest.approx(7)
    areas = {x["name"]: round(x["area_m2"], 2) for x in r["rooms"]}
    assert areas["CLEANROOM ISO 7"] == 117.71
    assert areas["ANTEROOM"] == 8.41
    assert areas["SMT SUPPORT"] == 168.31
    assert areas["SMT LINE"] == 296.51
    for text in (
        "패널 칸막이 신설 21 m",
        "클린룸 117.71㎡, 전실 8.41㎡, 지원구역 168.31㎡",
        "SMT 라인 296.51㎡",
        "문 신설 2개, FFU 신설 8대, 리턴 덕트 7 m",
    ):
        assert text in PB02
    # K-2: airflow = area x 2.7 m x 30 ACH, 1,200 m3/h per FFU -> the 8 FFUs drawn
    flow = areas["CLEANROOM ISO 7"] * 2.7 * 30
    assert round(flow) == 9535 and -(-flow // 1200) == m["new_fixture_count"]
    # X-1 totals on the same drawing
    assert (m["partition_length_m"], m["fixture_count"]) == (61, 12)
    assert (m["duct_length_m"], m["pipe_length_m"]) == (7, 42.5)
    assert "칸막이 61 m, 기구 12개, 덕트 7 m, 배관 42.5 m" in PB02


def test_apartment_default_layers_miss_windows_and_rooms() -> None:
    m = qto("Apartment_84m2")["measures"]
    assert (m["door_count"], m["window_count"], m["room_count"]) == (6, 0, 0)
    rules = [{"rule_type": "QTO_LAYER", "target": "WINDOW", "pattern": "A-WIND*"}]
    m2 = qto("Apartment_84m2", layers=layers_from_mapping(rules))["measures"]
    assert m2["window_count"] == 3
    assert "문 6개, 창 0개, 실 0개" in PB02 and "창 3개가 됩니다" in PB02
    assert "문 6개만 잡히고 창(A-WIND)과 실 면적은 0" in PB01


def test_office_fixtures_need_block_rules() -> None:
    assert qto("Office_150m2")["measures"]["fixture_count"] == 0
    rules = [{"rule_type": "QTO_LAYER", "target": "FIXTURE", "pattern": "E-LTNG*"}]
    assert qto("Office_150m2", layers=layers_from_mapping(rules))["measures"]["fixture_count"] == 5
    objects = [
        {"code": c, "block_pattern": b, "quantity_type": "COUNT", "factor": 1, "waste_rate": 0}
        for c, b in (("LED", "*LED_PANEL*"), ("FCU", "*HVAC_FCU*"))
    ]
    m = qto("Office_150m2", objects=objects)["measures"]
    assert (m["obj_LED"], m["obj_FCU"]) == (4, 2)
    assert "조명 4개와 분전반 1개가 함께 5개" in PB02
    assert "LED 조명 4개, 천장형 냉난방기 2대가 따로" in PB02
