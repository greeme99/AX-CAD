"""FN-16 master data: versioned bundles (materials, price items, process rules, cost ratios,
mapping rules; Track 6: construction work items and region/escalation adjust factors). ADMIN edits a DRAFT bundle as a whole; ACTIVE bundles are frozen (DB trigger),
so a change is always a new version and old quotes stay reproducible (NFR-05)."""

import json
import re
import tempfile
from datetime import date, datetime
from decimal import Decimal
from pathlib import Path
from typing import Annotated, Any, Literal, cast, get_args
from zoneinfo import ZoneInfo

from fastapi import APIRouter, File, Form, Response, UploadFile
from pydantic import BaseModel, ConfigDict, Field, ValidationError, model_validator
from sqlalchemy import delete, func, select, update
from sqlalchemy.engine import CursorResult

from backend.api.auth import CurrentUser, Db, need
from backend.api.common import ApiError, body
from backend.db.models import (
    AdjustFactor,
    CamToolRow,
    CostbookItem,
    CostbookResource,
    CostRatios,
    MappingRule,
    MasterVersion,
    Material,
    PriceItem,
    ProcessRule,
    QtoObject,
    ResourcePrice,
    SheetBend,
    WorkItem,
)
from core.dxf.reader import DxfError, run_isolated
from core.quote_engine import formula
from core.quote_engine.costbook_diff import diff_costbooks, render_xlsx
from core.quote_engine.costbook_extract import draft_job
from core.quote_engine.g1 import (
    MAX_COSTBOOK_ITEMS,
    MAX_COSTBOOK_RESOURCES,
    MAX_RESOURCE_PRICES,
    build_template,
    parse_g1_job,
)
from core.quote_engine.machine_cost import WAGE_CODE, rows_from_json
from core.quote_engine.machine_cost import compute as machine_compute
from core.quote_engine.price_import import import_job
from core.quote_engine.price_match import match as price_match
from core.quote_engine.qto import QTO_NAMES, QTO_ROLES

OBJ_NAME = re.compile(r"^(?:(?:new|demo|keep)_)?obj_([a-z][a-z0-9_]{0,29})$")

router = APIRouter()
MAX_XLSX_BYTES = 20 * 1024**2  # a whole 품셈 chapter is ~60k rows
IMPORT_TIMEOUT_S = 180
MAX_PDF_BYTES = 100 * 1024**2  # 표준품셈 원문 PDF
PDF_TIMEOUT_S = 300  # up to 150 pages of tables
MAX_REPORTED = 30  # error lines returned at once
KST = ZoneInfo("Asia/Seoul")  # business dates (effective_from) are Korean calendar days

Code = Annotated[str, Field(pattern=r"^[A-Za-z0-9._\-]{1,40}$")]
# price items are named by the shop's own labour/machine groups (often Korean, e.g. 레이저)
ItemCode = Annotated[str, Field(pattern=r"^[\w.\-]{1,40}$")]
# no control characters: PostgreSQL text refuses NUL (a 500, not a 422)
Text100 = Annotated[str, Field(min_length=1, max_length=100, pattern=r"^[^\x00-\x1f\x7f]*$")]
Money = Annotated[Decimal, Field(ge=0, max_digits=18, decimal_places=2, allow_inf_nan=False)]
Rate = Annotated[Decimal, Field(ge=0, le=1, max_digits=7, decimal_places=6, allow_inf_nan=False)]
Mm = Annotated[Decimal, Field(ge=0, max_digits=10, decimal_places=3, allow_inf_nan=False)]
Param = Annotated[float, Field(allow_inf_nan=False, ge=-1e9, le=1e9)]
# metric names produced by FN-14 (2D) and FN-15 (3D); process rules may only consume these
Metric = Literal[
    "cutting_length_mm",
    "hole_count",
    "punch_hole_count",
    "bend_count",
    "bend_length_mm",
    "net_area_mm2",
    "surface_area_mm2",
    "volume_mm3",
    "part_qty",
    # Track 8 P4-1: 3D machining (holes from the hole features, stock with its allowance)
    "drill_length_mm",
    "tap_count",
    "tap_length_mm",
    "counterbore_count",
    "countersink_count",
    "stock_volume_mm3",
    "removed_volume_mm3",
    "mill_removed_volume_mm3",
    "turn_removed_volume_mm3",
    "stock_diameter_mm",
    "stock_length_mm",
    # Track 9 Q3: sheet metal bodies (flat pattern)
    "sheet_cut_length_mm",
    "pierce_count",
    "sheet_bend_count",
    "sheet_bend_length_mm",
    "blank_area_mm2",
    # plan §23 S5
    "sheet_hem_count",
    "sheet_acute_bend_count",
    "sheet_bend_setup_count",
    "sheet_form_count",
]
METRIC_NAMES = (*get_args(Metric), "thickness_mm")  # a formula may read any metric
TITLE_FIELDS = ("part_no", "part_name", "material", "thickness_mm", "qty")
LAYER_TARGETS = ("CUT", "BEND", "IGNORE")


class _Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")


class MaterialIn(_Strict):
    material_code: Code
    material_name: Text100 | None = None
    thickness_min_mm: Mm | None = None
    thickness_max_mm: Mm | None = None
    density_g_cm3: Annotated[
        Decimal, Field(gt=0, le=30, max_digits=10, decimal_places=4, allow_inf_nan=False)
    ]
    unit_price_per_kg: Money | None = None
    scrap_rate: Rate | None = None
    valid_until: date | None = None  # a quote after this day warns QUOTE_PRICE_EXPIRED

    @model_validator(mode="after")
    def _range(self) -> "MaterialIn":
        lo, hi = self.thickness_min_mm, self.thickness_max_mm
        if lo is not None and hi is not None and hi < lo:
            raise ValueError("thickness_max_mm < thickness_min_mm")
        return self


class PriceItemIn(_Strict):
    item_code: ItemCode
    item_type: Literal["LABOR", "MACHINE", "OUTSOURCE", "PURCHASE"]  # PURCHASE: standard parts
    unit: Annotated[str, Field(min_length=1, max_length=20)]
    unit_price: Money | None = None
    valid_until: date | None = None


