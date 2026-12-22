"""FN-23 BOM: generate from the current DXF revision (blocks) or the 3D model (parts), map part
numbers by hand where the drawing has none, export CSV/JSON."""

import csv
import hashlib
import io
import json
from datetime import datetime
from typing import Annotated, Any, Literal

from fastapi import APIRouter
from fastapi.responses import Response
from pydantic import BaseModel, ConfigDict, StringConstraints
from sqlalchemy import func, select

from backend.api.auth import CurrentUser, Db, get_document, need
from backend.api.common import ApiError, body
from backend.api.routes_master import KST
from backend.api.routes_quote import METRIC_SLOTS, SLOT_WAIT_S, _bodies, _standard_parts
from backend.db.models import BomHeader, BomItem, Document, IntegrationJob, Project, Revision
from core.bom.dxf import PART_NO, bom_from_bodies, bom_job, clean, source_hash
from core.dxf.reader import DxfError, run_isolated

router = APIRouter()
ROLES = ("DESIGNER", "MANUFACTURING")
FORMULA_LEAD = ("=", "+", "-", "@", "\t", "\r")
EXPORT_COLS = (
    "item_no",
    "part_no",
    "part_name",
    "qty",
    "unit",
    "level",
    "mapping_status",
    "source_name",
)


class BomCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")
    source: Literal["REVISION", "MODEL"]


class ItemPatch(BaseModel):
    model_config = ConfigDict(extra="forbid")
    part_no: Annotated[str, StringConstraints(strip_whitespace=True, pattern=PART_NO)]
    part_name: Annotated[str, StringConstraints(strip_whitespace=True, max_length=200)] | None = (
        None
    )


def _out(db: Db, h: BomHeader) -> dict[str, Any]:
    items = db.scalars(
        select(BomItem).where(BomItem.bom_id == h.bom_id).order_by(BomItem.item_no)
    ).all()
    cols = lambda row: {c.key: getattr(row, c.key) for c in row.__table__.columns}
    return {
        **cols(h),
        "items": [cols(i) for i in items],
        "unmapped": sum(i.mapping_status == "UNMAPPED" for i in items),
    }


def _model_source(db: Db, doc: Document) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    """What a MODEL BOM counts, for creating it and for telling later whether it is outdated."""
    if doc.doc_type == "ASSEMBLY":  # Track 9 Q2: placed parts, counted per part document
        from backend.api.routes_assembly import assembly_bodies

        return assembly_bodies(db, doc.document_id)
    return _bodies(db, doc.document_id), _standard_parts(db, doc.document_id)


def _bom(db: Db, user: Any, bom_id: int) -> BomHeader:
    h = db.get(BomHeader, bom_id)
    try:
        if h is None:
            raise ApiError(404, "BOM_NOT_FOUND", "BOM not found")
        get_document(db, user, h.document_id)  # project membership
    except ApiError:
        raise ApiError(404, "BOM_NOT_FOUND", "BOM not found") from None
    return h


@router.post("/api/documents/{document_id}/boms")
# sync def: the DXF is parsed in an isolated worker
def create_bom(document_id: int, req: BomCreate, user: CurrentUser, db: Db) -> Any:
    from backend.api import main  # late: main imports the routers

    need(user, *ROLES)
    doc: Document = get_document(db, user, document_id)
    revision_id = None
    if req.source == "REVISION":
        if doc.current_revision_id is None:
            raise ApiError(409, "NO_REVISION", "Document has no revision")
        revision_id = doc.current_revision_id
        src = main.VAR_DIR / "uploads" / f"{revision_id}.dxf"
        if not src.is_file():
            raise ApiError(404, "REVISION_NOT_FOUND", "Revision not found")
        digest = hashlib.sha256(src.read_bytes()).hexdigest()
        if not METRIC_SLOTS.acquire(timeout=SLOT_WAIT_S):
            raise ApiError(503, "SERVER_BUSY", "Server busy, retry later")
        try:
            result = json.loads(
                run_isolated(bom_job, str(src), fail=("BOM_FAILED", "BOM 생성에 실패했습니다"))
            )
        finally:
            METRIC_SLOTS.release()
    else:
        bodies, standard = _model_source(db, doc)
        try:
            result = bom_from_bodies(bodies, standard)
        except DxfError as e:
            raise ApiError(422, e.code, e.message) from None
        if doc.doc_type == "ASSEMBLY":
            result["source_type"] = "ASSEMBLY"
        digest = source_hash(bodies, standard)
    if not result["items"]:
        raise ApiError(422, "BOM_EMPTY", "도면에 BOM으로 만들 블록/부품이 없습니다")
    bid = db.scalar(select(func.nextval("bom_headers_bom_id_seq")))
    h = BomHeader(
        bom_id=bid,
        bom_no=f"B-{datetime.now(KST):%Y%m%d}-{bid:06d}",
        project_id=doc.project_id,
        document_id=document_id,
        revision_id=revision_id,
        source_type=result["source_type"],
        source_hash=digest,
        warnings=result["warnings"],
        created_by=user.user_id,
    )
    db.add(h)
    db.flush()
    db.add_all(
        BomItem(bom_id=bid, item_no=n, **it) for n, it in enumerate(result["items"], start=1)
    )
    db.commit()
    return body(_out(db, h))


@router.get("/api/documents/{document_id}/boms")
def list_boms(document_id: int, user: CurrentUser, db: Db) -> Any:
    need(user, *ROLES)
    get_document(db, user, document_id)
    rows = db.scalars(
        select(BomHeader)
        .where(BomHeader.document_id == document_id)
        .order_by(BomHeader.bom_id.desc())
        .limit(100)  # ponytail: newest 100, add paging when a document collects more
    ).all()
    keys = ("bom_id", "bom_no", "revision_id", "source_type", "created_at")
    items = [{k: getattr(h, k) for k in keys} for h in rows]
    return body({"items": items, "total": len(items)})


