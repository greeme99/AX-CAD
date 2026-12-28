"""ORM mirror of migrations/versions/ (the migrations are the schema source of truth)."""

import uuid
from datetime import date, datetime
from decimal import Decimal
from typing import Any, ClassVar

from sqlalchemy import BigInteger, DateTime, ForeignKey, LargeBinary, Numeric, Text, func
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column, relationship

ROLES = ("ADMIN", "DESIGNER", "ESTIMATOR", "REVIEWER", "MANUFACTURING", "VIEWER")


class Base(DeclarativeBase):
    type_annotation_map: ClassVar[dict[Any, Any]] = {
        datetime: DateTime(timezone=True),
        dict[str, Any]: JSONB,
    }


def _pk() -> Mapped[int]:
    return mapped_column(BigInteger, primary_key=True)


def _fk(target: str) -> Mapped[int]:
    return mapped_column(BigInteger, ForeignKey(target))


def _now() -> Mapped[datetime]:
    return mapped_column(server_default=func.now())


class User(Base):
    __tablename__ = "users"
    user_id: Mapped[int] = _pk()
    login_id: Mapped[str] = mapped_column(Text, unique=True)
    user_name: Mapped[str] = mapped_column(Text)
    password_hash: Mapped[str] = mapped_column(Text)
    is_active: Mapped[bool] = mapped_column(default=True)
    failed_login_count: Mapped[int] = mapped_column(default=0)
    locked_until: Mapped[datetime | None]
    created_at: Mapped[datetime] = _now()
    roles: Mapped[list["UserRole"]] = relationship(cascade="all, delete-orphan", lazy="selectin")

    @property
    def role_codes(self) -> list[str]:
        return sorted(r.role_code for r in self.roles)


class Role(Base):
    __tablename__ = "roles"
    role_code: Mapped[str] = mapped_column(Text, primary_key=True)


class UserRole(Base):
    __tablename__ = "user_roles"
    user_id: Mapped[int] = mapped_column(ForeignKey("users.user_id"), primary_key=True)
    role_code: Mapped[str] = mapped_column(ForeignKey("roles.role_code"), primary_key=True)


class Project(Base):
    __tablename__ = "projects"
    project_id: Mapped[int] = _pk()
    project_code: Mapped[str] = mapped_column(Text, unique=True)
    project_name: Mapped[str] = mapped_column(Text)
    customer_name: Mapped[str | None] = mapped_column(Text)
    status: Mapped[str] = mapped_column(Text, default="ACTIVE")
    needs_quote: Mapped[bool] = mapped_column(default=True)  # 0027: quote checks apply
    created_by: Mapped[int] = _fk("users.user_id")
    created_at: Mapped[datetime] = _now()


class UnderlayFile(Base):
    """A PDF/DWFx reference file of a project (2D underlay U1). The bytes live in the content-
    addressed store (var/underlays/<sha256>.<kind>); the same file is stored once per project."""

    __tablename__ = "underlay_files"
    underlay_id: Mapped[str] = mapped_column(Text, primary_key=True)
    project_id: Mapped[int] = _fk("projects.project_id")
    kind: Mapped[str] = mapped_column(Text)  # pdf | dwfx
    name: Mapped[str] = mapped_column(Text)
    sha256: Mapped[str] = mapped_column(Text)
    size_bytes: Mapped[int] = mapped_column(BigInteger)
    page_count: Mapped[int]
    pages: Mapped[list[dict[str, float]]] = mapped_column(JSONB)  # width/height in mm per page
    created_by: Mapped[int] = _fk("users.user_id")
    created_at: Mapped[datetime] = _now()