class ProcessRuleIn(_Strict):
    rule_code: Code
    process_code: Code
    process_name: Text100 | None = None
    input_metric: Metric
    # ponytail: stored as text, evaluated by the S9 rule engine (safe AST evaluator), not here
    formula_text: Annotated[str, Field(min_length=1, max_length=500)]
    params: Annotated[dict[Code, Param], Field(max_length=50)] = {}
    labor_item_code: ItemCode | None = None
    machine_item_code: ItemCode | None = None

    @model_validator(mode="after")
    def _formula(self) -> "ProcessRuleIn":
        try:
            unknown = formula.names(self.formula_text) - set(self.params) - set(METRIC_NAMES)
        except formula.FormulaError as e:
            raise ValueError(str(e)) from None
        if unknown:
            raise ValueError(f"unknown names in formula: {', '.join(sorted(unknown))}")
        # a param named like a metric would silently replace the drawing's value
        if clash := set(self.params) & set(METRIC_NAMES):
            raise ValueError(f"params may not reuse metric names: {', '.join(sorted(clash))}")
        return self


class CostRatiosIn(_Strict):
    overhead_basis: Literal["MACHINE_HOUR", "LABOR_RATIO"]
    overhead_rate: Rate | None = None
    admin_rate: Rate | None = None
    profit_rate: Rate | None = None
    vat_rate: Rate = Decimal("0.1")
    rounding_rule: Literal["FLOOR", "HALF_UP", "CEILING"]
    rounding_unit: Literal[1, 10, 100, 1000]
    rounding_scope: Literal["LINE", "TOTAL"]
    # plate weight: net area, bounding rect, or the plate share of a nested part (plan §23 S5)
    material_basis: Literal["NET", "BBOX", "NEST"] = "NET"
    # 공사원가계산서 (construction quotes): 간접노무비 = 직접노무비 × rate,
    # 간접공사비 = (재료비 + 노무비) × rate
    indirect_labor_rate: Rate | None = None
    indirect_cost_rate: Rate | None = None
    # 3D stock (Track 8 P4-1): allowance on each side of the bounding box / round bar
    stock_allowance_mm: Annotated[
        Decimal, Field(ge=0, le=100, max_digits=8, decimal_places=3, allow_inf_nan=False)
    ] = Decimal(2)


class MappingRuleIn(_Strict):
    rule_type: Literal["LAYER", "LINETYPE", "TITLE_TAG", "PUNCH_MAX_DIA", "QTO_LAYER"]
    target: Annotated[str, Field(min_length=1, max_length=40)]
    pattern: Annotated[str, Field(min_length=1, max_length=100)]

    @model_validator(mode="after")
    def _target(self) -> "MappingRuleIn":
        if self.rule_type in ("LAYER", "LINETYPE") and self.target not in LAYER_TARGETS:
            raise ValueError(f"target must be one of {LAYER_TARGETS}")
        if self.rule_type == "QTO_LAYER" and self.target not in QTO_ROLES:
            raise ValueError(f"target must be one of {QTO_ROLES}")
        if self.rule_type == "TITLE_TAG" and self.target not in TITLE_FIELDS:
            raise ValueError(f"target must be one of {TITLE_FIELDS}")
        if self.rule_type == "PUNCH_MAX_DIA":
            if self.target != "HOLE":
                raise ValueError("target must be HOLE")
            try:
                ok = 0 < float(self.pattern) < 1000
            except ValueError:
                ok = False
            if not ok:
                raise ValueError("pattern must be a diameter in mm")
        return self


class WorkItemIn(_Strict):
    """공종 단가: 수량 = qty_formula(QTO measures), 재료비 = 수량 × (1 + 손실률) × 재료단가,
    노무비 = 수량 × 노무단가, 경비 = 수량 × 경비단가. A price of 0 means 'not part of this item'."""

    item_code: ItemCode
    item_name: Text100
    spec: Text100 | None = None
    work_category: Annotated[str, Field(min_length=1, max_length=40)]
    unit: Annotated[str, Field(min_length=1, max_length=20)]
    qty_formula: Annotated[str, Field(min_length=1, max_length=500)]
    loss_rate: Rate | None = None
    material_price: Money | None = None
    labor_price: Money | None = None
    expense_price: Money | None = None
    valid_until: date | None = None
    # Track 8 P4-6: priced from this 표준품셈 item (resources x prices) instead of the prices above
    costbook_item_code: Code | None = None

    @model_validator(mode="after")
    def _formula(self) -> "WorkItemIn":
        if self.costbook_item_code and any(
            p is not None for p in (self.material_price, self.labor_price, self.expense_price)
        ):
            raise ValueError("a work item priced from the costbook has no prices of its own")
        if self.item_code in ("INDIRECT_LABOR", "INDIRECT_COST"):  # the ratio lines' codes
            raise ValueError("item_code is reserved")
        try:
            unknown = {
                n for n in formula.names(self.qty_formula) - set(QTO_NAMES) if not OBJ_NAME.match(n)
            }
        except formula.FormulaError as e:
            raise ValueError(str(e)) from None
        if unknown:
            raise ValueError(f"unknown names in qty_formula: {', '.join(sorted(unknown))}")
        return self


class AdjustFactorIn(_Strict):
    factor_type: Literal["REGION", "ESCALATION"]
    code: ItemCode
    factor: Annotated[
        Decimal, Field(gt=0, le=10, max_digits=8, decimal_places=6, allow_inf_nan=False)
    ]
    note: Text100 | None = None


class CamToolIn(_Strict):
    """plan §24 C1: one row of the CAM tool / cutting-condition master."""

    tool_code: Code
    tool_type: Literal[
        "ENDMILL_FLAT", "ENDMILL_BALL", "DRILL", "CHAMFER", "FACEMILL", "LASER_NOZZLE"
    ]
    diameter_mm: Annotated[
        Decimal, Field(gt=0, le=500, max_digits=8, decimal_places=3, allow_inf_nan=False)
    ]
    flutes: Annotated[int, Field(ge=1, le=32)] = 2
    material_group: Annotated[
        str, Field(min_length=1, max_length=32, pattern=r"^[^\x00-\x1f\x7f]*$")
    ] = "STEEL"
    spindle_rpm: Annotated[int, Field(ge=100, le=60000)]
    feed_xy_mm_min: Annotated[
        Decimal, Field(gt=0, le=100000, max_digits=10, decimal_places=2, allow_inf_nan=False)
    ]
    feed_z_mm_min: Annotated[
        Decimal, Field(gt=0, le=100000, max_digits=10, decimal_places=2, allow_inf_nan=False)
    ]
    stepdown_mm: Annotated[
        Decimal, Field(gt=0, le=100, max_digits=8, decimal_places=3, allow_inf_nan=False)
    ]
    stepover_ratio: Annotated[
        Decimal,
        Field(
            ge=Decimal("0.05"),
            le=Decimal("0.95"),
            max_digits=4,
            decimal_places=3,
            allow_inf_nan=False,
        ),
    ]
    laser_power_pct: (
        Annotated[Decimal, Field(gt=0, le=100, max_digits=5, decimal_places=2, allow_inf_nan=False)]
        | None
    ) = None


