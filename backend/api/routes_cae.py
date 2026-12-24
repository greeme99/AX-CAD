"""CAE E1~E3 Linear Static FEA API routes & PDF report (plan.md §24)."""

from __future__ import annotations

import io
import json
from decimal import Decimal
from pathlib import Path
from typing import Annotated, Any, Literal

from fastapi import APIRouter, Query
from fastapi.responses import Response
from pydantic import BaseModel, ConfigDict, Field
from reportlab.lib.pagesizes import A4
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.pdfgen import canvas
from sqlalchemy import select

from backend.api.auth import CurrentUser, Db, get_document, need
from backend.api.common import ApiError, body
from backend.db.models import CaeStudy, Feature
from core.cae.buckling import solve_buckling
from core.cae.contact import ContactBodySpec, ContactPairSpec, solve_contact_assembly
from core.cae.faces import attach_faces
from core.cae.fea import solve_linear_static
from core.cae.mesh import CaeError, generate_tet4_mesh
from core.cae.modal import solve_modal
from core.cae.nonlinear import solve_nonlinear_elastoplastic
from core.cae.tet10 import solve_tet10_static, upgrade_tet4_to_tet10
from core.cae.thermal import solve_thermal_and_stress, solve_transient_thermal
from core.geometry.errors import GeomError

router = APIRouter(tags=["cae"])
DISCLAIMER_KO = "선형 정적 근사 해석 참고용 (Linear Static Approximation - Reference Only)"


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


def _study_row(db: Db, study_id: int) -> CaeStudy:
    row = db.get(CaeStudy, study_id)
    if row is None:
        raise ApiError(404, "CAE_STUDY_NOT_FOUND", "CAE 해석 스터디를 찾을 수 없습니다")
    return row


def _study_dict(row: CaeStudy) -> dict[str, Any]:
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
        "status": row.status,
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