class ProjectMember(Base):
    __tablename__ = "project_members"
    project_id: Mapped[int] = mapped_column(ForeignKey("projects.project_id"), primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.user_id"), primary_key=True)


class Document(Base):
    __tablename__ = "documents"
    document_id: Mapped[int] = _pk()
    project_id: Mapped[int] = _fk("projects.project_id")
    doc_no: Mapped[str] = mapped_column(Text)
    doc_type: Mapped[str] = mapped_column(Text)
    title: Mapped[str] = mapped_column(Text)
    status: Mapped[str] = mapped_column(Text, default="DRAFT")
    needs_quote: Mapped[bool] = mapped_column(default=True)  # 0027: quote checks apply
    current_revision_id: Mapped[str | None] = mapped_column(
        Text, ForeignKey("document_revisions.revision_id", use_alter=True)
    )
    created_by: Mapped[int] = _fk("users.user_id")
    created_at: Mapped[datetime] = _now()


class Revision(Base):
    __tablename__ = "document_revisions"
    revision_id: Mapped[str] = mapped_column(Text, primary_key=True)
    document_id: Mapped[int] = _fk("documents.document_id")
    revision_no: Mapped[str] = mapped_column(Text)
    parent_revision_id: Mapped[str | None] = mapped_column(
        Text, ForeignKey("document_revisions.revision_id")
    )
    file_format: Mapped[str] = mapped_column(Text, default="DXF")
    checksum: Mapped[str] = mapped_column(Text)
    note: Mapped[str | None] = mapped_column(Text)
    created_by: Mapped[int] = _fk("users.user_id")
    created_at: Mapped[datetime] = _now()


class Approval(Base):
    __tablename__ = "approvals"
    approval_id: Mapped[int] = _pk()
    document_id: Mapped[int] = _fk("documents.document_id")
    revision_id: Mapped[str] = mapped_column(Text, ForeignKey("document_revisions.revision_id"))
    requested_by: Mapped[int] = _fk("users.user_id")
    approver_id: Mapped[int] = _fk("users.user_id")
    status: Mapped[str] = mapped_column(Text, default="PENDING")
    comment: Mapped[str | None] = mapped_column(Text)
    created_at: Mapped[datetime] = _now()
    decided_at: Mapped[datetime | None]


class Feature(Base):
    __tablename__ = "features"
    feature_id: Mapped[int] = _pk()
    document_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("documents.document_id", ondelete="CASCADE")
    )
    seq: Mapped[int]
    feature_type: Mapped[str] = mapped_column(Text)
    params: Mapped[dict[str, Any]]
    status: Mapped[str] = mapped_column(Text, default="OK")
    error_code: Mapped[str | None] = mapped_column(Text)
    brep_key: Mapped[str | None] = mapped_column(Text)
    metrics: Mapped[dict[str, Any] | None]
    suppressed: Mapped[bool] = mapped_column(default=False)  # P2-5: passes its base body on
    created_by: Mapped[int] = _fk("users.user_id")
    created_at: Mapped[datetime] = _now()
    updated_at: Mapped[datetime] = _now()


class AssemblyComponent(
    Base
):  # 0025/0037: a part body or rigid sub-assembly in an ASSEMBLY document
    __tablename__ = "assembly_components"
    component_id: Mapped[int] = _pk()
    document_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("documents.document_id", ondelete="CASCADE")
    )
    source_document_id: Mapped[int] = _fk("documents.document_id")
    source_feature_id: Mapped[int | None] = mapped_column(BigInteger, nullable=True)
    component_kind: Mapped[str] = mapped_column(Text, default="PART")
    name: Mapped[str] = mapped_column(Text)
    placement: Mapped[dict[str, Any]]
    fixed: Mapped[bool] = mapped_column(default=False)
    visible: Mapped[bool] = mapped_column(default=True)
    suppressed: Mapped[bool] = mapped_column(default=False)
    pattern_id: Mapped[int | None] = mapped_column(
        BigInteger, ForeignKey("assembly_patterns.pattern_id", ondelete="CASCADE"), nullable=True
    )
    pattern_index: Mapped[int | None] = mapped_column(nullable=True)
    mirrored_from_id: Mapped[int | None] = mapped_column(
        BigInteger,
        ForeignKey("assembly_components.component_id", ondelete="SET NULL"),
        nullable=True,
    )
    mirror_plane: Mapped[dict[str, Any] | None] = mapped_column(JSONB, nullable=True)
    seq: Mapped[int]
    created_by: Mapped[int] = _fk("users.user_id")
    created_at: Mapped[datetime] = _now()


class AssemblyPattern(Base):  # 0037: linear / circular component pattern
    __tablename__ = "assembly_patterns"
    pattern_id: Mapped[int] = _pk()
    document_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("documents.document_id", ondelete="CASCADE")
    )
    source_component_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("assembly_components.component_id", ondelete="CASCADE")
    )
    pattern_type: Mapped[str] = mapped_column(Text)
    params: Mapped[dict[str, Any]]
    created_by: Mapped[int] = _fk("users.user_id")
    created_at: Mapped[datetime] = _now()


class AssemblyIgnoredPair(Base):  # 0038: ignored interference / clearance component pair
    __tablename__ = "assembly_ignored_pairs"
    ignore_id: Mapped[int] = _pk()
    document_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("documents.document_id", ondelete="CASCADE")
    )
    comp_a_id: Mapped[int] = mapped_column(BigInteger)
    comp_b_id: Mapped[int] = mapped_column(BigInteger)
    reason: Mapped[str] = mapped_column(Text, default="")
    created_by: Mapped[int] = _fk("users.user_id")
    created_at: Mapped[datetime] = _now()


