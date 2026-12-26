"""FN-23 BOM core: qty = expanded INSERT/MINSERT instances (TC-90), ATTRIB part numbers."""

import ezdxf
import pytest

from core.bom.dxf import bom_from_bodies, bom_from_dxf
from core.dxf.reader import DxfError


def assembly(tmp_path):
    doc = ezdxf.new(setup=True)
    bolt = doc.blocks.new("BOLT")
    bolt.add_circle((0, 0), 3)
    bolt.add_attdef("PART_NO", (0, 0))
    bracket = doc.blocks.new("BRACKET")
    bracket.add_lwpolyline([(0, 0), (40, 0), (40, 20), (0, 20)], close=True)
    for x in (5, 15, 25, 35):
        bracket.add_blockref("BOLT", (x, 10)).add_attrib("PART_NO", "B-M6")
    doc.blocks.new("NUT").add_circle((0, 0), 2)
    msp = doc.modelspace()
    msp.add_blockref("BRACKET", (0, 0)).add_attrib("품번", "BR-100")
    msp.add_blockref("BRACKET", (100, 0))
    grid = msp.add_blockref("BRACKET", (0, 100))  # MINSERT 2 x 3
    grid.grid(size=(2, 3), spacing=(50, 60))
    for x in (300, 320):
        msp.add_blockref("BOLT", (x, 0)).add_attrib("PART_NO", "B-M6")
    msp.add_blockref("NUT", (400, 0))
    msp.add_linear_dim(base=(0, -20), p1=(0, 0), p2=(40, 0)).render()  # anonymous *D block
    path = tmp_path / "asm.dxf"
    doc.saveas(path)
    return str(path)


def test_tc90_qty_is_expanded_instances(tmp_path):
    bom = bom_from_dxf(assembly(tmp_path))
    by = {it["source_name"]: it for it in bom["items"]}
    assert set(by) == {"BRACKET", "BOLT", "NUT"}
    assert by["BRACKET"]["qty"] == 8  # 2 + MINSERT 2x3
    assert by["BOLT"]["qty"] == 2 + 4 * 8  # direct + nested
    assert (by["BRACKET"]["level"], by["BOLT"]["level"]) == (1, 1)
    assert by["BRACKET"]["part_no"] == "BR-100" and by["BRACKET"]["mapping_status"] == "AUTO"
    assert by["BOLT"]["part_no"] == "B-M6"
    assert by["NUT"]["part_no"] is None and by["NUT"]["mapping_status"] == "UNMAPPED"
    assert by["NUT"]["part_name"] == "NUT"
    assert bom["warnings"] == []  # the dimension's *D block is not a part
    assert len(by["BRACKET"]["source_refs"]) == 3  # top-level placements (handles)


def test_nested_only_block_is_level_2(tmp_path):
    doc = ezdxf.new()
    doc.blocks.new("PIN").add_point((0, 0))
    doc.blocks.new("HINGE").add_blockref("PIN", (0, 0))
    doc.modelspace().add_blockref("HINGE", (0, 0))
    doc.saveas(tmp_path / "h.dxf")
    by = {it["source_name"]: it for it in bom_from_dxf(str(tmp_path / "h.dxf"))["items"]}
    assert (by["HINGE"]["level"], by["PIN"]["level"], by["PIN"]["qty"]) == (1, 2, 1)


def test_block_bomb_is_refused_without_expanding(tmp_path):
    doc = ezdxf.new()
    doc.blocks.new("L0").add_point((0, 0))
    for i in range(1, 5):  # 1000^4 instances if expanded
        blk = doc.blocks.new(f"L{i}")
        ins = blk.add_blockref(f"L{i - 1}", (0, 0))
        ins.grid(size=(10, 100), spacing=(1, 1))
    doc.modelspace().add_blockref("L4", (0, 0))
    doc.saveas(tmp_path / "bomb.dxf")
    with pytest.raises(DxfError) as e:
        bom_from_dxf(str(tmp_path / "bomb.dxf"))
    assert e.value.code == "DXF_BLOCK_LIMIT"


def test_bom_from_3d_bodies():
    bom = bom_from_bodies(
        [
            {"feature_id": 1, "name": "Extrude 1", "parts": None},
            {
                "feature_id": 2,
                "name": "asm.step",
                "parts": [
                    {"name": "Bolt", "instance_count": 4},
                    {"name": "Plate", "instance_count": 1},
                ],
            },
            {"feature_id": 3, "name": "b.step", "parts": [{"name": "Bolt", "instance_count": 2}]},
        ]
    )
    by = {it["source_name"]: (it["qty"], it["source_refs"]) for it in bom["items"]}
    assert by == {"Extrude 1": (1, ["1"]), "Bolt": (6, ["2", "3"]), "Plate": (1, ["2"])}
    assert bom["source_type"] == "STEP_ASSEMBLY"