class SheetBendIn(_Strict):
    """plan §23 S1: one row of the sheet metal bend table (material x thickness)."""

    material_code: Code
    thickness_mm: Annotated[
        Decimal, Field(gt=0, le=50, max_digits=10, decimal_places=3, allow_inf_nan=False)
    ]
    inner_radius_mm: Annotated[  # as a sheet feature's own radius (0.01 mm or more)
        Decimal,
        Field(ge=Decimal("0.01"), le=1000, max_digits=10, decimal_places=3, allow_inf_nan=False),
    ]
    k_factor: (
        Annotated[Decimal, Field(ge=0, le=1, max_digits=5, decimal_places=4, allow_inf_nan=False)]
        | None
    ) = None
    # 90-degree bend deduction (outside setback x 2 - flat length): a K-factor is derived from it
    bd90_mm: (
        Annotated[
            Decimal, Field(ge=0, le=1000, max_digits=10, decimal_places=4, allow_inf_nan=False)
        ]
        | None
    ) = None
    note: Text100 | None = None

    @model_validator(mode="after")
    def _one_of(self) -> "SheetBendIn":
        if self.k_factor is None and self.bd90_mm is None:
            raise ValueError("a bend row needs a K-factor or a 90-degree bend deduction")
        return self


ResourceType = Literal["LABOR", "MATERIAL", "EQUIPMENT"]


class CostbookItemIn(_Strict):
    """표준품셈 항목 (Track 8 P4-6) and where it comes from (notice, page, file hash, review)."""

    item_code: Code
    item_name: Text100
    spec: Text100 | None = None
    unit: Annotated[str, Field(min_length=1, max_length=20)]
    category: Annotated[str, Field(min_length=1, max_length=40)] | None = None
    notice_no: Annotated[str, Field(min_length=1, max_length=60)] | None = None
    effective_from: date | None = None
    page_no: Annotated[int, Field(ge=1, le=100_000)] | None = None
    source_sha256: Annotated[str, Field(pattern=r"^[0-9a-f]{64}$")] | None = None
    extract_method: Literal["MANUAL", "PDF", "OCR"] | None = None
    reviewer: Annotated[str, Field(min_length=1, max_length=40)] | None = None
    reviewed_at: date | None = None
    daily_output: (
        Annotated[
            Decimal, Field(gt=0, le=1e9, max_digits=18, decimal_places=6, allow_inf_nan=False)
        ]
        | None
    ) = None  # 시공량 per day: resource quantities are then per day (인/일)
    remark: (
        Annotated[
            str, Field(min_length=1, max_length=2000, pattern=r"^[^\x00-\x08\x0b-\x1f\x7f]*$")
        ]
        | None
    ) = None


class CostbookResourceIn(_Strict):
    """Labour (인), material or equipment (시간) per unit of a 품셈 item."""

    item_code: Code
    resource_type: ResourceType
    resource_code: Code
    qty_per_unit: Annotated[
        Decimal, Field(gt=0, le=1e9, max_digits=18, decimal_places=6, allow_inf_nan=False)
    ]
    percent_of: ResourceType | None = None  # 비율 input: qty_per_unit percent of that kind's amount

    @model_validator(mode="after")
    def _percent(self) -> "CostbookResourceIn":
        if self.percent_of and self.qty_per_unit > 100:
            raise ValueError("a percent input is at most 100")
        return self


class ResourcePriceIn(_Strict):
    """노임 (원/인) · 자재 · 기계경비 (원/시간) with its date and source."""

    resource_code: Code
    resource_type: ResourceType
    resource_name: Text100
    unit: Annotated[str, Field(min_length=1, max_length=20)]
    unit_price: Money | None = None
    price_date: date | None = None
    source: Text100 | None = None
    valid_until: date | None = None


class QtoObjectIn(_Strict):
    """Drawing object (P4-6c): entities on a layer / of a block measured as obj_<code>."""

    code: Annotated[str, Field(pattern=r"^[a-z][a-z0-9_]{0,29}$")]
    name: Text100
    layer_pattern: (
        Annotated[str, Field(min_length=1, max_length=200, pattern=r"^[^\x00-\x1f\x7f]*$")] | None
    ) = None
    block_pattern: (
        Annotated[str, Field(min_length=1, max_length=200, pattern=r"^[^\x00-\x1f\x7f]*$")] | None
    ) = None
    attribute: (
        Annotated[str, Field(min_length=1, max_length=60, pattern=r"^[^\x00-\x1f\x7f]*$")] | None
    ) = None
    quantity_type: Literal["LENGTH", "AREA", "VOLUME", "COUNT"]
    factor: Annotated[
        Decimal, Field(gt=0, le=1e6, max_digits=18, decimal_places=6, allow_inf_nan=False)
    ] = Decimal(1)
    waste_rate: Rate | None = None

    @model_validator(mode="after")
    def _where(self) -> "QtoObjectIn":
        if not (self.layer_pattern or self.block_pattern):
            raise ValueError("a drawing object needs a layer or a block pattern")
        return self