class AssemblyExplode(Base):  # 0038: multi-step exploded view (does not mutate base placements)
    __tablename__ = "assembly_explodes"
    explode_id: Mapped[int] = _pk()
    document_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("documents.document_id", ondelete="CASCADE")
    )
    name: Mapped[str] = mapped_column(Text)
    steps: Mapped[list[dict[str, Any]]] = mapped_column(JSONB, default=list)
    created_by: Mapped[int] = _fk("users.user_id")
    created_at: Mapped[datetime] = _now()


class AssemblyMate(Base):  # 0025: faces of two components tied together
    __tablename__ = "assembly_mates"
    mate_id: Mapped[int] = _pk()
    document_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("documents.document_id", ondelete="CASCADE")
    )
    mate_type: Mapped[str] = mapped_column(Text)
    a: Mapped[dict[str, Any]]
    b: Mapped[dict[str, Any]]
    value: Mapped[float | None]
    value_min: Mapped[float | None]
    value_max: Mapped[float | None]
    flip: Mapped[bool] = mapped_column(default=False)
    suppressed: Mapped[bool] = mapped_column(default=False)
    extra: Mapped[dict[str, Any] | None]
    status: Mapped[str] = mapped_column(Text, default="NEW")
    residual: Mapped[float | None]
    created_by: Mapped[int] = _fk("users.user_id")
    created_at: Mapped[datetime] = _now()


class AuditLog(Base):
    __tablename__ = "audit_logs"
    audit_log_id: Mapped[int] = _pk()
    object_type: Mapped[str] = mapped_column(Text)
    object_id: Mapped[str] = mapped_column(Text)
    action: Mapped[str] = mapped_column(Text)
    old_value: Mapped[dict[str, Any] | None]
    new_value: Mapped[dict[str, Any] | None]
    user_id: Mapped[int | None] = mapped_column(BigInteger)
    created_at: Mapped[datetime] = _now()


# --- master data (FN-16, migration 0005): versioned, frozen once ACTIVE ---


class MasterVersion(Base):
    __tablename__ = "master_versions"
    version_id: Mapped[int] = _pk()
    version_code: Mapped[str] = mapped_column(Text, unique=True)
    effective_from: Mapped[date]
    status: Mapped[str] = mapped_column(Text, default="DRAFT")
    note: Mapped[str | None] = mapped_column(Text)
    created_by: Mapped[int] = _fk("users.user_id")
    created_at: Mapped[datetime] = _now()
    activated_at: Mapped[datetime | None]


def _version_fk() -> Mapped[int]:
    return mapped_column(BigInteger, ForeignKey("master_versions.version_id", ondelete="CASCADE"))


class Material(Base):
    __tablename__ = "materials"
    material_id: Mapped[int] = _pk()
    version_id: Mapped[int] = _version_fk()
    material_code: Mapped[str] = mapped_column(Text)
    material_name: Mapped[str | None] = mapped_column(Text)
    thickness_min_mm: Mapped[Decimal | None] = mapped_column(Numeric(10, 3))
    thickness_max_mm: Mapped[Decimal | None] = mapped_column(Numeric(10, 3))
    density_g_cm3: Mapped[Decimal] = mapped_column(Numeric(10, 4))
    unit_price_per_kg: Mapped[Decimal | None] = mapped_column(Numeric(18, 2))
    scrap_rate: Mapped[Decimal | None] = mapped_column(Numeric(7, 6))
    valid_until: Mapped[date | None]


class PriceItem(Base):
    __tablename__ = "price_items"
    price_item_id: Mapped[int] = _pk()
    version_id: Mapped[int] = _version_fk()
    item_code: Mapped[str] = mapped_column(Text)
    item_type: Mapped[str] = mapped_column(Text)
    unit: Mapped[str] = mapped_column(Text)
    unit_price: Mapped[Decimal | None] = mapped_column(Numeric(18, 2))
    valid_until: Mapped[date | None]


class ProcessRule(Base):
    __tablename__ = "process_rules"
    process_rule_id: Mapped[int] = _pk()
    version_id: Mapped[int] = _version_fk()
    rule_code: Mapped[str] = mapped_column(Text)
    process_code: Mapped[str] = mapped_column(Text)
    process_name: Mapped[str | None] = mapped_column(Text)
    input_metric: Mapped[str] = mapped_column(Text)
    formula_text: Mapped[str] = mapped_column(Text)
    params: Mapped[dict[str, Any]] = mapped_column(default=dict)
    labor_item_code: Mapped[str | None] = mapped_column(Text)
    machine_item_code: Mapped[str | None] = mapped_column(Text)


