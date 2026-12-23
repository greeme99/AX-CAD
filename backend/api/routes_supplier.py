"""12/22 점검 S6: the supplier block of official quotes (supplier.json) on a settings screen.

The file stays the single source (routes_quote.SUPPLIER_FILE, AXCAD_SUPPLIER_FILE). It is written
from the screen only where the install keeps it as its own file: the per-PC install's data folder.
The bundled sample inside the program (replaced by updates) and a read-only server mount
(deploy/compose.yaml ./config:/config:ro) answer SUPPLIER_READ_ONLY and stay file-managed."""

import json
import os
import uuid
from pathlib import Path
from typing import Annotated, Any

from fastapi import APIRouter
from pydantic import AfterValidator, BaseModel, ConfigDict, Field, StringConstraints

from backend.api import routes_quote
from backend.api.auth import CurrentUser, Db, need
from backend.api.common import ApiError, body
from backend.db.models import AuditLog

router = APIRouter()

BUNDLED = Path(__file__).resolve().parents[1] / "config" / "supplier.json"
FORMULA_START = ("=", "+", "@", "-", "\t", "\r")  # a spreadsheet reads these as a formula


def _plain(v: str) -> str:
    """One line of plain text: no control characters, nothing a spreadsheet runs as a formula
    (the values go into the XLSX quote, render_xlsx)."""
    if any(ord(c) < 32 or ord(c) == 127 for c in v):
        raise ValueError("줄바꿈·제어 문자는 쓸 수 없습니다")
    if v.startswith(FORMULA_START):
        raise ValueError("=, +, -, @로 시작할 수 없습니다")
    return v


# spaces are trimmed before the length check, so "  " is empty, not a name
Short = Annotated[
    str,
    StringConstraints(strip_whitespace=True, min_length=1, max_length=200),
    AfterValidator(_plain),
]
Term = Annotated[
    str, StringConstraints(strip_whitespace=True, max_length=500), AfterValidator(_plain)
]


class SupplierIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    company: Short
    business_no: str = Field(pattern=r"^\d{3}-\d{2}-\d{5}$")
    ceo: Short
    address: Short
    phone: Short
    email: Short
    validity_days: int = Field(ge=1, le=365)
    delivery: Term = ""
    payment: Term = ""
    note: Term = ""


def _writable(path: Path) -> bool:
    if path.resolve() == BUNDLED:
        return False  # the sample in the program folder: an update would put it back
    if path.exists():
        return os.access(path, os.W_OK) and os.access(path.parent, os.W_OK)
    return path.parent.is_dir() and os.access(path.parent, os.W_OK)


def _read(path: Path) -> dict[str, Any] | None:
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None
    return data if isinstance(data, dict) else None


@router.get("/api/supplier")
def get_supplier(user: CurrentUser) -> dict[str, Any]:
    """ADMIN or ESTIMATOR: what official quotes print, and whether this screen may change it."""
    need(user, "ESTIMATOR")
    path: Path = routes_quote.SUPPLIER_FILE
    try:
        sup, real = routes_quote._supplier()
        configured = True
    except ApiError:
        sup, real, configured = (_read(path) or {}), False, False
    keys = (*routes_quote.SUPPLIER_KEYS, "validity_days", *routes_quote.TERM_KEYS)
    return body(
        {
            "supplier": {k: sup.get(k) for k in keys},
            "configured": configured,
            "real": real,
            "writable": _writable(path),
        }
    )


@router.put("/api/supplier")
def put_supplier(payload: SupplierIn, db: Db, user: CurrentUser) -> dict[str, Any]:
    """ADMIN: replace supplier.json at once (temp file + rename), audited with the old values."""
    need(user)
    path: Path = routes_quote.SUPPLIER_FILE
    if not _writable(path):
        raise ApiError(
            409,
            "SUPPLIER_READ_ONLY",
            "이 설치에서는 공급자 정보를 서버의 supplier.json 파일로 관리합니다",
        )
    if payload.business_no == "000-00-00000":
        raise ApiError(422, "SUPPLIER_INVALID", "사업자등록번호를 확인하세요")
    new = payload.model_dump()
    old = _read(path)
    tmp = path.with_name(f".{path.name}.{uuid.uuid4().hex}.tmp")
    try:
        tmp.write_text(json.dumps(new, ensure_ascii=False, indent=2), encoding="utf-8")
        os.replace(tmp, path)
    except OSError:
        tmp.unlink(missing_ok=True)
        raise ApiError(
            409, "SUPPLIER_READ_ONLY", "공급자 설정 파일을 저장하지 못했습니다"
        ) from None
    db.add(
        AuditLog(
            object_type="supplier",
            object_id=path.name,
            action="UPDATE",
            old_value=old,
            new_value=new,
            user_id=user.user_id,
        )
    )
    db.commit()
    sup, real = routes_quote._supplier()
    return body({"supplier": sup, "configured": True, "real": real, "writable": True})