class BundleIn(_Strict):
    materials: Annotated[list[MaterialIn], Field(max_length=2000)] = []
    price_items: Annotated[list[PriceItemIn], Field(max_length=2000)] = []
    process_rules: Annotated[list[ProcessRuleIn], Field(max_length=2000)] = []
    cost_ratios: CostRatiosIn | None = None
    mapping_rules: Annotated[list[MappingRuleIn], Field(max_length=2000)] = []
    work_items: Annotated[list[WorkItemIn], Field(max_length=2000)] = []
    adjust_factors: Annotated[list[AdjustFactorIn], Field(max_length=200)] = []
    costbook_items: Annotated[list[CostbookItemIn], Field(max_length=MAX_COSTBOOK_ITEMS)] = []
    costbook_resources: Annotated[
        list[CostbookResourceIn], Field(max_length=MAX_COSTBOOK_RESOURCES)
    ] = []
    resource_prices: Annotated[list[ResourcePriceIn], Field(max_length=MAX_RESOURCE_PRICES)] = []
    qto_objects: Annotated[list[QtoObjectIn], Field(max_length=200)] = []
    sheet_bends: Annotated[list[SheetBendIn], Field(max_length=2000)] = []
    cam_tools: Annotated[list[CamToolIn], Field(max_length=500)] = []

    @model_validator(mode="after")
    def _costbook(self) -> "BundleIn":
        bends = {(b.material_code, b.thickness_mm) for b in self.sheet_bends}
        if len(bends) != len(self.sheet_bends):
            raise ValueError("one sheet bend row per material and thickness")
        if len({t.tool_code for t in self.cam_tools}) != len(self.cam_tools):
            raise ValueError("CAM tool codes must be unique")
        items = {i.item_code for i in self.costbook_items}
        if len(items) != len(self.costbook_items):
            raise ValueError("costbook item codes must be unique")
        prices = {p.resource_code: p.resource_type for p in self.resource_prices}
        dated = {(p.resource_code, p.price_date) for p in self.resource_prices}
        if len(dated) != len(self.resource_prices):
            raise ValueError("a resource has one price per date")
        if any(prices[p.resource_code] != p.resource_type for p in self.resource_prices):
            raise ValueError("a resource keeps one type across its price dates")
        seen = set()
        for r in self.costbook_resources:
            if r.item_code not in items:
                raise ValueError(f"costbook resource of unknown item {r.item_code}")
            if (r.item_code, r.resource_code) in seen:
                raise ValueError(f"{r.item_code}: resource {r.resource_code} twice")
            seen.add((r.item_code, r.resource_code))
            if (
                r.percent_of is None
                and prices.get(r.resource_code, r.resource_type) != r.resource_type
            ):
                raise ValueError(f"{r.resource_code}: resource type differs from its price")
        objs = {o.code for o in self.qto_objects}
        if len(objs) != len(self.qto_objects):
            raise ValueError("drawing object codes must be unique")
        for w in self.work_items:
            if w.costbook_item_code and w.costbook_item_code not in items:
                raise ValueError(f"{w.item_code}: unknown costbook item {w.costbook_item_code}")
            for n in formula.names(w.qty_formula):
                m = OBJ_NAME.match(n)
                if m and m[1] not in objs:
                    raise ValueError(f"{w.item_code}: unknown drawing object {m[1]}")
        return self


class VersionCreate(_Strict):
    version_code: Code
    effective_from: date
    note: Annotated[str, Field(max_length=500)] | None = None
    copy_from: Annotated[int, Field(ge=1)] | None = None


def _plain(v: Any) -> Any:
    return str(v) if isinstance(v, Decimal) else v  # amounts never pass through float


def _row(obj: Any, skip: tuple[str, ...] = ("version_id",)) -> dict[str, Any]:
    cols = obj.__table__.columns.keys()
    return {c: _plain(getattr(obj, c)) for c in cols if c not in skip}


def _version_out(v: MasterVersion) -> dict[str, Any]:
    return _row(v, ())


CHILD_MODELS: tuple[tuple[str, Any, str], ...] = (
    ("materials", Material, "material_id"),
    ("price_items", PriceItem, "price_item_id"),
    ("process_rules", ProcessRule, "process_rule_id"),
    ("mapping_rules", MappingRule, "mapping_rule_id"),
    ("work_items", WorkItem, "work_item_id"),
    ("adjust_factors", AdjustFactor, "adjust_factor_id"),
    ("costbook_items", CostbookItem, "costbook_item_id"),
    ("costbook_resources", CostbookResource, "costbook_resource_id"),
    ("resource_prices", ResourcePrice, "resource_price_id"),
    ("qto_objects", QtoObject, "qto_object_id"),
    ("sheet_bends", SheetBend, "sheet_bend_id"),
    ("cam_tools", CamToolRow, "tool_id"),
)


def _bundle(db: Db, v: MasterVersion) -> dict[str, Any]:
    out = _version_out(v)
    for key, model, pk in CHILD_MODELS:
        rows = db.scalars(select(model).where(model.version_id == v.version_id).order_by(pk))
        out[key] = [_row(r, ("version_id", pk)) for r in rows]
    ratios = db.get(CostRatios, v.version_id)
    out["cost_ratios"] = _row(ratios) if ratios else None
    return out


def _get(db: Db, version_id: int, lock: bool = False) -> MasterVersion:
    q = select(MasterVersion).where(MasterVersion.version_id == version_id)
    v = db.scalar(q.with_for_update() if lock else q)
    if v is None:
        raise ApiError(404, "MASTER_NOT_FOUND", "Master data version not found")
    return v


def _draft(db: Db, version_id: int) -> MasterVersion:
    v = _get(db, version_id, lock=True)
    if v.status != "DRAFT":
        raise ApiError(
            409, "MASTER_FROZEN", "Active master data cannot change; create a new version"
        )
    return v


def _replace(db: Db, version_id: int, b: BundleIn) -> None:
    for model in (*(m for _, m, _ in CHILD_MODELS), CostRatios):
        db.execute(delete(model).where(model.version_id == version_id))
    for key, model, _ in CHILD_MODELS:
        db.add_all(model(version_id=version_id, **r.model_dump()) for r in getattr(b, key))
    if b.cost_ratios:
        db.add(CostRatios(version_id=version_id, **b.cost_ratios.model_dump()))