class CostRatios(Base):
    __tablename__ = "cost_ratios"
    version_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("master_versions.version_id", ondelete="CASCADE"), primary_key=True
    )
    overhead_basis: Mapped[str] = mapped_column(Text)
    overhead_rate: Mapped[Decimal | None] = mapped_column(Numeric(7, 6))
    admin_rate: Mapped[Decimal | None] = mapped_column(Numeric(7, 6))
    profit_rate: Mapped[Decimal | None] = mapped_column(Numeric(7, 6))
    vat_rate: Mapped[Decimal] = mapped_column(Numeric(7, 6), default=Decimal("0.1"))
    rounding_rule: Mapped[str] = mapped_column(Text)
    rounding_unit: Mapped[int]
    rounding_scope: Mapped[str] = mapped_column(Text)
    material_basis: Mapped[str] = mapped_column(Text, default="NET")
    indirect_labor_rate: Mapped[Decimal | None] = mapped_column(Numeric(7, 6))  # 0016
    indirect_cost_rate: Mapped[Decimal | None] = mapped_column(Numeric(7, 6))
    stock_allowance_mm: Mapped[Decimal] = mapped_column(Numeric(8, 3), default=Decimal(2))  # 0021


class MappingRule(Base):
    __tablename__ = "mapping_rules"
    mapping_rule_id: Mapped[int] = _pk()
    version_id: Mapped[int] = _version_fk()
    rule_type: Mapped[str] = mapped_column(Text)
    target: Mapped[str] = mapped_column(Text)
    pattern: Mapped[str] = mapped_column(Text)


class WorkItem(Base):  # 0016: construction/MEP unit prices (공종 단가)
    __tablename__ = "work_items"
    work_item_id: Mapped[int] = _pk()
    version_id: Mapped[int] = _version_fk()
    item_code: Mapped[str] = mapped_column(Text)
    item_name: Mapped[str] = mapped_column(Text)
    spec: Mapped[str | None] = mapped_column(Text)
    work_category: Mapped[str] = mapped_column(Text)
    unit: Mapped[str] = mapped_column(Text)
    qty_formula: Mapped[str] = mapped_column(Text)
    loss_rate: Mapped[Decimal | None] = mapped_column(Numeric(7, 6))
    material_price: Mapped[Decimal | None] = mapped_column(Numeric(18, 2))
    labor_price: Mapped[Decimal | None] = mapped_column(Numeric(18, 2))
    expense_price: Mapped[Decimal | None] = mapped_column(Numeric(18, 2))
    valid_until: Mapped[date | None]
    costbook_item_code: Mapped[str | None] = mapped_column(Text)  # 0022: priced from the costbook


class CostbookItem(Base):  # 0022: 표준품셈 항목 and where it comes from
    __tablename__ = "costbook_items"
    costbook_item_id: Mapped[int] = _pk()
    version_id: Mapped[int] = _version_fk()
    item_code: Mapped[str] = mapped_column(Text)
    item_name: Mapped[str] = mapped_column(Text)
    spec: Mapped[str | None] = mapped_column(Text)
    unit: Mapped[str] = mapped_column(Text)
    category: Mapped[str | None] = mapped_column(Text)
    notice_no: Mapped[str | None] = mapped_column(Text)
    effective_from: Mapped[date | None]
    page_no: Mapped[int | None]
    source_sha256: Mapped[str | None] = mapped_column(Text)
    extract_method: Mapped[str | None] = mapped_column(Text)
    reviewer: Mapped[str | None] = mapped_column(Text)
    reviewed_at: Mapped[date | None]
    daily_output: Mapped[Decimal | None] = mapped_column(Numeric(18, 6))  # 0024: 시공량 per day
    remark: Mapped[str | None] = mapped_column(Text)  # 0024: the table's 비고 / [주] text


class CostbookResource(Base):  # 0022: labour / material / equipment per unit of an item
    __tablename__ = "costbook_resources"
    costbook_resource_id: Mapped[int] = _pk()
    version_id: Mapped[int] = _version_fk()
    item_code: Mapped[str] = mapped_column(Text)
    resource_type: Mapped[str] = mapped_column(Text)
    resource_code: Mapped[str] = mapped_column(Text)
    qty_per_unit: Mapped[Decimal] = mapped_column(Numeric(18, 6))  # a percent when percent_of
    percent_of: Mapped[str | None] = mapped_column(Text)  # 0023: 비율 input of this resource kind


class ResourcePrice(Base):  # 0022: 노임·자재·기계경비 unit prices
    __tablename__ = "resource_prices"
    resource_price_id: Mapped[int] = _pk()
    version_id: Mapped[int] = _version_fk()
    resource_code: Mapped[str] = mapped_column(Text)
    resource_type: Mapped[str] = mapped_column(Text)
    resource_name: Mapped[str] = mapped_column(Text)
    unit: Mapped[str] = mapped_column(Text)
    unit_price: Mapped[Decimal | None] = mapped_column(Numeric(18, 2))
    price_date: Mapped[date | None]
    source: Mapped[str | None] = mapped_column(Text)
    valid_until: Mapped[date | None]