@router.post("/api/cae/studies/{study_id}/solve")
def solve_cae_study(
    study_id: int,
    db: Db,
    user: CurrentUser,
    payload: CaeSolveIn | None = None,
) -> dict[str, Any]:
    from backend.api.routes_model import _feature_brep  # late: avoid import cycle

    row = _study_row(db, study_id)
    get_document(db, user, row.document_id, True)
    need(user, "DESIGNER", "ESTIMATOR")

    shape = None
    box_dims: tuple[float, float, float] | None = None
    if payload and payload.box_dims:
        box_dims = (
            float(payload.box_dims[0]),
            float(payload.box_dims[1]),
            float(payload.box_dims[2]),
        )
    elif row.feature_id is not None:
        feat = db.get(Feature, row.feature_id)
        if feat is None or feat.document_id != row.document_id or feat.status != "OK":
            raise ApiError(422, "CAE_NO_BREP", "해석 대상 3D 피처 형상을 찾을 수 없습니다")
        try:
            from core.geometry.serialize import from_brep

            shape = from_brep(_feature_brep(db, feat, {}))
        except GeomError as e:
            raise ApiError(422, e.code, str(e)) from e
    else:
        raise ApiError(422, "CAE_NO_BREP", "feature_id 또는 box_dims가 필요합니다")

    try:
        mesh = generate_tet4_mesh(
            shape,
            float(row.mesh_size_mm),
            box_dims=box_dims,
        )
        # 12/23: faces picked in the 3D view become the faces themselves for node selection
        restraints = attach_faces(shape, row.restraints or [], float(row.mesh_size_mm))
        loads = attach_faces(shape, row.loads or [], float(row.mesh_size_mm))
        summary: dict[str, Any] = {}
        result_payload: dict[str, Any]
        if row.analysis_type == "MODAL":
            m_res, t10 = solve_modal(
                mesh,
                youngs_modulus_mpa=float(row.youngs_modulus_mpa),
                poissons_ratio=float(row.poissons_ratio),
                density_kg_m3=float(row.density_kg_m3),
                restraints=restraints,
                mode_count=row.mode_count,
            )
            result_payload = m_res.to_dict(t10)
            row.node_count = m_res.node_count
            row.element_count = m_res.element_count
            summary = {"frequencies_hz": result_payload["frequencies_hz"]}
        elif row.analysis_type == "BUCKLING":
            b_res, t10 = solve_buckling(
                mesh,
                youngs_modulus_mpa=float(row.youngs_modulus_mpa),
                poissons_ratio=float(row.poissons_ratio),
                restraints=restraints,
                loads=loads,
                mode_count=row.mode_count,
            )
            result_payload = b_res.to_dict(t10)
            row.node_count = b_res.node_count
            row.element_count = b_res.element_count
            summary = {"buckling_factors": result_payload["buckling_factors"]}
        elif row.analysis_type in ("THERMAL", "THERMAL_STRUCTURAL"):
            th_res = solve_thermal_and_stress(
                mesh,
                thermal_conductivity_w_mk=float(row.thermal_conductivity_w_mk),
                thermal_bcs=row.thermal_bcs,
                ambient_temp_c=float(row.ambient_temp_c),
                coupled_structural=(row.analysis_type == "THERMAL_STRUCTURAL"),
                youngs_modulus_mpa=float(row.youngs_modulus_mpa),
                poissons_ratio=float(row.poissons_ratio),
                yield_strength_mpa=float(row.yield_strength_mpa),
                thermal_expansion_1_k=float(row.thermal_expansion_1_k),
                restraints=restraints,
            )
            result_payload = th_res.to_dict(mesh)
            row.node_count = th_res.node_count
            row.element_count = th_res.element_count
            if th_res.max_disp_mm is not None:
                row.max_disp_mm = Decimal(f"{th_res.max_disp_mm:.6f}")
            if th_res.max_von_mises_mpa is not None:
                row.max_von_mises_mpa = Decimal(f"{th_res.max_von_mises_mpa:.4f}")
            if th_res.min_safety_factor is not None:
                row.min_safety_factor = Decimal(f"{th_res.min_safety_factor:.4f}")
            summary = {
                "min_temp_c": round(th_res.min_temp_c, 4),
                "max_temp_c": round(th_res.max_temp_c, 4),
            }
        elif row.analysis_type == "TRANSIENT_THERMAL":
            tr_res = solve_transient_thermal(
                mesh,
                thermal_conductivity_w_mk=float(row.thermal_conductivity_w_mk),
                density_kg_m3=float(row.density_kg_m3),
                specific_heat_j_kgk=float(row.specific_heat_j_kgk),
                ambient_temp_c=float(row.ambient_temp_c),
                thermal_bcs=row.thermal_bcs,
                time_end_s=float(row.time_end_s),
                time_steps=row.time_steps,
            )
            result_payload = tr_res.to_dict(mesh)
            row.node_count = tr_res.node_count
            row.element_count = tr_res.element_count
            summary = {
                "min_temp_c": round(tr_res.min_temp_c, 4),
                "max_temp_c": round(tr_res.max_temp_c, 4),
                "time_steps": row.time_steps,
            }
        elif row.analysis_type == "NONLINEAR_STATIC":
            nl_res = solve_nonlinear_elastoplastic(
                mesh,
                youngs_modulus_mpa=float(row.youngs_modulus_mpa),
                poissons_ratio=float(row.poissons_ratio),
                yield_strength_mpa=float(row.yield_strength_mpa),
                tangent_modulus_mpa=float(row.tangent_modulus_mpa),
                restraints=restraints,
                loads=loads,
            )
            result_payload = nl_res.to_dict(mesh)
            row.node_count = nl_res.node_count
            row.element_count = nl_res.element_count
            row.max_disp_mm = Decimal(f"{nl_res.max_disp_mm:.6f}")
            row.max_von_mises_mpa = Decimal(f"{nl_res.max_von_mises_mpa:.4f}")
            row.min_safety_factor = Decimal(
                f"{(float(row.yield_strength_mpa) / nl_res.max_von_mises_mpa if nl_res.max_von_mises_mpa > 1e-9 else 999.0):.4f}"
            )
            summary = {
                "max_plastic_strain": round(nl_res.max_plastic_strain, 6),
                "converged": nl_res.converged,
                "total_nr_iterations": nl_res.total_nr_iterations,
            }
        elif row.analysis_type == "CONTACT":
            # Split single box into two touching halves along X when solved from box_dims
            mesh_b = generate_tet4_mesh(
                shape,
                float(row.mesh_size_mm),
                box_dims=box_dims,
            )
            dx = float(mesh.bbox_max[0] - mesh.bbox_min[0])
            mesh_b.nodes = mesh_b.nodes.copy()
            mesh_b.nodes[:, 0] += dx
            mesh_b.bbox_min = (mesh_b.bbox_min[0] + dx, mesh_b.bbox_min[1], mesh_b.bbox_min[2])
            mesh_b.bbox_max = (mesh_b.bbox_max[0] + dx, mesh_b.bbox_max[1], mesh_b.bbox_max[2])
            ctype = (
                str(row.contact_pairs[0].get("contact_type", "BONDED"))
                if row.contact_pairs
                else "BONDED"
            )
            c_res = solve_contact_assembly(
                [
                    ContactBodySpec(
                        "BodyA",
                        mesh,
                        float(row.youngs_modulus_mpa),
                        float(row.poissons_ratio),
                        float(row.yield_strength_mpa),
                    ),
                    ContactBodySpec(
                        "BodyB",
                        mesh_b,
                        float(row.youngs_modulus_mpa),
                        float(row.poissons_ratio),
                        float(row.yield_strength_mpa),
                    ),
                ],
                [ContactPairSpec(0, 1, contact_type=ctype, normal=(1.0, 0.0, 0.0))],
                restraints=restraints,
                loads=loads,
            )
            result_payload = c_res.to_dict()
            row.node_count = c_res.total_nodes
            row.element_count = c_res.total_elements
            row.max_disp_mm = Decimal(f"{c_res.max_disp_mm:.6f}")
            row.max_von_mises_mpa = Decimal(f"{c_res.max_von_mises_mpa:.4f}")
            summary = {
                "active_contact_nodes": c_res.active_contact_nodes,
                "iterations": c_res.iterations,
                "converged": c_res.converged,
            }
        elif row.element_order == 2:
            t10 = upgrade_tet4_to_tet10(mesh)
            res = solve_tet10_static(
                t10,
                youngs_modulus_mpa=float(row.youngs_modulus_mpa),
                poissons_ratio=float(row.poissons_ratio),
                yield_strength_mpa=float(row.yield_strength_mpa),
                restraints=restraints,
                loads=loads,
            )
            result_payload = {
                "node_count": res.node_count,
                "element_count": res.element_count,
                "max_disp_mm": round(res.max_disp_mm, 6),
                "max_von_mises_mpa": round(res.max_von_mises_mpa, 4),
                "min_safety_factor": round(res.min_safety_factor, 4),
                "nodes": t10.nodes.round(5).tolist(),
                "displacements_mm": res.displacements_mm.round(6).tolist(),
                "von_mises_mpa": res.nodal_von_mises_mpa.round(4).tolist(),
                "safety_factor": res.nodal_safety_factor.round(4).tolist(),
            }
            row.node_count = res.node_count
            row.element_count = res.element_count
            row.max_disp_mm = Decimal(f"{res.max_disp_mm:.6f}")
            row.max_von_mises_mpa = Decimal(f"{res.max_von_mises_mpa:.4f}")
            row.min_safety_factor = Decimal(f"{res.min_safety_factor:.4f}")
        else:
            res = solve_linear_static(
                mesh,
                youngs_modulus_mpa=float(row.youngs_modulus_mpa),
                poissons_ratio=float(row.poissons_ratio),
                yield_strength_mpa=float(row.yield_strength_mpa),
                restraints=restraints,
                loads=loads,
            )
            result_payload = res.to_dict(mesh)
            row.node_count = res.node_count
            row.element_count = res.element_count
            row.max_disp_mm = Decimal(f"{res.max_disp_mm:.6f}")
            row.max_von_mises_mpa = Decimal(f"{res.max_von_mises_mpa:.4f}")
            row.min_safety_factor = Decimal(f"{res.min_safety_factor:.4f}")
    except CaeError as e:
        row.status = "ERROR"
        row.error_code = e.code
        db.commit()
        raise ApiError(422, e.code, e.message) from e

    out_dir = _var() / "cae" / str(row.study_id)
    out_dir.mkdir(parents=True, exist_ok=True)
    res_path = out_dir / "result.json"
    res_path.write_text(json.dumps(result_payload, allow_nan=False), encoding="utf-8")

    row.status = "SOLVED"
    row.error_code = None
    row.summary_metrics = summary
    row.result_path = str(res_path.relative_to(_var()))
    db.commit()
    db.refresh(row)
    return body(_study_dict(row))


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