def _missing(bundle: dict[str, Any]) -> list[str]:
    """What blocks activation: every price a quote could need must be filled in."""
    out: list[str] = []
    r = bundle["cost_ratios"]
    if r is None:
        out.append("cost_ratios")
    else:
        out += [f"cost_ratios.{k}" for k in ("admin_rate", "profit_rate") if r[k] is None]
        if r["overhead_basis"] == "LABOR_RATIO" and r["overhead_rate"] is None:
            out.append("cost_ratios.overhead_rate")
        if bundle["work_items"]:
            ks = ("indirect_labor_rate", "indirect_cost_rate")
            out += [f"cost_ratios.{k}" for k in ks if r[k] is None]
    for m in bundle["materials"]:
        out += [
            f"materials.{m['material_code']}.{k}"
            for k in ("unit_price_per_kg", "scrap_rate")
            if m[k] is None
        ]
    items = {p["item_code"] for p in bundle["price_items"]}
    out += [
        f"price_items.{p['item_code']}.unit_price"
        for p in bundle["price_items"]
        if p["unit_price"] is None
    ]
    for rule in bundle["process_rules"]:
        for k in ("labor_item_code", "machine_item_code"):
            if rule[k] and rule[k] not in items:
                out.append(f"process_rules.{rule['rule_code']}.{k}")
    priced = {p["resource_code"] for p in bundle["resource_prices"] if p["unit_price"] is not None}
    uses: dict[str, list[str]] = {}
    for r in bundle["costbook_resources"]:
        if r.get("percent_of") is None:  # a percent input has no price of its own
            uses.setdefault(r["item_code"], []).append(r["resource_code"])
    for w in bundle["work_items"]:
        if w["costbook_item_code"]:  # P4-6: every resource of its 품셈 item needs a price
            code = w["costbook_item_code"]
            if not uses.get(code):
                out.append(f"costbook_items.{code}.resources")
            out += [
                f"resource_prices.{c}.unit_price" for c in uses.get(code, []) if c not in priced
            ]
            continue
        out += [
            f"work_items.{w['item_code']}.{k}"
            for k in ("material_price", "labor_price", "expense_price")
            if w[k] is None
        ]
    if not bundle["materials"] and not bundle["work_items"]:  # nothing a quote could price
        out.append("materials")
    return out


@router.get("/api/master-versions")
def list_versions(user: CurrentUser, db: Db) -> Any:
    need(user, "ESTIMATOR")
    rows = db.scalars(select(MasterVersion).order_by(MasterVersion.effective_from.desc())).all()
    return body({"items": [_version_out(v) for v in rows], "total": len(rows)})


@router.get("/api/master-versions/current")
def current_version(user: CurrentUser, db: Db, on: date | None = None) -> Any:
    need(user, "ESTIMATOR")
    v = active_version(db, on or datetime.now(KST).date())
    if v is None:
        raise ApiError(404, "MASTER_NOT_FOUND", "No active master data for that date")
    return body(_bundle(db, v))


def active_version(db: Db, on: date) -> MasterVersion | None:
    q = (
        select(MasterVersion)
        .where(MasterVersion.status == "ACTIVE", MasterVersion.effective_from <= on)
        .order_by(MasterVersion.effective_from.desc(), MasterVersion.version_id.desc())
        .limit(1)
    )
    return db.scalar(q)


@router.post("/api/master-versions")
def create_version(req: VersionCreate, user: CurrentUser, db: Db) -> Any:
    need(user)  # ADMIN only
    if is_sample(req.version_code):  # the sample mark on a quote goes by this code
        raise ApiError(
            409,
            "MASTER_SAMPLE_CODE",
            f"{SAMPLE_CODE}로 시작하는 버전 코드는 샘플 단가 전용입니다",
        )
    if req.copy_from and is_sample(_get(db, req.copy_from).version_code):
        # a copy under another code would print made-up prices without the sample mark
        raise ApiError(
            409,
            "MASTER_SAMPLE_COPY",
            "샘플 단가는 복사할 수 없습니다. 빈 버전에 실제 단가를 넣으세요",
        )
    v = MasterVersion(
        version_code=req.version_code,
        effective_from=req.effective_from,
        note=req.note,
        created_by=user.user_id,
    )
    db.add(v)
    db.flush()
    if req.copy_from:
        src = _bundle(db, _get(db, req.copy_from))
        try:
            copied = BundleIn.model_validate({k: src[k] for k in BundleIn.model_fields})
        except ValidationError as e:  # an old version may predate today's validation rules
            raise ApiError(
                422, "MASTER_INVALID", "\n".join(_validation_lines(e)[:MAX_REPORTED])
            ) from None
        _replace(db, v.version_id, copied)
    db.commit()
    return body(_bundle(db, v))


SAMPLE_CODE = "SAMPLE"
SAMPLE_FILE = Path(__file__).resolve().parents[1] / "config" / "sample_master.json"


def is_sample(code: str) -> bool:
    """SAMPLE, or SAMPLE-2, -3... when the sample prices were put in again (an ACTIVE version is
    frozen, so a newer sample is a new version that wins by its higher id)."""
    return code == SAMPLE_CODE or code.startswith(f"{SAMPLE_CODE}-")


@router.post("/api/master-data/sample")  # own prefix: /master-versions/{id} shadows it
def create_sample(user: CurrentUser, db: Db) -> Any:
    """A new PC has no prices, so no quote can be made. This adds an ACTIVE version of made-up
    prices to try the flow; quotes from it are marked. Dated far back: any real version wins.
    While only samples exist it may run again, to bring in a newer sample file."""
    from core.quote_engine.machining import add_defaults

    need(user)  # ADMIN only
    codes = set(db.scalars(select(MasterVersion.version_code)))
    if any(not is_sample(c) for c in codes):
        raise ApiError(409, "MASTER_EXISTS", "기준정보가 이미 있어 샘플을 넣지 않았습니다")
    code, n = SAMPLE_CODE, 1
    while code in codes:
        n += 1
        code = f"{SAMPLE_CODE}-{n}"
    merged, _ = add_defaults(json.loads(SAMPLE_FILE.read_text(encoding="utf-8")))
    v = MasterVersion(
        version_code=code,
        effective_from=date(2000, 1, 1),
        note="샘플(가상) 단가: 기능 확인용, 실제 견적에 쓰지 마세요",
        created_by=user.user_id,
    )
    db.add(v)
    db.flush()
    _replace(db, v.version_id, BundleIn.model_validate(merged))
    db.flush()
    v.status, v.activated_at = "ACTIVE", func.now()
    db.commit()
    db.refresh(v)
    return body(_version_out(v))