class QtoObject(Base):  # 0022: drawing objects measured for construction quotes (obj_<code>)
    __tablename__ = "qto_objects"
    qto_object_id: Mapped[int] = _pk()
    version_id: Mapped[int] = _version_fk()
    code: Mapped[str] = mapped_column(Text)
    name: Mapped[str] = mapped_column(Text)
    layer_pattern: Mapped[str | None] = mapped_column(Text)
    block_pattern: Mapped[str | None] = mapped_column(Text)
    attribute: Mapped[str | None] = mapped_column(Text)
    quantity_type: Mapped[str] = mapped_column(Text)
    factor: Mapped[Decimal] = mapped_column(Numeric(18, 6), default=Decimal(1))
    waste_rate: Mapped[Decimal | None] = mapped_column(Numeric(7, 6))


class AdjustFactor(Base):  # 0016: region / escalation price factors
    __tablename__ = "adjust_factors"
    adjust_factor_id: Mapped[int] = _pk()
    version_id: Mapped[int] = _version_fk()
    factor_type: Mapped[str] = mapped_column(Text)
    code: Mapped[str] = mapped_column(Text)
    factor: Mapped[Decimal] = mapped_column(Numeric(8, 6))
    note: Mapped[str | None] = mapped_column(Text)


class SheetBend(Base):  # 0029 (plan §23 S1): material x thickness -> R, K or 90-degree BD
    __tablename__ = "sheet_bends"
    sheet_bend_id: Mapped[int] = _pk()
    version_id: Mapped[int] = _version_fk()
    material_code: Mapped[str] = mapped_column(Text)
    thickness_mm: Mapped[Decimal] = mapped_column(Numeric(10, 3))
    inner_radius_mm: Mapped[Decimal] = mapped_column(Numeric(10, 3))
    k_factor: Mapped[Decimal | None] = mapped_column(Numeric(5, 4))
    bd90_mm: Mapped[Decimal | None] = mapped_column(Numeric(10, 4))
    note: Mapped[str | None] = mapped_column(Text)


# --- quotes (FN-17/18, migration 0006) ---


class QuoteHeader(Base):
    __tablename__ = "quote_headers"
    quote_id: Mapped[int] = _pk()
    quote_no: Mapped[str] = mapped_column(Text, unique=True)
    project_id: Mapped[int] = _fk("projects.project_id")
    source_kind: Mapped[str] = mapped_column(Text)
    revision_id: Mapped[str | None] = mapped_column(
        Text, ForeignKey("document_revisions.revision_id")
    )
    document_id: Mapped[int] = _fk("documents.document_id")
    master_version_id: Mapped[int] = _fk("master_versions.version_id")
    inputs: Mapped[dict[str, Any]]
    metrics: Mapped[dict[str, Any]]
    status: Mapped[str] = mapped_column(Text, default="DRAFT")
    has_errors: Mapped[bool]
    material_cost: Mapped[Decimal] = mapped_column(Numeric(18, 2))
    labor_cost: Mapped[Decimal] = mapped_column(Numeric(18, 2))
    overhead_cost: Mapped[Decimal] = mapped_column(Numeric(18, 2))
    outsource_cost: Mapped[Decimal] = mapped_column(Numeric(18, 2))
    manufacturing_cost: Mapped[Decimal] = mapped_column(Numeric(18, 2))
    admin_cost: Mapped[Decimal] = mapped_column(Numeric(18, 2))
    total_cost: Mapped[Decimal] = mapped_column(Numeric(18, 2))
    profit: Mapped[Decimal] = mapped_column(Numeric(18, 2))
    supply_amount: Mapped[Decimal] = mapped_column(Numeric(18, 2))
    vat_amount: Mapped[Decimal] = mapped_column(Numeric(18, 2))
    total_amount: Mapped[Decimal] = mapped_column(Numeric(18, 2))
    created_by: Mapped[int] = _fk("users.user_id")
    created_at: Mapped[datetime] = _now()
    parent_quote_id: Mapped[int | None] = mapped_column(
        BigInteger, ForeignKey("quote_headers.quote_id")
    )
    revision_no: Mapped[int] = mapped_column(default=0)
    change_note: Mapped[str | None] = mapped_column(Text)


