"""ACAD_EVALUATION_GRAPH DXF read/write for dynamic block compatibility.

AutoCAD stores dynamic block definitions with an ACAD_EVALUATION_GRAPH
in the block's extension dictionary. This module writes a compatible
graph so AutoCAD (and ODA-compatible readers) can recognize the block
as dynamic and display grips, even if the full action evaluation
is handled by AX-CAD's own engine.

The graph structure is a simplified version of AutoCAD's:
- Nodes: parameters and actions, each with a type code
- Edges: parameter → action dependencies
- Stored as XRecord entries under the block's extension dictionary

AX-CAD also stores its own richer definition in a parallel XRecord
(AX_DYNBLOCK) for full round-trip fidelity.
"""

from __future__ import annotations

import json
from typing import Any

import ezdxf

MAX_JSON = 1_000_000

# ACAD evaluation graph node type codes (subset)
_PARAM_TYPE_CODES = {
    "Point": 1,
    "Linear": 2,
    "Polar": 3,
    "XY": 4,
    "Rotation": 5,
    "Flip": 6,
    "Lookup": 8,
    "Alignment": 7,
}

_ACTION_TYPE_CODES = {
    "Move": 100,
    "Scale": 101,
    "Stretch": 102,
    "PolarStretch": 103,
    "Rotate": 104,
    "Flip": 105,
    "Array": 106,
    "Lookup": 107,
}


def write_eval_graph(
    doc: ezdxf.document.Drawing,
    block_name: str,
    block_def: dict[str, Any],
) -> None:
    """Write ACAD_EVALUATION_GRAPH-compatible data into a block's extension dict.

    Also writes the full AX-CAD dynamic block definition as AX_DYNBLOCK.
    """
    if block_name not in doc.blocks:
        return

    block = doc.blocks[block_name]
    block_record = block.block_record

    # Get or create extension dictionary
    if not block_record.has_extension_dict:
        block_record.new_extension_dict()
    xdict = block_record.extension_dict

    # Write ACAD_EVALUATION_GRAPH (simplified)
    graph_data = _build_graph_data(block_def)
    _write_xrecord(doc, xdict, "ACAD_EVALUATION_GRAPH", graph_data)

    # Write full AX-CAD definition
    ax_data = json.dumps(block_def, ensure_ascii=False, default=str)
    if len(ax_data) > MAX_JSON:
        ax_data = ax_data[:MAX_JSON]
    _write_xrecord(doc, xdict, "AX_DYNBLOCK", ax_data)


def read_eval_graph(
    doc: ezdxf.document.Drawing,
    block_name: str,
) -> dict[str, Any] | None:
    """Read dynamic block definition from a block's extension dict.

    Prefers AX_DYNBLOCK (full fidelity), falls back to ACAD_EVALUATION_GRAPH.
    """
    if block_name not in doc.blocks:
        return None

    block = doc.blocks[block_name]
    block_record = block.block_record

    if not block_record.has_extension_dict:
        return None
    xdict = block_record.extension_dict

    # Try AX-CAD native format first
    ax_json = _read_xrecord(xdict, "AX_DYNBLOCK")
    if ax_json:
        try:
            return json.loads(ax_json)
        except (ValueError, RecursionError):
            pass

    # Fall back to ACAD graph
    graph_json = _read_xrecord(xdict, "ACAD_EVALUATION_GRAPH")
    if graph_json:
        try:
            return _parse_graph_data(json.loads(graph_json))
        except (ValueError, RecursionError, KeyError, AttributeError):
            pass

    return None