@router.get("/api/master-versions/{a}/compare/{b}")
def compare_versions(
    a: int,
    b: int,
    user: CurrentUser,
    db: Db,
    match: Literal["code", "name"] = "code",
    format: Literal["json", "xlsx"] = "json",
) -> Any:
    """P6-4 개정 비교: 표준품셈 items, per-resource inputs and resource prices of version `a`
    (older) against `b`. match=name pairs items by name + spec when the editions' codes differ."""
    need(user, "ESTIMATOR")
    va, vb = _get(db, a), _get(db, b)
    result = diff_costbooks(_bundle(db, va), _bundle(db, vb), match)
    if format == "xlsx":
        return Response(
            render_xlsx(result, va.version_code, vb.version_code),
            media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            headers={"Content-Disposition": 'attachment; filename="costbook_compare.xlsx"'},
        )
    return body({"a": va.version_code, "b": vb.version_code, **result})


@router.get("/api/master-versions/{version_id}")
def get_version(version_id: int, user: CurrentUser, db: Db) -> Any:
    need(user, "ESTIMATOR")
    return body(_bundle(db, _get(db, version_id)))


@router.put("/api/master-versions/{version_id}")
def put_version(version_id: int, req: BundleIn, user: CurrentUser, db: Db) -> Any:
    need(user)
    v = _draft(db, version_id)
    _replace(db, version_id, req)
    db.commit()
    return body(_bundle(db, v))


@router.post("/api/master-versions/{version_id}/machining-defaults")
def machining_defaults(version_id: int, user: CurrentUser, db: Db) -> Any:
    """Track 8 P4-2: add the default machining rules and their prices (reference values) to a
    draft; codes the draft already has are left as they are."""
    from core.quote_engine.machining import add_defaults

    need(user)
    v = _draft(db, version_id)
    current = _bundle(db, v)
    merged, added = add_defaults(current)
    _replace(db, version_id, BundleIn.model_validate({k: merged[k] for k in BundleIn.model_fields}))
    db.commit()
    return body({**_bundle(db, v), "added": added})


@router.post("/api/master-versions/{version_id}/activate")
def activate_version(version_id: int, user: CurrentUser, db: Db) -> Any:
    need(user)
    v = _draft(db, version_id)
    missing = _missing(_bundle(db, v))
    if missing:
        raise ApiError(422, "MASTER_INCOMPLETE", "Missing: " + ", ".join(missing[:50]))
    v.status, v.activated_at = "ACTIVE", func.now()
    db.commit()
    db.refresh(v)
    return body(_version_out(v))


@router.delete("/api/master-versions/{version_id}")
def delete_version(version_id: int, user: CurrentUser, db: Db) -> Any:
    need(user)
    db.delete(_draft(db, version_id))
    db.commit()
    return body({"version_id": version_id})


LIST_NAMES = {
    "materials": "1_재질",
    "price_items": "3_임률/2_공정 기계경비/11_구매품단가",
    "process_rules": "2_공정",
    "mapping_rules": "5_레이어/6_표제란",
    "cost_ratios": "4_원가비율",
    "work_items": "9_공종단가",
    "adjust_factors": "10_보정계수",
    "costbook_items": "12_품셈항목",
    "costbook_resources": "13_품셈투입량",
    "resource_prices": "14_자원단가",
    "qto_objects": "15_도면객체",
    "sheet_bends": "16_판금절곡",
    "cam_tools": "17_공구절삭조건",
}


def _validation_lines(e: ValidationError) -> list[str]:
    out = []
    for err in e.errors():
        loc = [str(x) for x in err["loc"]]
        where = LIST_NAMES.get(loc[0], loc[0]) if loc else ""
        if len(loc) > 1 and loc[1].isdigit():
            where += f" {int(loc[1]) + 1}번째 항목"
        field = loc[-1] if len(loc) > 2 or (len(loc) == 2 and not loc[1].isdigit()) else ""
        out.append(f"{where} {field}: {err['msg']}".strip())
    return out


@router.post("/api/master-versions/{version_id}/import-xlsx")
# sync def: parsing runs in an isolated process; FastAPI keeps it off the event loop
def import_xlsx(
    version_id: int,
    user: CurrentUser,
    db: Db,
    file: UploadFile = File(...),  # noqa: B008
) -> Any:
    """G1 workbook (sheets 1-6) replaces the content of a DRAFT bundle."""
    need(user)
    _draft(db, version_id)
    if not (file.filename or "").lower().endswith(".xlsx"):
        raise ApiError(422, "G1_INVALID", "G1 양식(.xlsx) 파일만 가져올 수 있습니다")
    data = file.file.read(MAX_XLSX_BYTES + 1)
    if len(data) > MAX_XLSX_BYTES:
        raise ApiError(413, "FILE_TOO_LARGE", "File exceeds 20 MB")
    if not data.startswith(b"PK\x03\x04"):
        raise ApiError(422, "G1_INVALID", "엑셀(.xlsx) 파일이 아닙니다")
    with tempfile.TemporaryDirectory() as tmp:
        path = Path(tmp) / "g1.xlsx"
        path.write_bytes(data)
        try:
            text = run_isolated(
                parse_g1_job,
                str(path),
                timeout_s=IMPORT_TIMEOUT_S,
                fail=("G1_INVALID", "엑셀을 읽을 수 없습니다"),
            )
        except DxfError as e:
            raise ApiError(422, "G1_INVALID", e.message) from None
    result = json.loads(text)
    errors: list[str] = result["errors"]
    if not errors:
        try:
            bundle = BundleIn.model_validate(result["bundle"])
        except ValidationError as e:
            errors = _validation_lines(e)
    if errors:
        more = f"\n… 외 {len(errors) - MAX_REPORTED}건" if len(errors) > MAX_REPORTED else ""
        raise ApiError(422, "G1_INVALID", "\n".join(errors[:MAX_REPORTED]) + more)
    v = _draft(db, version_id)
    _replace(db, version_id, bundle)
    db.commit()
    return body({**_bundle(db, v), "warnings": result["warnings"]})


class CostbookReview(_Strict):
    reviewer: Annotated[str, Field(min_length=1, max_length=40, pattern=r"^[^\x00-\x1f\x7f]*$")]
    reviewed_at: date | None = None
    item_codes: Annotated[list[Code], Field(min_length=1, max_length=MAX_COSTBOOK_ITEMS)]