class QuoteLine(Base):
    __tablename__ = "quote_lines"
    quote_line_id: Mapped[int] = _pk()
    quote_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("quote_headers.quote_id", ondelete="CASCADE")
    )
    line_no: Mapped[int]
    cost_category: Mapped[str] = mapped_column(Text)
    item_code: Mapped[str] = mapped_column(Text)
    item_name: Mapped[str] = mapped_column(Text)
    unit: Mapped[str] = mapped_column(Text)
    calculated_qty: Mapped[Decimal] = mapped_column(Numeric(18, 6))
    calculated_unit_price: Mapped[Decimal | None] = mapped_column(Numeric(18, 2))
    calculated_amount: Mapped[Decimal | None] = mapped_column(Numeric(18, 2))
    excluded: Mapped[bool]
    override_qty: Mapped[Decimal | None] = mapped_column(Numeric(18, 6))
    override_unit_price: Mapped[Decimal | None] = mapped_column(Numeric(18, 2))
    override_amount: Mapped[Decimal | None] = mapped_column(Numeric(18, 2))
    override_reason: Mapped[str | None] = mapped_column(Text)
    overridden_by: Mapped[int | None] = mapped_column(BigInteger, ForeignKey("users.user_id"))
    overridden_at: Mapped[datetime | None]


class QuoteTrace(Base):
    __tablename__ = "quote_traces"
    quote_trace_id: Mapped[int] = _pk()
    quote_line_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("quote_lines.quote_line_id", ondelete="CASCADE")
    )
    source_kind: Mapped[str] = mapped_column(Text)
    sources: Mapped[list[str]] = mapped_column(JSONB)  # capped list of handles / feature ids
    source_count: Mapped[int]  # full number, the list may be shorter
    revision_id: Mapped[str | None] = mapped_column(
        Text, ForeignKey("document_revisions.revision_id")
    )
    rule_code: Mapped[str] = mapped_column(Text)
    price_item_code: Mapped[str | None] = mapped_column(Text)
    unit_price: Mapped[str | None] = mapped_column(Text)
    inputs: Mapped[dict[str, Any]]
    formula_text: Mapped[str] = mapped_column(Text)


class QuoteLog(Base):
    __tablename__ = "quote_validation_logs"
    log_id: Mapped[int] = _pk()
    quote_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("quote_headers.quote_id", ondelete="CASCADE")
    )
    severity: Mapped[str] = mapped_column(Text)
    code: Mapped[str] = mapped_column(Text)
    message: Mapped[str] = mapped_column(Text)


class QuoteApproval(Base):
    __tablename__ = "quote_approvals"
    approval_id: Mapped[int] = _pk()
    quote_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("quote_headers.quote_id", ondelete="CASCADE")
    )
    requested_by: Mapped[int] = _fk("users.user_id")
    approver_id: Mapped[int] = _fk("users.user_id")
    status: Mapped[str] = mapped_column(Text, default="PENDING")
    comment: Mapped[str | None] = mapped_column(Text)
    decision_comment: Mapped[str | None] = mapped_column(Text)
    decided_by: Mapped[int | None] = mapped_column(BigInteger, ForeignKey("users.user_id"))
    created_at: Mapped[datetime] = _now()
    decided_at: Mapped[datetime | None]


class QuoteReport(Base):
    __tablename__ = "quote_reports"
    report_id: Mapped[int] = _pk()
    quote_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("quote_headers.quote_id", ondelete="CASCADE")
    )
    format: Mapped[str] = mapped_column(Text)
    official: Mapped[bool]
    basis: Mapped[bool]
    sha256: Mapped[str] = mapped_column(Text)
    byte_size: Mapped[int]
    content: Mapped[bytes | None] = mapped_column(LargeBinary)  # official copies only (0010)
    created_by: Mapped[int] = _fk("users.user_id")
    created_at: Mapped[datetime] = _now()


# --- BOM (FN-23, migration 0011) ---


class BomHeader(Base):
    __tablename__ = "bom_headers"
    bom_id: Mapped[int] = _pk()
    bom_no: Mapped[str] = mapped_column(Text, unique=True)
    project_id: Mapped[int] = _fk("projects.project_id")
    document_id: Mapped[int] = _fk("documents.document_id")
    revision_id: Mapped[str | None] = mapped_column(
        Text, ForeignKey("document_revisions.revision_id")
    )
    source_type: Mapped[str] = mapped_column(Text)
    source_hash: Mapped[str] = mapped_column(Text)
    warnings: Mapped[list[str]] = mapped_column(JSONB)
    created_by: Mapped[int] = _fk("users.user_id")
    created_at: Mapped[datetime] = _now()