def test_names_case_and_bad_labels(tmp_path):
    doc = ezdxf.new()
    blk = doc.blocks.new("Bolt")
    blk.add_attdef("PART_NO", (0, 0))
    msp = doc.modelspace()
    msp.add_blockref("Bolt", (0, 0)).add_attrib("PART_NO", "=cmd|' /C calc'!A0")
    msp.add_blockref("BOLT", (9, 0))  # same block, other spelling
    doc.saveas(tmp_path / "c.dxf")
    bom = bom_from_dxf(str(tmp_path / "c.dxf"))
    assert [(i["source_name"], i["qty"]) for i in bom["items"]] == [("Bolt", 2)]
    assert bom["items"][0]["part_no"] is None and bom["items"][0]["mapping_status"] == "UNMAPPED"
    assert any("PARTNO_INVALID" in w for w in bom["warnings"])


def test_work_budget(tmp_path, monkeypatch):
    import core.bom.dxf as m

    doc = ezdxf.new()
    doc.blocks.new("P").add_point((0, 0))
    for i in range(30):  # wide, shallow: every block holds the same leaf
        doc.blocks.new(f"B{i}").add_blockref("P", (0, 0))
        doc.modelspace().add_blockref(f"B{i}", (0, 0))
    doc.saveas(tmp_path / "w.dxf")
    monkeypatch.setattr(m, "MAX_OPS", 20)
    with pytest.raises(DxfError) as e:
        bom_from_dxf(str(tmp_path / "w.dxf"))
    assert e.value.code == "DXF_BLOCK_LIMIT"


def _pb(doc, template, values, state=None):
    from core.bom.dxf import TEMPLATES
    from core.dxf.param_blocks import instantiate

    b = instantiate(TEMPLATES[template], values, state)
    if b["name"] not in doc.blocks:
        blk = doc.blocks.new(b["name"])
        blk.add_point((0, 0))
        blk.block.dxf.description = b["description"]
    return b["name"]


def test_parametric_blocks_are_rows_in_words(tmp_path):
    """B-1: a left and a right door of one size are one row, other sizes or types stay apart,
    and the north arrow is a drawing symbol, not a part."""
    doc = ezdxf.new()
    msp = doc.modelspace()
    for name in (
        _pb(doc, "DOOR", {"W": 800, "T": 40}, "왼쪽"),
        _pb(doc, "DOOR", {"W": 800, "T": 40}, "오른쪽"),
        _pb(doc, "DOOR", {"W": 800, "T": 40}, "오른쪽"),
        _pb(doc, "DOOR", {"W": 900, "T": 40}, "왼쪽"),
        _pb(doc, "OFFICE_PARTITION", {"W": 1400, "D": 700}, "2인대면"),
        _pb(doc, "OFFICE_PARTITION", {"W": 1400, "D": 700}, "4인클러스터"),
        _pb(doc, "NORTH_ARROW", {"R": 300}),
    ):
        msp.add_blockref(name, (0, 0))
    doc.saveas(tmp_path / "pb.dxf")
    bom = bom_from_dxf(str(tmp_path / "pb.dxf"))
    by = {it["part_name"]: it for it in bom["items"]}
    assert set(by) == {
        "문 (여닫이) W800·T40 (왼쪽 1·오른쪽 2)",
        "문 (여닫이) W900·T40 (왼쪽)",
        "오피스 파티션 워크스테이션 (2인·4인) W1400·D700 2인대면",
        "오피스 파티션 워크스테이션 (2인·4인) W1400·D700 4인클러스터",
    }
    door = by["문 (여닫이) W800·T40 (왼쪽 1·오른쪽 2)"]
    assert door["qty"] == 3 and len(door["source_refs"]) == 3
    assert door["source_name"].startswith("PB-DOOR-")  # the CAD name stays traceable
    assert bom["warnings"] == []  # the north arrow is left out without a warning


def test_parametric_row_keeps_attrib_part_number(tmp_path):
    doc = ezdxf.new()
    msp = doc.modelspace()
    left = _pb(doc, "DOOR", {"W": 800, "T": 40}, "왼쪽")
    msp.add_blockref(left, (0, 0))
    msp.add_blockref(_pb(doc, "DOOR", {"W": 800, "T": 40}, "오른쪽"), (0, 0)).add_attrib(
        "PART_NO", "DR-800"
    )
    doc.saveas(tmp_path / "pb2.dxf")
    (it,) = bom_from_dxf(str(tmp_path / "pb2.dxf"))["items"]
    assert (it["part_no"], it["mapping_status"], it["qty"]) == ("DR-800", "AUTO", 2)
