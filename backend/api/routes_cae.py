"""CAE E1~E3 Linear Static FEA API routes & PDF report (plan.md §24)."""

from __future__ import annotations

import io
import json
import threading
from decimal import Decimal
from pathlib import Path
from typing import Annotated, Any, Literal

from fastapi import APIRouter, Query
from fastapi.responses import JSONResponse, Response
from pydantic import BaseModel, ConfigDict, Field
from reportlab.lib.pagesizes import A4
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.pdfgen import canvas
from sqlalchemy import select
from sqlalchemy.orm import Session

from backend.api.auth import CurrentUser, Db, get_document, need
from backend.api.common import ApiError, body
from backend.db.models import CaeStudy, Feature
from backend.db.session import engine
from core.geometry.errors import GeomError
from core.geometry.worker import Job, run_kernel

router = APIRouter(tags=["cae"])
DISCLAIMER_KO = "선형 정적 근사 해석 참고용 (Linear Static Approximation - Reference Only)"
# meshing and solving run in a kernel worker: with OCCT, gmsh and a big mesh in the API process
# the 512 MB host went past its limit (12/28, a 6 m balcony slab at 100 mm)
SOLVE_JOB = Job("core.cae.study:solve_job")
# 12/28: the free host gives the worker about 0.15 CPU, so a thin-walled modal study takes minutes;
# the page asks for background=true and polls, since requests past about two minutes are cut
SOLVE_TIMEOUT_S = 600
# studies solving in a thread of this process (one uvicorn worker); after a restart they read PENDING
_RUNNING: set[int] = set()
_RUNNING_LOCK = threading.Lock()
# a worker killed for memory (the host's limit) or stopped at the timeout: say what to change
_STOPPED = {
    "GEOM_KERNEL_CRASH": (
        "CAE_OUT_OF_MEMORY",
        (
            "해석이 서버 메모리를 넘어 멈췄습니다. 요소 크기를 키우거나 해석 범위를 줄여 다시 해 보세요."
            " 고유진동수 해석은 같은 요소 크기의 정적 해석보다 메모리를 몇 배 더 씁니다."
        ),
    ),
    "GEOM_KERNEL_TIMEOUT": (
        "CAE_TIMEOUT",
        f"해석이 {SOLVE_TIMEOUT_S // 60}분 안에 끝나지 않아 멈췄습니다. 요소 크기를 키워 다시 해 보세요.",
    ),
}
_NUMBERS = (
    "youngs_modulus_mpa",
    "poissons_ratio",
    "yield_strength_mpa",
    "density_kg_m3",
    "thermal_conductivity_w_mk",
    "thermal_expansion_1_k",
    "ambient_temp_c",
    "specific_heat_j_kgk",
    "tangent_modulus_mpa",
    "time_end_s",
    "mesh_size_mm",
)


def _var() -> Path:
    from backend.api import main  # late: tests patch main.VAR_DIR

    return main.VAR_DIR


class CaeStudyCreateIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    feature_id: int | None = None
    analysis_type: Literal[
        "STATIC",
        "MODAL",
        "BUCKLING",
        "THERMAL",
        "THERMAL_STRUCTURAL",
        "CONTACT",
        "NONLINEAR_STATIC",
        "TRANSIENT_THERMAL",
    ] = "STATIC"
    element_order: Literal[1, 2] = 1
    material_code: str = Field(default="STEEL", min_length=1, max_length=32)
    youngs_modulus_mpa: float = Field(default=210_000.0, gt=0, le=1e7)
    poissons_ratio: float = Field(default=0.3, gt=0.0, lt=0.495)
    yield_strength_mpa: float = Field(default=250.0, gt=0, le=1e5)
    density_kg_m3: float = Field(default=7850.0, gt=0, le=30_000.0)
    thermal_conductivity_w_mk: float = Field(default=50.0, gt=0, le=5000.0)
    thermal_expansion_1_k: float = Field(default=12e-6, ge=0, le=1e-2)
    ambient_temp_c: float = Field(default=20.0, ge=-273.0, le=3000.0)
    specific_heat_j_kgk: float = Field(default=500.0, gt=0, le=20_000.0)
    tangent_modulus_mpa: float = Field(default=10_000.0, ge=0, le=1e7)
    time_end_s: float = Field(default=60.0, gt=0, le=86400.0)
    time_steps: int = Field(default=10, ge=1, le=500)
    mode_count: int = Field(default=6, ge=1, le=20)
    mesh_size_mm: float = Field(default=5.0, gt=0, le=500.0)
    restraints: list[dict[str, Any]] = Field(default_factory=list, max_length=50)
    loads: list[dict[str, Any]] = Field(default_factory=list, max_length=50)
    thermal_bcs: list[dict[str, Any]] = Field(default_factory=list, max_length=50)
    contact_pairs: list[dict[str, Any]] = Field(default_factory=list, max_length=50)


class CaeSolveIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    box_dims: list[float] | None = Field(default=None, min_length=3, max_length=3)
    # 12/28: answer 202 at once with status RUNNING and solve in a thread; poll GET /cae/studies/{id}
    background: bool = False


def _study_row(db: Db, study_id: int) -> CaeStudy:
    row = db.get(CaeStudy, study_id)
    if row is None:
        raise ApiError(404, "CAE_STUDY_NOT_FOUND", "CAE 해석 스터디를 찾을 수 없습니다")
    return row


def _study_dict(row: CaeStudy) -> dict[str, Any]:
    status = row.status
    with _RUNNING_LOCK:  # the table keeps PENDING while a thread of this process solves it
        if status == "PENDING" and row.study_id in _RUNNING:
            status = "RUNNING"
    return {
        "study_id": row.study_id,
        "document_id": row.document_id,
        "feature_id": row.feature_id,
        "analysis_type": row.analysis_type,
        "element_order": row.element_order,
        "material_code": row.material_code,
        "youngs_modulus_mpa": float(row.youngs_modulus_mpa),
        "poissons_ratio": float(row.poissons_ratio),
        "yield_strength_mpa": float(row.yield_strength_mpa),
        "density_kg_m3": float(row.density_kg_m3),
        "thermal_conductivity_w_mk": float(row.thermal_conductivity_w_mk),
        "thermal_expansion_1_k": float(row.thermal_expansion_1_k),
        "ambient_temp_c": float(row.ambient_temp_c),
        "specific_heat_j_kgk": float(row.specific_heat_j_kgk),
        "tangent_modulus_mpa": float(row.tangent_modulus_mpa),
        "time_end_s": float(row.time_end_s),
        "time_steps": row.time_steps,
        "mode_count": row.mode_count,
        "mesh_size_mm": float(row.mesh_size_mm),
        "restraints": row.restraints,
        "loads": row.loads,
        "thermal_bcs": row.thermal_bcs,
        "contact_pairs": row.contact_pairs,
        "status": status,
        "error_code": row.error_code,
        "node_count": row.node_count,
        "element_count": row.element_count,
        "max_disp_mm": None if row.max_disp_mm is None else float(row.max_disp_mm),
        "max_von_mises_mpa": None
        if row.max_von_mises_mpa is None
        else float(row.max_von_mises_mpa),
        "min_safety_factor": None
        if row.min_safety_factor is None
        else float(row.min_safety_factor),
        "summary_metrics": row.summary_metrics or {},
    }


@router.post("/api/documents/{doc_id}/cae/studies", status_code=201)
def create_cae_study(
    doc_id: int, payload: CaeStudyCreateIn, db: Db, user: CurrentUser
) -> dict[str, Any]:
    doc = get_document(db, user, doc_id, True)
    need(user, "DESIGNER", "ESTIMATOR")
    row = CaeStudy(
        document_id=doc.document_id,
        feature_id=payload.feature_id,
        analysis_type=payload.analysis_type,
        element_order=payload.element_order,
        material_code=payload.material_code,
        youngs_modulus_mpa=Decimal(str(payload.youngs_modulus_mpa)),
        poissons_ratio=Decimal(str(payload.poissons_ratio)),
        yield_strength_mpa=Decimal(str(payload.yield_strength_mpa)),
        density_kg_m3=Decimal(str(payload.density_kg_m3)),
        thermal_conductivity_w_mk=Decimal(str(payload.thermal_conductivity_w_mk)),
        thermal_expansion_1_k=Decimal(str(payload.thermal_expansion_1_k)),
        ambient_temp_c=Decimal(str(payload.ambient_temp_c)),
        specific_heat_j_kgk=Decimal(str(payload.specific_heat_j_kgk)),
        tangent_modulus_mpa=Decimal(str(payload.tangent_modulus_mpa)),
        time_end_s=Decimal(str(payload.time_end_s)),
        time_steps=payload.time_steps,
        mode_count=payload.mode_count,
        mesh_size_mm=Decimal(str(payload.mesh_size_mm)),
        restraints=payload.restraints,
        loads=payload.loads,
        thermal_bcs=payload.thermal_bcs,
        contact_pairs=payload.contact_pairs,
        status="PENDING",
        created_by=user.user_id,
    )
    db.add(row)
    db.commit()
    db.refresh(row)
    return body(_study_dict(row))