class BomItem(Base):
    __tablename__ = "bom_items"
    bom_item_id: Mapped[int] = _pk()
    bom_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("bom_headers.bom_id", ondelete="CASCADE")
    )
    item_no: Mapped[int]
    source_name: Mapped[str] = mapped_column(Text)
    part_no: Mapped[str | None] = mapped_column(Text)
    part_name: Mapped[str] = mapped_column(Text)
    qty: Mapped[int] = mapped_column(BigInteger)
    unit: Mapped[str] = mapped_column(Text)
    level: Mapped[int]
    mapping_status: Mapped[str] = mapped_column(Text)
    source_refs: Mapped[list[str]] = mapped_column(JSONB)
    mapped_by: Mapped[int | None] = mapped_column(BigInteger, ForeignKey("users.user_id"))
    mapped_at: Mapped[datetime | None]


class IntegrationJob(Base):
    __tablename__ = "integration_jobs"
    job_id: Mapped[int] = _pk()
    target_system: Mapped[str] = mapped_column(Text)
    job_type: Mapped[str] = mapped_column(Text)
    idempotency_key: Mapped[str] = mapped_column(Text, unique=True)
    project_id: Mapped[int] = _fk("projects.project_id")
    bom_id: Mapped[int] = _fk("bom_headers.bom_id")
    status: Mapped[str] = mapped_column(Text, default="PENDING")
    attempt_count: Mapped[int] = mapped_column(default=0)
    run_id: Mapped[uuid.UUID | None]
    request_payload: Mapped[dict[str, Any]]
    response_payload: Mapped[dict[str, Any] | None]
    last_error: Mapped[str | None] = mapped_column(Text)
    created_by: Mapped[int] = _fk("users.user_id")
    created_at: Mapped[datetime] = _now()
    updated_at: Mapped[datetime] = _now()


class CamToolRow(Base):
    __tablename__ = "cam_tools"
    tool_id: Mapped[int] = _pk()
    version_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("master_versions.version_id", ondelete="CASCADE")
    )
    tool_code: Mapped[str] = mapped_column(Text)
    tool_type: Mapped[str] = mapped_column(Text)
    diameter_mm: Mapped[Decimal] = mapped_column(Numeric(8, 3))
    flutes: Mapped[int] = mapped_column(default=2)
    material_group: Mapped[str] = mapped_column(Text, default="STEEL")
    spindle_rpm: Mapped[int]
    feed_xy_mm_min: Mapped[Decimal] = mapped_column(Numeric(10, 2))
    feed_z_mm_min: Mapped[Decimal] = mapped_column(Numeric(10, 2))
    stepdown_mm: Mapped[Decimal] = mapped_column(Numeric(8, 3))
    stepover_ratio: Mapped[Decimal] = mapped_column(Numeric(4, 3))
    laser_power_pct: Mapped[Decimal | None] = mapped_column(Numeric(5, 2))


class CamSetup(Base):
    __tablename__ = "cam_setups"
    setup_id: Mapped[int] = _pk()
    document_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("documents.document_id", ondelete="CASCADE")
    )
    feature_id: Mapped[int | None] = mapped_column(
        BigInteger, ForeignKey("features.feature_id", ondelete="SET NULL")
    )
    revision_id: Mapped[str | None] = mapped_column(
        Text, ForeignKey("document_revisions.revision_id", ondelete="SET NULL")
    )
    kind: Mapped[str] = mapped_column(Text)
    post_target: Mapped[str] = mapped_column(Text)
    wcs_origin: Mapped[list[float]] = mapped_column(JSONB, default=lambda: [0.0, 0.0, 0.0])
    safe_z_mm: Mapped[Decimal] = mapped_column(Numeric(8, 2), default=Decimal(20))
    stock_margin_mm: Mapped[Decimal] = mapped_column(Numeric(8, 2), default=Decimal(0))
    created_by: Mapped[int] = _fk("users.user_id")
    created_at: Mapped[datetime] = _now()


class CamOperation(Base):
    __tablename__ = "cam_operations"
    operation_id: Mapped[int] = _pk()
    setup_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("cam_setups.setup_id", ondelete="CASCADE")
    )
    seq: Mapped[int]
    op_type: Mapped[str] = mapped_column(Text)
    tool_code: Mapped[str] = mapped_column(Text)
    params: Mapped[dict[str, Any]] = mapped_column(JSONB, default=dict)
    status: Mapped[str] = mapped_column(Text, default="PENDING")
    error_code: Mapped[str | None] = mapped_column(Text)
    cycle_time_s: Mapped[Decimal | None] = mapped_column(Numeric(12, 2))
    cut_length_mm: Mapped[Decimal | None] = mapped_column(Numeric(12, 2))
    rapid_length_mm: Mapped[Decimal | None] = mapped_column(Numeric(12, 2))
    toolpath_path: Mapped[str | None] = mapped_column(Text)