def _build_graph_data(block_def: dict[str, Any]) -> str:
    """Build a JSON representation of the evaluation graph."""
    nodes: list[dict[str, Any]] = []
    edges: list[dict[str, int]] = []

    # Parameter nodes
    for i, p in enumerate(block_def.get("dynamic_params", [])):
        ptype = p.get("param_type", "Linear")
        nodes.append(
            {
                "id": i,
                "type": "param",
                "type_code": _PARAM_TYPE_CODES.get(ptype, 2),
                "name": p["name"],
                "param_type": ptype,
            }
        )

    # Action nodes
    param_count = len(nodes)
    for j, a in enumerate(block_def.get("actions", [])):
        atype = a.get("action_type", "Move")
        node_id = param_count + j
        nodes.append(
            {
                "id": node_id,
                "type": "action",
                "type_code": _ACTION_TYPE_CODES.get(atype, 100),
                "action_type": atype,
            }
        )

    # Edges from eval_graph
    for param_name, action_indices in block_def.get("eval_graph", {}).items():
        param_idx = next(
            (n["id"] for n in nodes if n["type"] == "param" and n["name"] == param_name),
            None,
        )
        if param_idx is None:
            continue
        for ai in action_indices:
            edges.append({"from": param_idx, "to": param_count + ai})

    # Grip data
    grips = []
    for g in block_def.get("grips", []):
        grips.append(
            {
                "grip_type": g.get("grip_type", "Standard"),
                "param": g.get("param", ""),
                "position_x": g.get("position_x", "0"),
                "position_y": g.get("position_y", "0"),
            }
        )

    graph = {"version": 1, "nodes": nodes, "edges": edges, "grips": grips}
    return json.dumps(graph, ensure_ascii=False)


def _parse_graph_data(data: dict[str, Any]) -> dict[str, Any]:
    """Parse a simplified ACAD_EVALUATION_GRAPH into an AX-CAD block def."""
    nodes = data.get("nodes", [])
    edges = data.get("edges", [])
    grips = data.get("grips", [])

    # Reverse type code lookups
    code_to_ptype = {v: k for k, v in _PARAM_TYPE_CODES.items()}
    code_to_atype = {v: k for k, v in _ACTION_TYPE_CODES.items()}

    dyn_params: list[dict[str, Any]] = []
    actions: list[dict[str, Any]] = []
    node_map: dict[int, dict[str, Any]] = {}

    for n in nodes:
        node_map[n["id"]] = n
        if n["type"] == "param":
            ptype = n.get("param_type") or code_to_ptype.get(n.get("type_code", 2), "Linear")
            dyn_params.append(
                {
                    "name": n["name"],
                    "param_type": ptype,
                    "default": 0,
                }
            )
        elif n["type"] == "action":
            atype = n.get("action_type") or code_to_atype.get(n.get("type_code", 100), "Move")
            actions.append({"action_type": atype, "trigger_param": "", "entities": []})

    # Build eval_graph from edges
    param_count = len(dyn_params)
    eval_graph: dict[str, list[int]] = {}
    for edge in edges:
        from_node = node_map.get(edge["from"])
        if from_node and from_node["type"] == "param":
            action_idx = edge["to"] - param_count
            if 0 <= action_idx < len(actions):
                actions[action_idx]["trigger_param"] = from_node["name"]
                eval_graph.setdefault(from_node["name"], []).append(action_idx)

    return {
        "name": "",
        "dynamic_params": dyn_params,
        "actions": actions,
        "grips": grips,
        "eval_graph": eval_graph,
    }


# ---------------------------------------------------------------------------
# XRecord helpers (reuse pattern from core/dxf/constraints.py)
# ---------------------------------------------------------------------------


def _read_xrecord(xdict: Any, key: str) -> str | None:
    """Read a JSON string from chunked XRecord entries."""
    try:
        xrec = xdict[key]
    except (KeyError, AttributeError):
        return None
    parts: list[str] = []
    try:
        for tag in xrec.tags:
            if tag.code == 1:
                parts.append(tag.value)
    except (AttributeError, TypeError):
        return None
    return "".join(parts) if parts else None


def _write_xrecord(
    doc: ezdxf.document.Drawing,
    xdict: Any,
    key: str,
    data: str,
) -> None:
    """Write a JSON string as chunked XRecord entries (max 254 chars each)."""
    # Remove old entry if exists
    try:
        old = xdict[key]
        doc.objects.delete_entity(old)
    except (KeyError, AttributeError):
        pass

    xrec = doc.objects.new_entity("XRECORD", {})
    xdict.add_dictionary_entry(key, xrec)

    from ezdxf.lldxf.tags import DXFTag

    chunk_size = 254
    for i in range(0, len(data), chunk_size):
        xrec.tags.append(DXFTag(1, data[i : i + chunk_size]))  # type: ignore[attr-defined]
