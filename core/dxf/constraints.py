"""2D constraint persistence in DXF: stores constraints and parameters in the drawing's
extension dictionary as XRecord entries under a named dictionary 'AX_CONSTRAINTS'.

Layout:
  drawing root dict -> AX_CONSTRAINTS (dictionary)
    -> CONSTRAINTS (XRecord): JSON string of [{type, refs:[{handle,p}], value?, value_expr?}]
    -> PARAMETERS (XRecord): JSON string of [{name, expression}]

This avoids touching ACAD_EVALUATION_GRAPH (which requires ODA/AutoCAD) and uses standard
DXF extension dictionaries that any compliant reader preserves as opaque data.
"""

from __future__ import annotations

import json
from typing import Any

MAX_JSON = 1_000_000

_DICT_NAME = "AX_CONSTRAINTS"
_CON_KEY = "CONSTRAINTS"
_PAR_KEY = "PARAMETERS"


def _get_or_create_dict(doc: Any) -> Any:
    """Get or create AX_CONSTRAINTS dictionary in root dict."""
    root = doc.rootdict
    if root.is_hard_owner:
        pass  # ezdxf root dict
    try:
        return root.get_entity(_DICT_NAME)
    except (KeyError, AttributeError):
        pass
    try:
        d = doc.objects.new_entity("DICTIONARY", {})
        root.add_new_sub_entity(_DICT_NAME, d)
        return d
    except (KeyError, AttributeError):
        d = root.add_new_sub_dict(_DICT_NAME)
        return d


def _read_xrecord(d: Any, key: str) -> str:
    """Read a JSON string from an XRecord entry in the given dictionary."""
    try:
        xr = d.get_entity(key)
        # XRecord stores group codes; we use code 1 (string) entries
        tags = list(xr.tags)
        parts = [v for code, v in tags if code == 1 and isinstance(v, str)]
        return "".join(parts)
    except (KeyError, AttributeError):
        return "[]"


def _write_xrecord(doc: Any, d: Any, key: str, data: str) -> None:
    """Write a JSON string into an XRecord entry. Splits into 255-char chunks (DXF string limit)."""
    # Remove existing
    try:
        old = d.get_entity(key)
        doc.objects.delete_entity(old)
    except (KeyError, AttributeError):
        pass
    # Create new XRecord with chunked string
    xr = doc.objects.new_entity("XRECORD", {})
    chunks = [data[i : i + 254] for i in range(0, len(data), 254)]
    xr.reset()
    for chunk in chunks:
        xr.append((1, chunk))
    d.add_new_sub_entity(key, xr)


def read_constraints(doc: Any) -> list[dict[str, Any]]:
    """Read 2D constraints from the drawing."""
    try:
        d = doc.rootdict.get_entity(_DICT_NAME)
    except (KeyError, AttributeError):
        return []
    text = _read_xrecord(d, _CON_KEY)
    if not text or len(text) > MAX_JSON:
        return []
    try:
        data = json.loads(text)
    except (json.JSONDecodeError, ValueError):
        return []
    if not isinstance(data, list):
        return []
    return data[:1000]


def write_constraints(doc: Any, constraints: list[dict[str, Any]]) -> None:
    """Write 2D constraints to the drawing."""
    d = _get_or_create_dict(doc)
    text = json.dumps(constraints, ensure_ascii=False, separators=(",", ":"))
    if len(text) > MAX_JSON:
        from core.geometry.errors import GeomError

        raise GeomError("CONSTRAINT2D_TOO_LARGE", "구속 데이터가 너무 큽니다")
    _write_xrecord(doc, d, _CON_KEY, text)


def read_parameters(doc: Any) -> list[dict[str, Any]]:
    """Read parametric parameters from the drawing."""
    try:
        d = doc.rootdict.get_entity(_DICT_NAME)
    except (KeyError, AttributeError):
        return []
    text = _read_xrecord(d, _PAR_KEY)
    if not text or len(text) > MAX_JSON:
        return []
    try:
        data = json.loads(text)
    except (json.JSONDecodeError, ValueError):
        return []
    if not isinstance(data, list):
        return []
    return data[:200]


def write_parameters(doc: Any, parameters: list[dict[str, Any]]) -> None:
    """Write parametric parameters to the drawing."""
    d = _get_or_create_dict(doc)
    text = json.dumps(parameters, ensure_ascii=False, separators=(",", ":"))
    if len(text) > MAX_JSON:
        from core.geometry.errors import GeomError

        raise GeomError("PARAM_TOO_LARGE", "매개변수 데이터가 너무 큽니다")
    _write_xrecord(doc, d, _PAR_KEY, text)
