"""Parity, fallback, and kill-switch tests for the optional Rust DXF fast-path."""

from __future__ import annotations

import io
import math
from pathlib import Path
from typing import Any

import ezdxf
import pytest

from core.dxf import fast_bridge, reader


def _write_dxf(doc: ezdxf.document.Drawing, tmp_path: Path, name: str = "sample.dxf") -> Path:
    path = tmp_path / name
    doc.saveas(str(path))
    return path


def _dxf_bytes(doc: ezdxf.document.Drawing) -> bytes:
    buf = io.StringIO()
    doc.write(buf)
    return buf.getvalue().encode("utf-8")


@pytest.mark.skipif(not fast_bridge.is_available(), reason="Rust cdylib not built")
def test_rust_parity_with_ezdxf_entities_and_layers(tmp_path: Path, monkeypatch: Any) -> None:
    doc = ezdxf.new("R2010")
    doc.units = 4
    doc.layers.add("HOLES", color=1)
    doc.layers.add("NOTES", color=3)
    msp = doc.modelspace()
    msp.add_line((0, 0), (10, 5), dxfattribs={"layer": "HOLES"})
    msp.add_circle((5, 5), radius=2.5, dxfattribs={"layer": "HOLES"})
    msp.add_arc((0, 0), radius=4.0, start_angle=0, end_angle=90, dxfattribs={"layer": "HOLES"})
    msp.add_lwpolyline([(0, 0), (6, 0), (6, 4), (0, 4)], close=True, dxfattribs={"layer": "HOLES"})
    msp.add_ellipse((2, 2), major_axis=(5, 0), ratio=0.5, dxfattribs={"layer": "HOLES"})
    msp.add_text("AX-CAD", height=2.5, dxfattribs={"insert": (1, 1), "layer": "NOTES"})
    msp.add_solid([(0, 0), (2, 0), (0, 2), (2, 2)], dxfattribs={"layer": "HOLES"})

    path = _write_dxf(doc, tmp_path)

    monkeypatch.setenv("AXCAD_DXF_ENGINE", "python")
    py_res = reader.parse_dxf(str(path))

    monkeypatch.setenv("AXCAD_DXF_ENGINE", "rust")
    rs_res = reader.parse_dxf(str(path))

    assert rs_res["format"] == py_res["format"]
    assert rs_res["units"] == py_res["units"]
    assert rs_res["summary"]["entity_count"] == py_res["summary"]["entity_count"] == 7
    assert rs_res["summary"]["layer_count"] == py_res["summary"]["layer_count"]

    required_layer_keys = {
        "name",
        "color",
        "visible",
        "locked",
        "aci",
        "linetype",
        "lwt",
        "plot",
        "frozen",
        "off",
        "description",
    }
    for lay in rs_res["layers"]:
        assert required_layer_keys.issubset(lay.keys())

    for key in ("min", "max"):
        for a, b in zip(py_res["extents"][key], rs_res["extents"][key], strict=True):
            assert math.isclose(a, b, abs_tol=1e-2)

    rs_types = [e["type"] for e in rs_res["entities"]]
    assert rs_types == ["LINE", "CIRCLE", "ARC", "LWPOLYLINE", "ELLIPSE", "TEXT", "SOLID"]


def test_kill_switch_disables_rust(monkeypatch: Any) -> None:
    doc = ezdxf.new("R2010")
    doc.modelspace().add_line((0, 0), (1, 1))
    monkeypatch.setenv("AXCAD_DXF_ENGINE", "python")
    assert fast_bridge.parse_dxf_bytes_json(_dxf_bytes(doc)) is None


@pytest.mark.skipif(not fast_bridge.is_available(), reason="Rust cdylib not built")
def test_unsupported_entity_falls_back_cleanly(tmp_path: Path, monkeypatch: Any) -> None:
    doc = ezdxf.new("R2010")
    doc.modelspace().add_mtext("Fallback text", dxfattribs={"insert": (0, 0), "char_height": 2.5})
    assert fast_bridge.parse_dxf_bytes_json(_dxf_bytes(doc)) is None

    path = _write_dxf(doc, tmp_path, "fallback.dxf")
    monkeypatch.setenv("AXCAD_DXF_ENGINE", "auto")
    res = reader.parse_dxf(str(path))
    assert res["summary"]["entity_count"] == 1
    assert res["entities"][0]["type"] == "MTEXT"


@pytest.mark.skipif(not fast_bridge.is_available(), reason="Rust cdylib not built")
def test_house_2f_sample_has_unique_handles(monkeypatch: Any) -> None:
    sample = Path(__file__).resolve().parents[1] / "docs" / "samples" / "AXCAD_Sample_House_2F.dxf"
    if not sample.is_file():
        pytest.skip("sample DXF missing")
    monkeypatch.setenv("AXCAD_DXF_ENGINE", "auto")
    res = reader.parse_dxf(str(sample))
    handles = [e["handle"] for e in res["entities"]]
    assert all(handles)
    assert len(handles) == len(set(handles))