@router.post("/api/cae/studies/{study_id}/solve", response_model=None)
def solve_cae_study(
    study_id: int,
    db: Db,
    user: CurrentUser,
    payload: CaeSolveIn | None = None,
) -> dict[str, Any] | JSONResponse:
    from backend.api.routes_model import _feature_brep  # late: avoid import cycle

    row = _study_row(db, study_id)
    get_document(db, user, row.document_id, True)
    need(user, "DESIGNER", "ESTIMATOR")

    brep: bytes | None = None
    box_dims: list[float] | None = None
    if payload and payload.box_dims:
        box_dims = [float(v) for v in payload.box_dims]
    elif row.feature_id is not None:
        feat = db.get(Feature, row.feature_id)
        if feat is None or feat.document_id != row.document_id or feat.status != "OK":
            raise ApiError(422, "CAE_NO_BREP", "해석 대상 3D 피처 형상을 찾을 수 없습니다")
        try:
            brep = _feature_brep(db, feat, {})
        except GeomError as e:
            raise ApiError(422, e.code, str(e)) from e
    else:
        raise ApiError(422, "CAE_NO_BREP", "feature_id 또는 box_dims가 필요합니다")

    spec: dict[str, Any] = {
        "brep": brep,
        "box_dims": box_dims,
        "analysis_type": row.analysis_type,
        "element_order": row.element_order,
        "mode_count": row.mode_count,
        "time_steps": row.time_steps,
        "restraints": row.restraints or [],
        "loads": row.loads or [],
        "thermal_bcs": row.thermal_bcs,
        "contact_pairs": row.contact_pairs or [],
        **{k: float(getattr(row, k)) for k in _NUMBERS},
    }
    if payload and payload.background:
        with _RUNNING_LOCK:
            _RUNNING.add(study_id)
        row.status = "PENDING"  # reads as RUNNING while _RUNNING holds it (_study_dict)
        row.error_code = None
        db.commit()  # no transaction stays open while it solves
        threading.Thread(target=_solve_in_background, args=(study_id, spec), daemon=True).start()
        db.refresh(row)
        return JSONResponse(body(_study_dict(row)), status_code=202)

    db.commit()  # 12/28: an open transaction past the database's idle limit broke a long solve
    out, error = _run(spec)
    _store(row, out, error)
    db.commit()
    if error:
        raise ApiError(422, *error)
    db.refresh(row)
    return body(_study_dict(row))


def _run(spec: dict[str, Any]) -> tuple[dict[str, Any], tuple[str, str] | None]:
    """The solver's output, or the (code, message) it stopped with."""
    try:
        out: dict[str, Any] = run_kernel(SOLVE_JOB, spec, timeout_s=SOLVE_TIMEOUT_S)
    except GeomError as e:  # SERVER_BUSY and the rest: main.py handler (in the request)
        if e.code not in _STOPPED:
            raise
        return {}, _STOPPED[e.code]
    if "error" in out:
        return out, (out["error"]["code"], out["error"]["message"])
    return out, None


def _store(row: CaeStudy, out: dict[str, Any], error: tuple[str, str] | None) -> None:
    if error:
        row.status = "ERROR"
        row.error_code = error[0]
        row.summary_metrics = {"error_message": error[1]}
        return
    row.node_count = out["node_count"]
    row.element_count = out["element_count"]
    for key, fmt in (
        ("max_disp_mm", ".6f"),
        ("max_von_mises_mpa", ".4f"),
        ("min_safety_factor", ".4f"),
    ):
        if out[key] is not None:
            setattr(row, key, Decimal(f"{out[key]:{fmt}}"))

    out_dir = _var() / "cae" / str(row.study_id)
    out_dir.mkdir(parents=True, exist_ok=True)
    res_path = out_dir / "result.json"
    res_path.write_text(json.dumps(out["result"], allow_nan=False), encoding="utf-8")

    row.status = "SOLVED"
    row.error_code = None
    row.summary_metrics = out["summary"]
    row.result_path = str(res_path.relative_to(_var()))


def _solve_in_background(study_id: int, spec: dict[str, Any]) -> None:
    try:
        try:
            out, error = _run(spec)
        except GeomError as e:  # busy: another solve holds the kernel
            out, error = {}, (e.code, "다른 작업이 서버를 쓰고 있습니다. 잠시 뒤 다시 해 보세요.")
        except Exception:  # noqa: BLE001 - the study must not stay RUNNING
            out, error = {}, ("CAE_FAILED", "해석 중 서버 오류가 났습니다. 다시 해 보세요.")
        with Session(engine()) as db:
            row = db.get(CaeStudy, study_id)
            if row is not None:
                _store(row, out, error)
                db.commit()
    finally:
        with _RUNNING_LOCK:
            _RUNNING.discard(study_id)


