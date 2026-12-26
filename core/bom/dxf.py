"""FN-23 BOM from a DXF revision: one item per block, qty = expanded INSERT/MINSERT instances.

Nested blocks multiply (a block placed 3x that holds 4 bolts gives 12 bolts). Block contents are
counted once per block definition (memoized, never expanded) and the counter merges are budgeted
(MAX_OPS), so deep, repeated or wide nesting fails fast instead of eating the worker.
Part number/name come from the instance ATTRIBs (title-tag patterns); otherwise UNMAPPED.
Parametric blocks (PB-<template>-<hash>) become one row per template, sizes and type, named in
words ("문 (여닫이) W800·T40"): a left and a right door of one size are one item, and drawing
symbols such as the north arrow are left out.
"""

import hashlib
import json
import re
from collections import Counter
from typing import Any

from core.dxf.param_blocks import BUILTIN, parse_description
from core.dxf.reader import MAX_DEPTH, DxfError

MAX_QTY = 1_000_000_000  # a "BOM" beyond this is a block bomb, not a product
MAX_ITEMS = 5_000
MAX_HANDLES = 50  # source handles kept per item (count is always complete)
MAX_ATTR_CHARS = 200
MAX_OPS = 5_000_000  # counter merges across the block graph: bounds CPU, not just depth
# the one part-number rule (API PATCH uses it too): starts with a letter/digit, no quotes/control
PART_NO = r"^\w[\w.\-/ ]{0,63}$"
PART_NO_RE = re.compile(PART_NO)
CONTROL = re.compile(r"[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]")  # incl. bidi overrides
# drawing symbols, not parts: never a BOM row
SYMBOLS = {"NORTH_ARROW", "SURFACE_ROUGHNESS"}
# a mirror placement of the same part: one row, the hands counted in its name
HANDING = ("왼쪽", "오른쪽", "좌열림", "우열림")
TEMPLATES = {t["name"]: t for t in BUILTIN}
DEFAULT_TAGS = {
    "part_no": ["PART_NO", "PARTNO", "P/N", "품번"],
    "part_name": ["PART_NAME", "NAME", "DESC", "품명"],
}


def clean(v: str) -> str:
    return CONTROL.sub("", v).strip()[:MAX_ATTR_CHARS]


def _attrs(e: Any, tags: dict[str, list[str]]) -> dict[str, str]:
    by_tag = {t.upper(): k for k, ts in tags.items() for t in ts}
    out: dict[str, str] = {}
    for a in e.attribs:
        key = by_tag.get(a.dxf.tag.upper())
        if key and key not in out and (v := clean(a.dxf.text)):
            out[key] = v
    return out


def _pb_row(desc: dict[str, Any]) -> tuple[str, str, str | None]:
    """(group key, name in words, hand) of a parametric block from its description."""
    t = TEMPLATES.get(desc["template"], {})
    vals = {str(k): clean(str(v)) for k, v in desc["values"].items()}
    order = [p["name"] for p in t.get("params", []) if p["name"] in vals]
    order += sorted(k for k in vals if k not in order)
    size = "·".join(f"{k}{vals[k]}" for k in order)
    state = clean(str(desc["state"])) if desc.get("state") else None
    hand = state if state in HANDING else None
    kind = None if hand else state
    key = json.dumps([desc["template"], [(k, vals[k]) for k in order], kind], ensure_ascii=False)
    name = " ".join(x for x in (clean(t.get("label", desc["template"])), size, kind) if x)
    return key, name, hand