@router.post("/api/master-versions/{version_id}/costbook-review")
def costbook_review(version_id: int, req: CostbookReview, user: CurrentUser, db: Db) -> Any:
    """P6-3 검수 일괄 표시: the named person has checked these 품셈 items against the original
    pages. Only a draft changes; items already reviewed keep their reviewer unless listed again."""
    need(user)
    _draft(db, version_id)
    day = req.reviewed_at or datetime.now(KST).date()
    done = cast(
        "CursorResult[Any]",
        db.execute(
            update(CostbookItem)
            .where(
                CostbookItem.version_id == version_id, CostbookItem.item_code.in_(req.item_codes)
            )
            .values(reviewer=req.reviewer, reviewed_at=day)
        ),
    ).rowcount
    db.commit()
    return body({"reviewed": done, "reviewer": req.reviewer, "reviewed_at": day.isoformat()})


MAX_PRICE_FILE_BYTES = 20 * 1024**2
MAX_PRICE_FILES = 8
PRICE_FILES = (  # kind -> (extension, magic bytes, size limit)
    ("labor", ".pdf", b"%PDF-", MAX_PRICE_FILE_BYTES),
    ("materials", ".xlsx", b"PK\x03\x04", MAX_PRICE_FILE_BYTES),
    ("manual", ".csv", b"", 2 * 1024**2),
    ("machines", ".pdf", b"%PDF-", MAX_PRICE_FILE_BYTES),
)


@router.post("/api/master-versions/{version_id}/match-prices")
def match_prices(version_id: int, user: CurrentUser, db: Db) -> Any:
    """P6-7: a 품셈 resource without a price gets the prices of the imported row with the same name
    (same kind and unit, one candidate only); the rest is listed, never guessed."""
    need(user)
    _draft(db, version_id)
    rows = list(db.scalars(select(ResourcePrice).where(ResourcePrice.version_id == version_id)))
    cols = (
        "resource_code",
        "resource_type",
        "resource_name",
        "unit",
        "unit_price",
        "price_date",
        "source",
    )
    as_dict = [{c: getattr(r, c) for c in cols} for r in rows]
    has_price = {r["resource_code"] for r in as_dict if r["unit_price"] is not None}
    unpriced: dict[str, dict[str, Any]] = {}
    for r in as_dict:
        if r["resource_code"] not in has_price:
            unpriced.setdefault(r["resource_code"], r)
    new, report = price_match(
        list(unpriced.values()), [r for r in as_dict if r["unit_price"] is not None]
    )
    matched_codes = {n["resource_code"] for n in new}
    for old in rows:  # the empty draft row of a matched code is replaced by its priced copies
        if old.resource_code in matched_codes and old.unit_price is None:
            db.delete(old)
    for n in new:
        db.add(ResourcePrice(version_id=version_id, **n))
    db.commit()
    return body({k: {"count": len(v), "items": v[:100]} for k, v in report.items()})


@router.post("/api/master-versions/{version_id}/import-prices")
# sync def: every file is read in an isolated process (time and memory limited), off the event loop
def import_prices(
    version_id: int,
    user: CurrentUser,
    db: Db,
    labor: UploadFile | None = None,
    materials: list[UploadFile] | None = None,
    manual: UploadFile | None = None,
    machines: UploadFile | None = None,
    diesel_price: Annotated[Decimal | None, Form(gt=0, le=100_000)] = None,
    gasoline_price: Annotated[Decimal | None, Form(gt=0, le=100_000)] = None,
    heavy_oil_price: Annotated[Decimal | None, Form(gt=0, le=100_000)] = None,
    fuel_date: Annotated[date | None, Form()] = None,
) -> Any:
    """P6-6: 노임 PDF (시중노임단가), 자재 엑셀 (조달청 시설공통자재 가격정보) and a CSV list of prices
    are added to a DRAFT's 자원단가: a row with the same code and date is updated, others are added;
    what cannot be read is listed in `skipped`, never guessed."""
    need(user)
    _draft(db, version_id)
    given = {
        "labor": [labor] if labor else [],
        "materials": materials or [],
        "manual": [manual] if manual else [],
        "machines": [machines] if machines else [],
    }
    if machines and diesel_price is None:
        raise ApiError(
            422, "PRICE_FILE_INVALID", "기계경비를 계산하려면 경유 단가(원/ℓ)가 필요합니다"
        )
    if not any(given.values()) or sum(len(v) for v in given.values()) > MAX_PRICE_FILES:
        raise ApiError(422, "PRICE_FILE_INVALID", f"가져올 파일을 1~{MAX_PRICE_FILES}개 고르세요")
    parsed: list[tuple[str, dict[str, Any]]] = []
    with tempfile.TemporaryDirectory() as tmp:
        for kind, ext, magic, cap in PRICE_FILES:
            for n, up in enumerate(given[kind]):
                name = up.filename or ""
                data = up.file.read(cap + 1)
                if not name.lower().endswith(ext) or len(data) > cap or not data.startswith(magic):
                    raise ApiError(
                        422,
                        "PRICE_FILE_INVALID",
                        f"{name or kind}: {ext} 파일이 아니거나 너무 큽니다",
                    )
                path = Path(tmp) / f"{kind}{n}{ext}"
                path.write_bytes(data)
                try:
                    text = run_isolated(
                        import_job,
                        kind,
                        str(path),
                        timeout_s=IMPORT_TIMEOUT_S,
                        fail=("PRICE_FILE_INVALID", f"{name}: 읽을 수 없습니다"),
                    )
                except DxfError as e:
                    raise ApiError(422, "PRICE_FILE_INVALID", f"{name}: {e.message}") from None
                got = json.loads(text)
                if "error" in got:
                    raise ApiError(422, "PRICE_FILE_INVALID", f"{name}: {got['error']}")
                parsed.append((kind, got))
    existing = {
        (r.resource_code, r.price_date): r
        for r in db.scalars(select(ResourcePrice).where(ResourcePrice.version_id == version_id))
    }
    done: list[tuple[str, dict[str, Any]]] = []
    for kind, got in parsed:
        if kind != "machines":
            done.append((kind, got))
            continue
        day = (fuel_date or datetime.now(KST).date()).isoformat()
        fuels = {"경유": diesel_price, "휘발유": gasoline_price, "중유": heavy_oil_price}
        price: dict[str, Decimal] = {k: v for k, v in fuels.items() if v is not None}
        wage: dict[str, Decimal] = {}  # 운전사 노임: the newest price of each in this draft
        for who, code in WAGE_CODE.items():
            found: list[tuple[date, Decimal]] = []
            for key0, r in existing.items():
                if key0[0] == code and r.unit_price is not None:
                    found.append((r.price_date or date.min, Decimal(str(r.unit_price))))
            for k2, g2 in parsed:  # wages given in this same request
                for raw in g2["rows"] if k2 != "machines" else []:
                    if raw.get("resource_code") == code and raw.get("unit_price") is not None:
                        d0 = (
                            date.fromisoformat(str(raw["price_date"]))
                            if raw.get("price_date")
                            else date.min
                        )
                        found.append((d0, Decimal(str(raw["unit_price"]))))
            if found:
                wage[who] = max(found, key=lambda t: t[0])[1]
        calc = machine_compute(rows_from_json(got["rows"]), price, wage, day)
        ascii_name = {"경유": "DIESEL", "휘발유": "GASOLINE", "중유": "HEAVY-OIL"}
        fuel_rows = [
            {
                "resource_code": f"M-FUEL-{ascii_name[k]}",
                "resource_type": "MATERIAL",
                "resource_name": f"{k} (건설기계 주연료)",
                "unit": "L",
                "unit_price": str(v),
                "price_date": day,
                "source": "연료 단가(사용자 입력)",
            }
            for k, v in price.items()
        ]
        done.append((kind, {"rows": calc["rows"] + fuel_rows, "skipped": calc["skipped"]}))
    parsed = done
    kinds = {r.resource_code: r.resource_type for r in existing.values()}
    added = updated = 0
    skipped: list[str] = [m for _, g in parsed for m in g["skipped"]]
    for _, got in parsed:
        for raw in got["rows"]:
            try:
                row = ResourcePriceIn.model_validate(raw)
            except ValidationError:
                skipped.append(f"{raw.get('resource_code')}: 값이 올바르지 않음")
                continue
            if kinds.setdefault(row.resource_code, row.resource_type) != row.resource_type:
                skipped.append(f"{row.resource_code}: 같은 코드가 다른 구분으로 이미 있음")
                continue
            key = (row.resource_code, row.price_date)
            if (cur := existing.get(key)) is not None:
                for k, v in row.model_dump().items():
                    setattr(cur, k, v)
                updated += 1
            else:
                existing[key] = ResourcePrice(version_id=version_id, **row.model_dump())
                db.add(existing[key])
                added += 1
    if len(existing) > MAX_RESOURCE_PRICES:
        db.rollback()
        raise ApiError(
            422,
            "PRICE_LIMIT",
            f"자원단가가 {MAX_RESOURCE_PRICES}행을 넘습니다 (현재 {len(existing)})",
        )
    db.commit()
    return body(
        {
            "added": added,
            "updated": updated,
            "total": len(existing),
            "skipped": skipped[:100],
            "skipped_total": len(skipped),
        }
    )