@router.get("/api/documents/{doc_id}/cae/studies")
def list_cae_studies(
    doc_id: int,
    db: Db,
    user: CurrentUser,
    feature_id: Annotated[int | None, Query(ge=1)] = None,
    limit: Annotated[int, Query(ge=1, le=50)] = 20,
) -> dict[str, Any]:
    """12/23: the document's past studies, newest first, so a solved one can be opened again."""
    doc = get_document(db, user, doc_id)
    q = select(CaeStudy).where(CaeStudy.document_id == doc.document_id)
    if feature_id is not None:
        q = q.where(CaeStudy.feature_id == feature_id)
    rows = db.scalars(q.order_by(CaeStudy.created_at.desc(), CaeStudy.study_id.desc()).limit(limit))
    return body(
        {"studies": [{**_study_dict(r), "created_at": r.created_at.isoformat()} for r in rows]}
    )


@router.get("/api/cae/studies/{study_id}")
def get_cae_study(study_id: int, db: Db, user: CurrentUser) -> dict[str, Any]:
    row = _study_row(db, study_id)
    get_document(db, user, row.document_id)
    return body(_study_dict(row))


@router.get("/api/cae/studies/{study_id}/result")
def get_cae_result(study_id: int, db: Db, user: CurrentUser) -> dict[str, Any]:
    row = _study_row(db, study_id)
    get_document(db, user, row.document_id)
    if row.status != "SOLVED" or not row.result_path:
        raise ApiError(422, "CAE_NOT_SOLVED", "아직 풀이되지 않은 해석 스터디입니다")
    p = _var() / row.result_path
    if not p.is_file():
        raise ApiError(404, "CAE_RESULT_NOT_FOUND", "해석 결과 파일을 찾을 수 없습니다")
    data = json.loads(p.read_text(encoding="utf-8"))
    return body({"study_id": row.study_id, **data})


def _register_korean_font() -> str:
    font_path = Path(__file__).resolve().parents[1] / "assets" / "fonts" / "NanumGothic.ttf"
    if font_path.is_file():
        try:
            pdfmetrics.registerFont(TTFont("NanumGothic", str(font_path)))
            return "NanumGothic"
        except Exception:  # noqa: BLE001
            return "Helvetica"
    return "Helvetica"


@router.get("/api/cae/studies/{study_id}/report")
def download_cae_report(
    study_id: int,
    db: Db,
    user: CurrentUser,
    format: Literal["pdf"] = "pdf",
) -> Response:
    row = _study_row(db, study_id)
    doc = get_document(db, user, row.document_id)
    if row.status != "SOLVED":
        raise ApiError(422, "CAE_NOT_SOLVED", "해석 완료 후 보고서를 생성할 수 있습니다")

    buf = io.BytesIO()
    font_name = _register_korean_font()
    c = canvas.Canvas(buf, pagesize=A4)
    c.setTitle(f"AX-CAD CAE Report #{row.study_id} - {DISCLAIMER_KO}")
    c.setFont(font_name, 14)
    c.drawString(40, 800, f"AX-CAD 선형 정적 FEA 해석 보고서 (Study #{row.study_id})")
    c.setFont(font_name, 10)
    c.drawString(40, 778, f"주의: {DISCLAIMER_KO}")
    c.drawString(40, 755, f"문서 번호: {doc.doc_no} / 제목: {doc.title}")
    c.drawString(
        40,
        735,
        f"재질: {row.material_code} (E={row.youngs_modulus_mpa} MPa, v={row.poissons_ratio}, Sy={row.yield_strength_mpa} MPa)",
    )
    c.drawString(
        40,
        715,
        f"메시 통계: 절점 {row.node_count}개 / 4절점 사면체(Tet4) 요소 {row.element_count}개 (크기 {row.mesh_size_mm} mm)",
    )
    c.drawString(40, 690, f"최대 변위: {row.max_disp_mm} mm")
    c.drawString(40, 670, f"최대 von Mises 응력: {row.max_von_mises_mpa} MPa")
    c.drawString(40, 650, f"최소 안전율 (Safety Factor): {row.min_safety_factor}")
    c.showPage()
    c.save()

    return Response(
        content=buf.getvalue(),
        media_type="application/pdf",
        headers={"Content-Disposition": f'attachment; filename="cae-study-{row.study_id}.pdf"'},
    )