@router.get("/api/boms/{bom_id}")
def get_bom(bom_id: int, user: CurrentUser, db: Db) -> Any:
    need(user, *ROLES)
    return body(_out(db, _bom(db, user, bom_id)))


@router.patch("/api/bom-items/{item_id}")
def map_item(item_id: int, req: ItemPatch, user: CurrentUser, db: Db) -> Any:
    """TC-91: a part number typed in by hand for a block the drawing did not label."""
    need(user, *ROLES)
    bom_id = db.scalar(select(BomItem.bom_id).where(BomItem.bom_item_id == item_id))
    if bom_id is None:
        raise ApiError(404, "BOM_NOT_FOUND", "BOM not found")
    h = _bom(db, user, bom_id)
    it = db.get(BomItem, item_id, with_for_update=True)
    assert it is not None
    if db.scalar(select(IntegrationJob.job_id).where(IntegrationJob.bom_id == bom_id).limit(1)):
        raise ApiError(
            409, "BOM_SENT", "ERP로 전송한 BOM은 바꿀 수 없습니다. BOM을 새로 생성하세요"
        )
    if it.mapping_status == "AUTO":  # read from the approved drawing: fix it there, not here
        raise ApiError(409, "BOM_ITEM_AUTO", "도면 속성에서 읽은 품번은 도면에서 수정하세요")
    it.part_no = req.part_no
    if req.part_name and (name := clean(req.part_name)):
        it.part_name = name
    it.mapping_status, it.mapped_by, it.mapped_at = "MANUAL", user.user_id, func.now()
    db.commit()  # the audit trigger keeps the old mapping
    return body(_out(db, h))


def _cell(v: Any) -> Any:
    # CSV opened in Excel: a leading = + - @ would run as a formula
    return "'" + v if isinstance(v, str) and v.startswith(FORMULA_LEAD) else v


@router.get("/api/boms/{bom_id}/export")
def export_bom(
    bom_id: int, user: CurrentUser, db: Db, format: Literal["csv", "json", "erp"] = "csv"
) -> Response:
    need(user, *ROLES)
    h = _bom(db, user, bom_id)
    data = _out(db, h)
    rows = [{k: it[k] for k in EXPORT_COLS} for it in data["items"]]
    if format == "erp":
        content, media, ext = _erp_xlsx(db, h, data), XLSX, "xlsx"
    elif format == "json":
        payload = {
            "bom_no": h.bom_no,
            "document_id": h.document_id,
            "revision_id": h.revision_id,
            "source_type": h.source_type,
            "items": rows,
        }
        content = json.dumps(payload, ensure_ascii=False, indent=2).encode()
        media, ext = "application/json", "json"
    else:
        buf = io.StringIO()
        w = csv.writer(buf)
        w.writerow(EXPORT_COLS)
        w.writerows([_cell(r[k]) for k in EXPORT_COLS] for r in rows)
        content = ("﻿" + buf.getvalue()).encode()  # BOM mark: Excel opens UTF-8 Korean
        media, ext = "text/csv; charset=utf-8", "csv"
    return Response(
        content,
        media_type=media,
        headers={
            "Content-Disposition": f'attachment; filename="{h.bom_no}{"-ERP" if format == "erp" else ""}.{ext}"',
            "Cache-Control": "no-store",
            "X-Content-Type-Options": "nosniff",
        },
    )


XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
ERP_COLS = (
    ("프로젝트코드", "project_code"),
    ("도면번호", "doc_no"),
    ("도면명", "title"),
    ("리비전", "revision_no"),
    ("BOM번호", "bom_no"),
    ("항목번호", "item_no"),
    ("품번", "part_no"),
    ("품명", "part_name"),
    ("수량", "qty"),
    ("단위", "unit"),
    ("레벨", "level"),
)


def _erp_xlsx(db: Db, h: BomHeader, data: dict[str, Any]) -> bytes:
    """Track 7 (FN-24): no live ERP link — a workbook a person uploads into the ERP. Same checks
    the transfer had, minus approval: the BOM of the current drawing/model, every part numbered."""
    from openpyxl import Workbook

    doc = db.get(Document, h.document_id)
    assert doc is not None
    current = (
        h.revision_id == doc.current_revision_id
        if h.revision_id is not None
        else h.source_hash == source_hash(*_model_source(db, doc))
    )
    if not current:
        raise ApiError(409, "BOM_OUTDATED", "현재 도면·모델에서 다시 생성한 BOM을 내보내세요")
    if data["unmapped"]:
        raise ApiError(409, "BOM_UNMAPPED", f"미매핑 품목 {data['unmapped']}건의 품번을 지정하세요")
    project = db.get(Project, doc.project_id)
    rev = db.get(Revision, h.revision_id) if h.revision_id else None
    head = {
        "project_code": project.project_code if project else None,
        "doc_no": doc.doc_no,
        "title": doc.title,
        "revision_no": rev.revision_no if rev else "3D",
        "bom_no": h.bom_no,
    }
    wb = Workbook()
    ws = wb.active
    assert ws is not None
    ws.title = "ERP_BOM"
    ws.append([label for label, _ in ERP_COLS])
    for it in data["items"]:
        ws.append([({**head, **it}).get(key) for _, key in ERP_COLS])
    for row in ws.iter_rows():
        for cell in row:
            if isinstance(cell.value, str):  # names come from drawings: never a formula
                cell.data_type = "s"
                cell.quotePrefix = cell.value.startswith(FORMULA_LEAD)
    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()