def bom_from_dxf(path: str, tags: dict[str, list[str]] | None = None) -> dict[str, Any]:
    import ezdxf

    tags = tags or DEFAULT_TAGS
    doc = ezdxf.readfile(path)
    warnings: list[str] = []
    memo: dict[str, Counter[str]] = {}
    first_attrs: dict[str, dict[str, str]] = {}
    skipped: Counter[str] = Counter()
    pb: dict[str, tuple[str, str, str | None] | None] = {}  # block name -> _pb_row or None

    ops = 0

    def placed(e: Any) -> str | None:
        if e.dxf.name.startswith("*"):  # anonymous: dimensions, hatches, dynamic-block copies
            skipped["ANONYMOUS"] += 1
            return None
        blk = doc.blocks.get(e.dxf.name)
        if blk is None or blk.block is None or blk.block.dxf.flags & 4:  # missing or XREF
            skipped["XREF_OR_MISSING"] += 1
            return None
        name: str = blk.name  # the definition's own spelling: "bolt" and "BOLT" are one block
        if name not in pb:
            desc = (
                parse_description(blk.block.dxf.get("description")) if name[:3] == "PB-" else None
            )
            pb[name] = _pb_row(desc) if desc else None
            if desc and desc["template"] in SYMBOLS:
                pb[name] = ("SYMBOL", "", None)
        if pb[name] and pb[name][0] == "SYMBOL":  # type: ignore[index]
            return None  # expected, so no warning
        if name not in first_attrs:
            a = _attrs(e, tags)
            if "part_no" in a and not PART_NO_RE.match(a["part_no"]):
                skipped[f"PARTNO_INVALID:{name[:40]}"] += 1
                del a["part_no"]  # a malformed label never reaches the ERP as AUTO
            first_attrs[name] = a
        return name

    def spend(n: int) -> None:
        nonlocal ops
        ops += n
        if ops > MAX_OPS:
            raise DxfError("DXF_BLOCK_LIMIT", "Block structure too complex", 422)

    def contents(name: str, stack: tuple[str, ...]) -> Counter[str]:
        """Every block placed inside `name` (all levels), with counts per one `name`."""
        if name in memo:
            return memo[name]
        if name in stack or len(stack) >= MAX_DEPTH:
            raise DxfError("DXF_BLOCK_LIMIT", "Block nesting too deep or circular", 422)
        total: Counter[str] = Counter()
        e: Any
        for e in doc.blocks.get(name):
            if e.dxftype() != "INSERT" or (child := placed(e)) is None:
                continue
            n = e.mcount
            total[child] += n
            sub = contents(child, (*stack, name))
            spend(len(sub) + 1)
            for k, v in sub.items():
                total[k] += v * n
            if len(total) > MAX_ITEMS or any(v > MAX_QTY for v in total.values()):
                raise DxfError("DXF_BLOCK_LIMIT", "Too many block instances", 422)
        memo[name] = total
        return total

    qty: Counter[str] = Counter()
    level: dict[str, int] = {}
    handles: dict[str, list[str]] = {}
    e: Any
    for e in doc.modelspace().query("INSERT"):
        if (name := placed(e)) is None:
            continue
        n = e.mcount
        qty[name] += n
        level[name] = 1
        handles.setdefault(name, [])
        if len(handles[name]) < MAX_HANDLES:
            handles[name].append(e.dxf.handle)
        sub = contents(name, ())
        spend(len(sub) + 1)
        for child, v in sub.items():
            qty[child] += v * n
            level[child] = min(level.get(child, 99), 2)  # ponytail: nested = level 2, no tree
            if len(handles.setdefault(child, [])) < MAX_HANDLES:
                handles[child].append(e.dxf.handle)  # the top-level placement that holds it
        if len(qty) > MAX_ITEMS or any(v > MAX_QTY for v in qty.values()):
            raise DxfError("DXF_BLOCK_LIMIT", "Too many block instances", 422)

    warnings += [f"BOM_SKIPPED:{k} x{v}" for k, v in sorted(skipped.items())][:50]
    if not qty:
        warnings.append("BOM_NO_BLOCKS")
    rows: dict[str, dict[str, Any]] = {}
    hands: dict[str, Counter[str]] = {}
    for name in sorted(qty, key=lambda k: (level[k], k)):
        a = first_attrs.get(name, {})
        key, words, hand = pb.get(name) or (name, name[:MAX_ATTR_CHARS], None)
        it = rows.get(key)
        if it is None:
            it = rows[key] = {
                "source_name": name[:MAX_ATTR_CHARS],
                "part_no": None,
                "part_name": words[:MAX_ATTR_CHARS],
                "qty": 0,
                "unit": "EA",
                "level": level[name],
                "mapping_status": "UNMAPPED",
                "source_refs": [],
                "_named": False,
            }
        it["qty"] += qty[name]
        it["level"] = min(it["level"], level[name])
        if not it["part_no"] and a.get("part_no"):
            it["part_no"], it["mapping_status"] = a["part_no"], "AUTO"
        if not it["_named"] and a.get("part_name"):
            it["part_name"], it["_named"] = a["part_name"], True
        it["source_refs"] = (it["source_refs"] + handles[name])[:MAX_HANDLES]
        if hand:
            hands.setdefault(key, Counter())[hand] += qty[name]
    for key, c in hands.items():
        it = rows[key]
        if not it["_named"]:
            tag = (
                "·".join(f"{h} {c[h]}" for h in HANDING if h in c) if len(c) > 1 else next(iter(c))
            )
            it["part_name"] = f"{it['part_name']} ({tag})"[:MAX_ATTR_CHARS]
    items = sorted(rows.values(), key=lambda it: (it["level"], it["source_name"]))
    for it in items:
        del it["_named"]
    return {"source_type": "DXF_BLOCK", "items": items, "warnings": warnings}