@router.post("/api/master-data/costbook-draft")  # own prefix: /master-versions/{id} shadows it
# sync def: the PDF is read in an isolated process (time and memory limited), off the event loop
def costbook_draft(
    user: CurrentUser,
    file: UploadFile = File(...),  # noqa: B008
    page_from: Annotated[int, Form(ge=1, le=100_000)] = 1,
    page_to: Annotated[int, Form(ge=1, le=100_000)] = 100_000,
    notice: Annotated[str, Form(max_length=100)] = "",
    effective_from: Annotated[date | None, Form()] = None,
) -> Any:
    """P6-2: 표준품셈 PDF pages -> a G1 workbook with draft 품셈 rows (원문 쪽·SHA-256 filled in,
    검수자 empty) and a 추출점검 sheet. Nothing is stored; the person checks it, then imports it."""
    need(user, "ESTIMATOR")
    if not (file.filename or "").lower().endswith(".pdf"):
        raise ApiError(422, "PDF_INVALID", "표준품셈 PDF(.pdf) 파일만 올릴 수 있습니다")
    data = file.file.read(MAX_PDF_BYTES + 1)
    if len(data) > MAX_PDF_BYTES:
        raise ApiError(413, "FILE_TOO_LARGE", "File exceeds 100 MB")
    if not data.startswith(b"%PDF-"):
        raise ApiError(422, "PDF_INVALID", "PDF 파일이 아닙니다")
    options = json.dumps(
        {
            "page_from": page_from,
            "page_to": page_to,
            "notice": notice.strip() or None,
            "effective": effective_from.isoformat() if effective_from else None,
        }
    )
    with tempfile.TemporaryDirectory() as tmp:
        pdf, out = Path(tmp) / "src.pdf", Path(tmp) / "draft.xlsx"
        pdf.write_bytes(data)
        try:
            text = run_isolated(
                draft_job,
                str(pdf),
                str(out),
                options,
                timeout_s=PDF_TIMEOUT_S,
                fail=("PDF_INVALID", "PDF를 읽을 수 없습니다"),
            )
        except DxfError as e:
            raise ApiError(422 if e.http_status == 422 else 504, e.code, e.message) from None
        result = json.loads(text)
        if "error" in result:
            raise ApiError(422, "PDF_INVALID", result["error"])
        sheet = out.read_bytes()
    return Response(
        sheet,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={
            "Content-Disposition": 'attachment; filename="costbook_draft.xlsx"',
            "X-Draft-Items": str(result["items"]),
            "X-Draft-Resources": str(result["resources"]),
            "X-Draft-Issues": str(result["issues"]),
        },
    )


@router.get("/api/master-data/g1-template.xlsx")  # own prefix: /master-versions/{id} shadows it
def g1_template(user: CurrentUser) -> Any:
    """Blank G1 workbook, generated from the same definitions the importer reads."""
    need(user, "ESTIMATOR")
    with tempfile.TemporaryDirectory() as tmp:
        path = Path(tmp) / "g1.xlsx"
        build_template(str(path))
        data = path.read_bytes()
    return Response(
        data,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": 'attachment; filename="G1_input.xlsx"'},
    )