@pytest.mark.skipif(not fast_bridge.is_available(), reason="Rust cdylib not built")
def test_extract_meta_from_json_matches_full_decode() -> None:
    import json

    doc = ezdxf.new("R2010")
    doc.units = 1  # inches -> UNITS_CONVERTED:in warning
    msp = doc.modelspace()
    for i in range(50):
        msp.add_circle((i * 5.0, 0.0), radius=1.5)
    raw = fast_bridge.parse_dxf_bytes_json(_dxf_bytes(doc))
    assert raw is not None
    full = json.loads(raw)
    meta = fast_bridge.extract_meta_from_json(raw)
    assert meta is not None
    assert meta["summary"] == full["summary"]
    assert meta["warnings"] == full["warnings"]
    assert fast_bridge.extract_meta_from_json(b'{"entities": []}') is None


@pytest.mark.skipif(not fast_bridge.is_available(), reason="Rust cdylib not built")
def test_rust_parity_with_ezdxf_insert_and_nested_block(tmp_path: Path, monkeypatch: Any) -> None:
    import json

    doc = ezdxf.new("R2010")
    doc.units = 4
    doc.layers.add("ARCH", color=3)
    door = doc.blocks.new(name="DOOR")
    door.add_line((0, 0), (10, 0))
    door.add_arc((0, 0), radius=10, start_angle=0, end_angle=90)
    unit = doc.blocks.new(name="UNIT")
    unit.add_blockref("DOOR", (5, 0), dxfattribs={"rotation": 90})
    unit.add_circle((0, 0), radius=2)
    doc.modelspace().add_blockref(
        "UNIT",
        (100, 200),
        dxfattribs={"layer": "ARCH", "rotation": 45, "xscale": 2.0, "yscale": 2.0},
    )
    path = _write_dxf(doc, tmp_path, "insert.dxf")

    raw = path.read_bytes()
    monkeypatch.setenv("AXCAD_DXF_ENGINE", "rust")
    rs_raw = fast_bridge.parse_dxf_bytes_json(raw)
    assert rs_raw is not None, "INSERT with uniform scale should hit Rust fast-path"
    rs_res = json.loads(rs_raw)

    monkeypatch.setenv("AXCAD_DXF_ENGINE", "python")
    py_res = reader.parse_dxf(str(path))

    assert rs_res["summary"]["entity_count"] == py_res["summary"]["entity_count"] == 3
    assert rs_res["summary"]["block_count"] == py_res["summary"]["block_count"] == 2
    assert [e["type"] for e in rs_res["entities"]] == [e["type"] for e in py_res["entities"]]
    assert [e["handle"] for e in rs_res["entities"]] == [e["handle"] for e in py_res["entities"]]
    assert rs_res["entities"][0]["layer"] == "ARCH"
    assert rs_res["entities"][0]["geom"]["type"] == "INSERT"
    assert rs_res["entities"][0]["geom"]["name"] == "UNIT"
    assert "geom" not in rs_res["entities"][1]
    for key in ("min", "max"):
        for a, b in zip(py_res["extents"][key], rs_res["extents"][key], strict=True):
            assert math.isclose(a, b, abs_tol=1e-2)


@pytest.mark.skipif(not fast_bridge.is_available(), reason="Rust cdylib not built")
def test_fast_path_keeps_blocks_tables_and_object_ids(tmp_path: Path, monkeypatch: Any) -> None:
    """Rust draws the entities, but the editor's block catalog, symbol tables, object ids and
    layout count must be the Python path's own (they were empty on the Rust path)."""
    import json

    doc = ezdxf.new("R2018", setup=False)
    doc.units = 4
    doc.layers.add("CUT", color=1)
    bolt = doc.blocks.new(name="BOLT")
    bolt.add_circle((0, 0), radius=3)
    bolt.add_line((-4, 0), (4, 0))
    msp = doc.modelspace()
    msp.add_blockref("BOLT", (10, 10), dxfattribs={"layer": "CUT"})
    msp.add_lwpolyline([(0, 0, 0, 0, 0.5), (20, 0, 0, 0, 0)], format="xyseb", close=True)
    path = _write_dxf(doc, tmp_path, "meta.dxf")

    raw = reader.fast_json(path.read_bytes())
    assert raw is not None, "plain drawing should take the Rust fast-path"
    rs_res = json.loads(raw)
    assert fast_bridge.extract_meta_from_json(raw) is not None  # upload keeps its quick summary

    monkeypatch.setenv("AXCAD_DXF_ENGINE", "python")
    py_res = reader.parse_dxf(str(path))

    for key in ("blocks", "tables", "object_ids", "dicts", "summary", "sheets", "layers"):
        assert rs_res[key] == py_res[key], key
    assert [b["name"] for b in rs_res["blocks"]] == ["BOLT"]
    assert rs_res["tables"]["textstyles"] and rs_res["object_ids"]["model_space"]


@pytest.mark.skipif(not fast_bridge.is_available(), reason="Rust cdylib not built")
def test_fast_path_leaves_sheets_and_groups_to_python(tmp_path: Path) -> None:
    """Rust reads model space only: a drawing with a sheet or a named group goes to Python."""
    sheet = ezdxf.new("R2010", setup=False)
    sheet.modelspace().add_line((0, 0), (1, 0))
    sheet.layouts.new("Sheet2").add_line((0, 0), (100, 0))
    assert reader.fast_json(_write_dxf(sheet, tmp_path, "sheet.dxf").read_bytes()) is None

    grouped = ezdxf.new("R2010", setup=False)
    msp = grouped.modelspace()
    grouped.groups.new("G1").extend([msp.add_line((0, 0), (1, 0))])
    assert reader.fast_json(_write_dxf(grouped, tmp_path, "group.dxf").read_bytes()) is None