def bom_job(path: str, tags: dict[str, list[str]] | None = None) -> str:
    """Worker entry (run_isolated): the parent only json.loads a string."""
    return json.dumps(bom_from_dxf(path, tags))


def bom_from_bodies(
    bodies: list[dict[str, Any]], standard: list[dict[str, Any]] | None = None
) -> dict[str, Any]:
    """FN-23 for the 3D model: STEP/IGES parts with instance counts, native bodies as 1 each, and
    purchased standard parts (P4-5) under their item code (one row per code)."""
    agg: dict[str, dict[str, Any]] = {}
    for b in bodies:
        rows = b.get("parts") or [{"name": b["name"], "instance_count": 1}]
        for p in rows:
            name = clean(str(p["name"])) or "(이름 없음)"
            if int(p["instance_count"]) < 1:
                continue
            it = agg.setdefault(
                name,
                {
                    "source_name": name,
                    "part_no": None,
                    "part_name": name,
                    "qty": 0,
                    "unit": "EA",
                    "level": 1,
                    "mapping_status": "UNMAPPED",  # ponytail: part-name -> part-no master is G1
                    "source_refs": [],
                },
            )
            it["qty"] += int(p["instance_count"])
            if len(agg) > MAX_ITEMS or it["qty"] > MAX_QTY:
                raise DxfError("BOM_TOO_LARGE", "Too many parts", 422)
            if len(it["source_refs"]) < MAX_HANDLES:
                it["source_refs"].append(str(b["feature_id"]))
    warnings = [] if agg else ["BOM_NO_BODIES"]
    bought: dict[str, dict[str, Any]] = {}
    for p in standard or []:
        it = bought.setdefault(
            p["code"],
            {
                "source_name": p["label"],
                "part_no": p["code"],
                "part_name": p["label"],
                "qty": 0,
                "unit": "EA",
                "level": 1,
                "mapping_status": "AUTO",  # the code is the part number
                "source_refs": [],
            },
        )
        it["qty"] += int(p["qty"])
        if len(it["source_refs"]) < MAX_HANDLES:
            it["source_refs"].append(str(p["feature_id"]))
    items = [*agg.values(), *bought.values()]
    return {"source_type": "STEP_ASSEMBLY", "items": items, "warnings": warnings}


def source_hash(bodies: list[dict[str, Any]], standard: list[dict[str, Any]] | None = None) -> str:
    """What the 3D BOM was built from: a later model edit gives another hash (BOM_OUTDATED)."""
    key: list[Any] = [
        (b["feature_id"], b["name"], b.get("parts"), b.get("volume_mm3")) for b in bodies
    ]
    if standard:  # appended only when present: BOMs made before P4-5 keep their hash
        key.append([(p["feature_id"], p["code"], p["qty"]) for p in standard])
    return hashlib.sha256(json.dumps(key, sort_keys=True, default=str).encode()).hexdigest()