class CaeStudy(Base):
    __tablename__ = "cae_studies"
    study_id: Mapped[int] = _pk()
    document_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("documents.document_id", ondelete="CASCADE")
    )
    feature_id: Mapped[int | None] = mapped_column(
        BigInteger, ForeignKey("features.feature_id", ondelete="SET NULL")
    )
    material_code: Mapped[str] = mapped_column(Text, default="STEEL")
    youngs_modulus_mpa: Mapped[Decimal] = mapped_column(Numeric(12, 2))
    poissons_ratio: Mapped[Decimal] = mapped_column(Numeric(5, 4))
    yield_strength_mpa: Mapped[Decimal] = mapped_column(Numeric(10, 2))
    mesh_size_mm: Mapped[Decimal] = mapped_column(Numeric(8, 3))
    restraints: Mapped[list[dict[str, Any]]] = mapped_column(JSONB, default=list)
    loads: Mapped[list[dict[str, Any]]] = mapped_column(JSONB, default=list)
    status: Mapped[str] = mapped_column(Text, default="PENDING")
    error_code: Mapped[str | None] = mapped_column(Text)
    node_count: Mapped[int | None]
    element_count: Mapped[int | None]
    max_disp_mm: Mapped[Decimal | None] = mapped_column(Numeric(12, 6))
    max_von_mises_mpa: Mapped[Decimal | None] = mapped_column(Numeric(12, 4))
    min_safety_factor: Mapped[Decimal | None] = mapped_column(Numeric(12, 4))
    result_path: Mapped[str | None] = mapped_column(Text)
    analysis_type: Mapped[str] = mapped_column(Text, default="STATIC")
    element_order: Mapped[int] = mapped_column(default=1)
    density_kg_m3: Mapped[Decimal] = mapped_column(Numeric(10, 2), default=Decimal(7850))
    thermal_conductivity_w_mk: Mapped[Decimal] = mapped_column(
        Numeric(10, 4), default=Decimal("50.0")
    )
    thermal_expansion_1_k: Mapped[Decimal] = mapped_column(
        Numeric(12, 9), default=Decimal("0.000012")
    )
    ambient_temp_c: Mapped[Decimal] = mapped_column(Numeric(8, 2), default=Decimal("20.0"))
    thermal_bcs: Mapped[list[dict[str, Any]]] = mapped_column(JSONB, default=list)
    mode_count: Mapped[int] = mapped_column(default=6)
    specific_heat_j_kgk: Mapped[Decimal] = mapped_column(Numeric(10, 2), default=Decimal("500.0"))
    tangent_modulus_mpa: Mapped[Decimal] = mapped_column(Numeric(12, 2), default=Decimal("10000.0"))
    time_end_s: Mapped[Decimal] = mapped_column(Numeric(10, 2), default=Decimal("60.0"))
    time_steps: Mapped[int] = mapped_column(default=10)
    contact_pairs: Mapped[list[dict[str, Any]]] = mapped_column(JSONB, default=list)
    summary_metrics: Mapped[dict[str, Any]] = mapped_column(JSONB, default=dict)
    created_by: Mapped[int] = _fk("users.user_id")
    created_at: Mapped[datetime] = _now()


class ConstructionPlan(Base):
    __tablename__ = "construction_plans"
    plan_id: Mapped[int] = _pk()
    project_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("projects.project_id", ondelete="CASCADE")
    )
    name: Mapped[str] = mapped_column(Text)
    domain: Mapped[str] = mapped_column(Text)
    work_mode: Mapped[str] = mapped_column(Text, default="INSTALL")
    scale_qty: Mapped[Decimal] = mapped_column(Numeric(12, 2), default=Decimal("100.0"))
    scale_unit: Mapped[str] = mapped_column(Text, default="m2")
    cost_rates: Mapped[dict[str, Any]] = mapped_column(JSONB, default=dict)
    tasks: Mapped[list[dict[str, Any]]] = mapped_column(JSONB, default=list)
    last_simulation: Mapped[dict[str, Any] | None] = mapped_column(JSONB)
    created_by: Mapped[int] = _fk("users.user_id")
    created_at: Mapped[datetime] = _now()
    updated_at: Mapped[datetime] = _now()


class PlaybookProgress(Base):
    """12/28: a user's ticked playbook steps, {case id: [item indexes]} (0051)."""

    __tablename__ = "playbook_progress"
    user_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("users.user_id", ondelete="CASCADE"), primary_key=True
    )
    progress: Mapped[dict[str, Any]] = mapped_column(JSONB, default=dict)
    updated_at: Mapped[datetime] = _now()
