"""Track 9 Q1: AI Copilot API (plan.md §15.2). Rules first — design checks, quote advice, Korean
commands, built-in help — and the optional LLM only for what they cannot answer."""

import logging
import re
from datetime import datetime
from typing import Annotated, Any, Literal

from fastapi import APIRouter, Query
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import select

from backend.api.auth import CurrentUser, Db, get_document, need
from backend.api.common import ApiError, body
from backend.db.models import AuditLog, Document, Feature, Revision
from core.agent import runtime as agent_runtime
from core.copilot import dfm, kb, llm, nlcmd, text2lisp

router = APIRouter()
log = logging.getLogger(__name__)
Page = Literal["home", "project", "document", "cad2d", "model3d", "quote", "admin", "other"]
Engine = Literal["auto", "rule", "gemini", "antigravity", "ollama"]
CHECK_RE = re.compile(
    r"(?:점검|검사|검토|검증|문제|체크|확인해|dfm|verify|오류\s*찾)", re.IGNORECASE
)
Id = Annotated[int, Field(ge=1, le=2**63 - 1)]
RevId = Annotated[str, Field(pattern=r"^[0-9a-f]{32}$")]
MAX_SHEET_CHECKS = 20  # sheet bodies checked per request (CPU in the request thread)

LISP3D_SYSTEM = (
    "당신은 AX-CAD의 3D AX-LISP 작성기입니다. 사용자 문장을 3D 모델로 그리는 AX-LISP 코드만 출력하세요"
    "(설명·마크다운 없이). 단위 mm. command 명령: "
    '"BOX" 가로 세로 높이 (list x y z) | "CYLINDER" 반지름 높이 (list x y z) | '
    '"SPHERE" 반지름 (list x y z) | "CONE" 반지름 높이 (list x y z) | "TORUS" 주반지름 관반지름 (list x y z). '
    "파일·네트워크·사용자 입력 함수는 쓰지 마세요."
)

VBA_SYSTEM = (
    "당신은 AX-CAD의 AutoCAD 호환 VBA 매크로 작성기입니다. 사용자 요청을 수행하는 VBA 코드만 출력하세요"
    "(설명·마크다운 없이). Sub Main() ... End Sub 형태로 작성하고 ThisDrawing.ModelSpace의 "
    "AddLine, AddCircle, AddLightWeightPolyline, AddArc, AddText 및 For/If/Dim/MsgBox/Debug.Print만 사용하세요. "
    "단위 mm. 파일·네트워크·외부 프로세스 접근은 금지됩니다."
)


class Context(BaseModel):
    model_config = ConfigDict(extra="forbid")
    page: Page = "other"
    document_id: Id | None = None
    revision_id: RevId | None = None
    quote_id: Id | None = None


class AskIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    message: Annotated[str, Field(min_length=1, max_length=llm.MAX_QUESTION)]
    context: Context = Context()
    engine: Engine = "auto"


class DrawIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    text: Annotated[str, Field(min_length=1, max_length=text2lisp.MAX_TEXT)]
    page: Literal["cad2d", "model3d"] = "cad2d"
    engine: Engine = "auto"


class CodeGenIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    lang: Literal["lisp", "vba"] = "lisp"
    text: Annotated[str, Field(min_length=1, max_length=text2lisp.MAX_TEXT)]
    page: Literal["cad2d", "model3d"] = "cad2d"
    current_code: Annotated[str, Field(max_length=8000)] = ""
    engine: Engine = "auto"


class SettingsIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    ollama_enabled: bool | None = None
    ollama_url: Annotated[str, Field(max_length=200)] | None = (
        None  # this PC only (llm.save checks)
    )


def _var() -> Any:
    from backend.api import main  # late: main imports this module

    return main.VAR_DIR


def _features(db: Db, document_id: int) -> list[dict[str, Any]]:
    rows = db.scalars(
        select(Feature).where(Feature.document_id == document_id).order_by(Feature.seq)
    )
    return [
        {
            "feature_id": f.feature_id,
            "feature_type": f.feature_type,
            "status": f.status,
            "suppressed": f.suppressed,
        }
        for f in rows
    ]


def _drawing(db: Db, rev: Revision) -> list[dict[str, Any]]:
    from backend.api.routes_master import KST, active_version
    from backend.api.routes_quote import _metrics2d
    from core.dxf.reader import DxfError

    try:
        m = _metrics2d(db, rev, active_version(db, datetime.now(KST).date()))
    except (DxfError, ApiError) as e:  # a drawing that cannot be measured is itself a finding
        msg = getattr(e, "message", str(e))
        fix = "도면을 다시 저장하거나 ezdxf audit로 오류를 확인하세요"
        return [
            dfm.finding(
                "ERROR", "DFM_DRAWING_UNREADABLE", f"도면을 분석하지 못했습니다: {msg}", fix
            )
        ]
    doc = db.get(Document, rev.document_id)
    return dfm.check_drawing(m, quote=doc is None or doc.needs_quote)


def _findings(
    db: Db, user: Any, ctx: Context
) -> tuple[list[dict[str, Any]], str | None, list[dict[str, Any]]]:
    """(findings, document type, features) for the context's quote, drawing revision or document."""
    if ctx.quote_id is not None:
        from backend.api.routes_quote import _validation, _visible_quote

        need(user, "ESTIMATOR", "REVIEWER")
        logs = _validation(db, _visible_quote(db, user, ctx.quote_id))
        return dfm.sort_findings(dfm.advise_quote(logs)), "QUOTE", []
    if ctx.revision_id is not None:
        from backend.api import main

        need(user, "ESTIMATOR", "DESIGNER")
        rev, _ = main._revision(db, user, ctx.revision_id)
        return dfm.sort_findings(_drawing(db, rev)), "DRAWING", []
    if ctx.document_id is None:
        return [], None, []
    from backend.api.routes_quote import _bodies

    doc: Document = get_document(db, user, ctx.document_id)
    need(user, "ESTIMATOR", "DESIGNER")
    if doc.doc_type == "ASSEMBLY":
        from backend.api.routes_assembly import _state

        st = _state(db, doc)
        return dfm.sort_findings(dfm.check_assembly(st["components"], st["mates"])), "ASSEMBLY", []
    items: list[dict[str, Any]] = []
    # a drawing document can also hold a 3D model built from its DXF: check both
    if doc.doc_type == "DRAWING" and doc.current_revision_id:
        rev = db.get(Revision, doc.current_revision_id)
        items += _drawing(db, rev) if rev else []
    feats = _features(db, doc.document_id)
    if feats:
        items += dfm.check_model(feats, _bodies(db, doc.document_id))
        items += _sheet_checks(db, doc)
    return dfm.sort_findings(items), doc.doc_type, feats


def _sheet_checks(db: Db, doc: Document) -> list[dict[str, Any]]:
    """Track 9 Q3: each sheet metal body shown (the last feature of its chain)."""
    from backend.api.routes_model import SHEET_TYPES, _consumed, _params, _sheet_spec
    from core.geometry.errors import GeomError

    consumed = _consumed(db, doc.document_id)
    rows = db.scalars(
        select(Feature).where(
            Feature.document_id == doc.document_id, Feature.feature_type.in_(SHEET_TYPES)
        )
    )
    out: list[dict[str, Any]] = []
    shown = [f for f in rows if f.feature_id not in consumed and f.status == "OK"]
    for f in shown[:MAX_SHEET_CHECKS]:  # each one recomputes its outline in this request
        try:
            spec = _sheet_spec(db, doc, _params(f.feature_type, f.params))
        except (GeomError, ArithmeticError, LookupError, ValueError):
            continue  # a broken sheet is reported as a failed feature, not here
        out += dfm.check_sheet(f.feature_id, spec)
    return out


@router.get("/api/copilot/findings")
def findings(
    user: CurrentUser,
    db: Db,
    document_id: Annotated[int, Query(ge=1)] | None = None,
    revision_id: Annotated[str, Query(pattern=r"^[0-9a-f]{32}$")] | None = None,
    quote_id: Annotated[int, Query(ge=1)] | None = None,
) -> Any:
    """Design checks of a document / drawing revision, or advice on a quote's validation."""
    if [document_id, revision_id, quote_id].count(None) != 2:
        raise ApiError(
            422, "REQUEST_INVALID", "Give exactly one of document_id, revision_id, quote_id"
        )
    ctx = Context(document_id=document_id, revision_id=revision_id, quote_id=quote_id)
    items, doc_type, _ = _findings(db, user, ctx)
    return body(
        {
            "document_type": doc_type,
            "findings": items,
            "counts": {s: sum(1 for f in items if f["severity"] == s) for s in dfm.SEVERITIES},
        }
    )


def _summary_text(items: list[dict[str, Any]]) -> str:
    if not items:
        return "점검 결과 지적 사항이 없습니다."
    c = {s: sum(1 for f in items if f["severity"] == s) for s in dfm.SEVERITIES}
    head = f"오류 {c['ERROR']}건, 경고 {c['WARN']}건, 참고 {c['INFO']}건입니다."
    top = "\n".join(f"- {f['message']} → {f['fix']}" for f in items[:5])
    return f"{head}\n{top}" + ("\n(전체는 점검/조언 탭에서 보세요)" if len(items) > 5 else "")


def _run_ai_tiers(
    engine: Engine,
    *,
    prompt: str,
    system_instruction: str,
    user: CurrentUser,
    allow_roles: set[str],
    code_extract: bool = False,
) -> tuple[str | None, str | None, str | None, list[str], str | None]:
    """Run Tier 2 (GEMINI_API_KEY) and/or Tier 3 (Antigravity-SDK).

    Returns (source, text, model, chain, error).
    """
    if engine == "rule":
        return None, None, None, [], None
    if not (allow_roles & set(user.role_codes)):
        if engine in ("gemini", "antigravity", "ollama"):
            return None, None, None, [], "이 역할에서는 AI 모델 호출 권한이 없습니다."
        return None, None, None, [], None
    if not llm.LIMIT.take(user.user_id):
        return None, None, None, [], "AI 요청이 너무 잦습니다. 1분 뒤 다시 시도하세요."

    if engine == "ollama":
        ol = llm.ollama_provider(_var())
        if ol is None:
            return (
                None,
                None,
                None,
                ["OLLAMA"],
                "Ollama가 비활성화되어 있습니다. 관리자 설정(Support → 도움말 → Ollama 연결)에서 활성화하세요.",
            )
        try:
            scrubbed = llm.scrub(prompt)
            out_text = (
                ol.code(system_instruction, scrubbed) if code_extract else ol.answer(scrubbed, {})
            )
            if out_text.strip():
                return "OLLAMA", out_text, ol.model, ["OLLAMA"], None
            return None, None, None, ["OLLAMA"], "Ollama 응답이 비어 있습니다."
        except llm.LlmError as e:
            return None, None, None, ["OLLAMA"], str(e)
        except Exception as e:  # noqa: BLE001
            log.warning("OLLAMA call failed: %r", e)
            return None, None, None, ["OLLAMA"], "Ollama 호출 중 오류가 발생했습니다."

    order: list[Literal["gemini", "antigravity"]] = (
        ["gemini", "antigravity"] if engine == "auto" else [engine]
    )
    chain: list[str] = []
    last_err: str | None = None
    scrubbed = llm.scrub(prompt)

    for step in order:
        tag = "GEMINI" if step == "gemini" else "ANTIGRAVITY"
        chain.append(tag)
        try:
            if step == "gemini":
                out_text, model = agent_runtime.call_gemini_sync(
                    scrubbed, system_instruction=system_instruction
                )
            else:
                out_text, model = agent_runtime.call_antigravity_readonly_sync(
                    scrubbed, system_instruction=system_instruction
                )
            if code_extract:
                out_text = llm._code(out_text)
            if out_text.strip():
                return tag, out_text, model, chain, None
            last_err = f"{tag} 응답이 비어 있습니다."
        except agent_runtime.AgentConfigError as e:
            last_err = e.message
            # If API key is missing, both Gemini and Antigravity need it -> stop trying next tier
            if e.code == "AGENT_API_KEY_MISSING":
                break
        except Exception as e:  # noqa: BLE001
            raw_msg = getattr(e, "message", None) or str(e)
            if "429" in raw_msg or "RESOURCE_EXHAUSTED" in raw_msg or "Quota exceeded" in raw_msg:
                last_err = f"{tag}: Google AI 무료 API 쿼터 한도(분당 5회)를 초과했습니다. 1분 뒤 다시 시도하세요."
            elif "503" in raw_msg or "UNAVAILABLE" in raw_msg or "high demand" in raw_msg:
                last_err = f"{tag}: AI 모델 수요 급증(503) 상태입니다. 잠시 후 다시 시도하세요."
            elif "초과" in raw_msg or "Timeout" in raw_msg or "timeout" in raw_msg:
                last_err = (
                    f"{tag}: AI 응답 제한 시간(20초)이 초과되었습니다. 잠시 후 다시 시도하세요."
                )
            else:  # raw provider text stays in the server log, never in the response
                log.warning("%s tier failed: %r", tag, e)
                last_err = f"{tag} 호출 중 오류가 발생했습니다. 잠시 후 다시 시도하세요."

    return None, None, None, chain, last_err


def _rule_vba(text: str) -> dict[str, str] | None:
    """Tier 1 Rulebase VBA generator for 2D engineering shapes and macros."""
    t = text.strip()

    # Pattern 1: Plate with 4 corner holes (W x H, hole D, edge E)
    m_plate = re.search(r"(\d+(?:\.\d+)?)\s*[xX×*]\s*(\d+(?:\.\d+)?)", t)
    if m_plate and re.search(r"구멍|홀|hole", t, re.IGNORECASE):
        w, h = m_plate.group(1), m_plate.group(2)
        m_d = re.search(r"(?:구멍|홀|지름|직경|d)\s*(\d+(?:\.\d+)?)", t, re.IGNORECASE)
        m_e = re.search(r"(?:모서리|가장자리|e)\s*(?:에서)?\s*(\d+(?:\.\d+)?)", t, re.IGNORECASE)
        d_val = m_d.group(1) if m_d else "10"
        e_val = m_e.group(1) if m_e else "15"
        code = (
            f"' 규칙 기반 VBA: {w}x{h} 판 (모서리 {e_val}mm 위치에 지름 {d_val}mm 구멍 4개)\n"
            "Sub Main()\n"
            f"    Const W = {w}, H = {h}, E = {e_val}, D = {d_val}\n"
            "    Dim pl As AcadLWPolyline\n"
            "    Set pl = ThisDrawing.ModelSpace.AddLightWeightPolyline(Array(0, 0, W, 0, W, H, 0, H))\n"
            "    pl.Closed = True\n"
            "    Dim xs As Variant, ys As Variant, i As Integer\n"
            "    Dim c(0 To 2) As Double\n"
            "    xs = Array(E, W - E, W - E, E): ys = Array(E, E, H - E, H - E)\n"
            "    For i = 0 To 3\n"
            "        c(0) = xs(i): c(1) = ys(i): c(2) = 0\n"
            "        ThisDrawing.ModelSpace.AddCircle c, D / 2\n"
            "    Next i\n"
            f'    Debug.Print "판 {w}x{h} 및 구멍 4개 생성 완료"\n'
            "End Sub\n"
        )
        return {"code": code, "summary": f"규칙 기반 VBA: {w}×{h} 판 + 구멍 4개"}

    # Pattern 2: Rectangle / Square
    if m_plate and any(k in t for k in ("사각형", "직사각형", "판", "플레이트", "rect")):
        w, h = m_plate.group(1), m_plate.group(2)
        code = (
            f"' 규칙 기반 VBA: {w}x{h} 사각형\n"
            "Sub Main()\n"
            "    Dim pl As AcadLWPolyline\n"
            f"    Set pl = ThisDrawing.ModelSpace.AddLightWeightPolyline(Array(0, 0, {w}, 0, {w}, {h}, 0, {h}))\n"
            "    pl.Closed = True\n"
            f'    Debug.Print "사각형 {w}x{h} 생성"\n'
            "End Sub\n"
        )
        return {"code": code, "summary": f"규칙 기반 VBA: {w}×{h} 사각형"}

    # Pattern 3: Circle
    m_circ = re.search(
        r"(?:반지름|r)\s*(\d+(?:\.\d+)?)|(?:지름|직경|Ø|Φ|d)\s*(\d+(?:\.\d+)?)",
        t,
        re.IGNORECASE,
    )
    if m_circ and ("원" in t or "구멍" in t or "circle" in t.lower()):
        r_val = float(m_circ.group(1)) if m_circ.group(1) else float(m_circ.group(2)) / 2.0
        code = (
            f"' 규칙 기반 VBA: 반지름 {r_val:g} 원\n"
            "Sub Main()\n"
            "    Dim c(0 To 2) As Double\n"
            "    c(0) = 0: c(1) = 0: c(2) = 0\n"
            f"    ThisDrawing.ModelSpace.AddCircle c, {r_val:g}\n"
            f'    Debug.Print "원 R={r_val:g} 생성"\n'
            "End Sub\n"
        )
        return {"code": code, "summary": f"규칙 기반 VBA: 반지름 {r_val:g} 원"}

    # Pattern 4: Line
    m_line = re.search(r"(\d+(?:\.\d+)?)\s*(?:mm)?\s*선", t)
    if m_line:
        length = m_line.group(1)
        code = (
            f"' 규칙 기반 VBA: 길이 {length}mm 선\n"
            "Sub Main()\n"
            "    Dim p1(0 To 2) As Double, p2(0 To 2) As Double\n"
            f"    p2(0) = {length}: p2(1) = 0: p2(2) = 0\n"
            "    ThisDrawing.ModelSpace.AddLine p1, p2\n"
            "End Sub\n"
        )
        return {"code": code, "summary": f"규칙 기반 VBA: 길이 {length}mm 선"}

    # Pattern 5: Linear Dimension (DLI)
    if re.search(r"치수|선형\s*치수|dimension", t, re.IGNORECASE):
        code = (
            "' 규칙 기반 VBA: 기준 선형 치수 생성 (0,0) → (100,0)\n"
            "Sub Main()\n"
            "    Dim p1(0 To 2) As Double, p2(0 To 2) As Double, p3(0 To 2) As Double\n"
            "    p2(0) = 100: p2(1) = 0: p2(2) = 0\n"
            "    p3(0) = 50: p3(1) = -15: p3(2) = 0\n"
            "    ThisDrawing.ModelSpace.AddDimAligned p1, p2, p3\n"
            '    Debug.Print "치수 기입 완료 (길이 100mm)"\n'
            "End Sub\n"
        )
        return {"code": code, "summary": "규칙 기반 VBA: 선형 치수 기입 (100mm)"}

    # Pattern 6: Recolor / Entity Loop
    if re.search(r"색상|색|recolor|일괄\s*변경", t, re.IGNORECASE):
        code = (
            "' 규칙 기반 VBA: 도면 엔티티 일괄 순회 및 색상 분류\n"
            "Sub Main()\n"
            "    Dim e As Object, nCircle As Integer, nLine As Integer\n"
            "    For Each e In ThisDrawing.ModelSpace\n"
            "        Select Case e.ObjectName\n"
            '            Case "AcDbCircle": e.Color = 1: nCircle = nCircle + 1  \' 빨강\n'
            '            Case "AcDbLine":   e.Color = 5: nLine = nLine + 1    \' 파랑\n'
            "        End Select\n"
            "    Next\n"
            '    Debug.Print "색상 변경 완료: 원 " & nCircle & "개, 선 " & nLine & "개"\n'
            "End Sub\n"
        )
        return {"code": code, "summary": "규칙 기반 VBA: 원(빨강)/선(파랑) 색상 일괄 변경"}

    # Pattern 7: Text
    m_txt = re.search(r"['\"“‘](.+?)['\"”’]", t)
    if m_txt or re.search(r"문자|텍스트|text", t, re.IGNORECASE):
        val = m_txt.group(1) if m_txt else "AX-CAD"
        code = (
            f'\' 규칙 기반 VBA: 문자 "{val}" 생성\n'
            "Sub Main()\n"
            "    Dim pt(0 To 2) As Double\n"
            f'    ThisDrawing.ModelSpace.AddText "{val}", pt, 3.5\n'
            f"    Debug.Print \"문자 '{val}' 생성 완료\"\n"
            "End Sub\n"
        )
        return {"code": code, "summary": f"규칙 기반 VBA: 문자 '{val}'"}

    return None


@router.post("/api/copilot/ask")
def ask(req: AskIn, user: CurrentUser, db: Db) -> Any:
    ctx, text, engine = req.context, req.message.strip(), req.engine
    out: dict[str, Any] = {
        "answer": "",
        "source": "NONE",
        "actions": [],
        "findings": [],
        "related": [],
        "fallback_chain": [],
    }
    has_target = any(v is not None for v in (ctx.document_id, ctx.revision_id, ctx.quote_id))
    chain: list[str] = []

    # Tier 1: Rulebase (nlcmd -> DFM check -> KB)
    if engine in ("auto", "rule"):
        chain.append("RULE")
        cmd = nlcmd.parse(text, ctx.page)
        if cmd is not None:
            if "error" in cmd:
                out |= {"answer": cmd["error"], "source": "RULE", "fallback_chain": chain}
            else:
                out |= {
                    "answer": f"{cmd['summary']} — 미리보기를 확인하고 실행을 누르세요.",
                    "source": "RULE",
                    "actions": [cmd],
                    "fallback_chain": chain,
                }
            return body(out)
        if CHECK_RE.search(text) and has_target:
            items, _, _ = _findings(db, user, ctx)
            return body(
                out
                | {
                    "answer": _summary_text(items),
                    "source": "RULE",
                    "findings": items,
                    "fallback_chain": chain,
                }
            )
        hits = kb.search(text, ctx.page)
        if hits:
            return body(
                out
                | {
                    "answer": hits[0]["a"],
                    "source": "KB",
                    "related": hits[1:],
                    "fallback_chain": chain,
                }
            )
        if engine == "rule":
            return body(
                out
                | {
                    "answer": "규칙(Rulebase)으로 답을 찾지 못했습니다. 엔진을 '자동(3단 Fallback)' 또는 'Gemini/Antigravity'로 전환해 보세요.",
                    "related": kb.for_page(ctx.page),
                    "fallback_chain": chain,
                }
            )

    # Prepare screen context summary (never sends raw DXF/secrets)
    try:
        items, doc_type, feats = _findings(db, user, ctx) if has_target else ([], None, [])
    except ApiError:
        items, doc_type, feats = [], None, []
    summary = llm.summary(ctx.page, doc_type, feats, items)
    full_prompt = f"[화면 요약] {summary}\n[질문] {text}"

    # Tier 2 (GEMINI_API_KEY) -> Tier 3 (Antigravity-SDK)
    src, ans, model, ai_chain, ai_err = _run_ai_tiers(
        engine,
        prompt=full_prompt,
        system_instruction=llm.SYSTEM,
        user=user,
        allow_roles={"ADMIN", "DESIGNER", "ESTIMATOR", "REVIEWER"},
    )
    chain.extend(ai_chain)
    if src and ans:
        return body(
            out
            | {
                "answer": ans,
                "source": src,
                "model": model,
                "fallback_chain": chain,
            }
        )
    if engine in ("gemini", "antigravity", "ollama"):
        return body(
            out
            | {
                "answer": ai_err or "선택한 AI 모델에서 응답을 받지 못했습니다.",
                "related": kb.for_page(ctx.page),
                "fallback_chain": chain,
            }
        )

    return body(
        out
        | {
            "answer": "규칙으로 답을 찾지 못했습니다. 아래 도움말을 보거나 '점검해 줘', '100x50 사각형'처럼 물어보세요.",
            "related": kb.for_page(ctx.page),
            "fallback_chain": chain,
        }
    )


@router.post("/api/copilot/draw")
def draw(req: DrawIn, user: CurrentUser) -> Any:
    """Track 11 L3/L4 + 3-Tier Fallback: Rulebase -> GEMINI_API_KEY -> Antigravity-SDK."""
    engine = req.engine
    chain: list[str] = []

    # Tier 1: Rulebase
    if engine in ("auto", "rule"):
        chain.append("RULE")
        if req.page == "model3d":
            r3 = text2lisp.parse3d(req.text)
            if r3 is not None:
                return body(
                    {
                        "source": "RULE",
                        "lisp": r3.get("lisp"),
                        "summary": r3.get("summary"),
                        "error": r3.get("error"),
                        "fallback_chain": chain,
                    }
                )
            cmd = nlcmd.parse(req.text, "model3d")
            if cmd is not None and "error" not in cmd:
                return body(
                    {
                        "source": "RULE",
                        "action": cmd,
                        "summary": cmd["summary"],
                        "fallback_chain": chain,
                    }
                )
            if engine == "rule":
                return body(
                    {
                        "source": "NONE" if cmd is None else "RULE",
                        "error": cmd["error"]
                        if cmd
                        else "예: '100x50x20 상자 그리고 위에 지름 20 높이 30 원통', '반지름 20 높이 40 원뿔', "
                        "'M8 탭 구멍 4개', 'M10x30 볼트 8개', '두께 2 판금'",
                        "fallback_chain": chain,
                    }
                )
        else:
            r = text2lisp.parse(req.text)
            if r is not None:
                return body(
                    {
                        "source": "RULE",
                        "lisp": r.get("lisp"),
                        "summary": r.get("summary"),
                        "error": r.get("error"),
                        "fallback_chain": chain,
                    }
                )
            if engine == "rule":
                return body(
                    {
                        "source": "NONE",
                        "error": "규칙(Rulebase)으로 이해하지 못했습니다. 엔진을 '자동(3단 Fallback)' 또는 'Gemini/Antigravity'로 선택해 보세요.",
                        "fallback_chain": chain,
                    }
                )

    # Tier 2 (GEMINI_API_KEY) -> Tier 3 (Antigravity-SDK)
    sys_inst = LISP3D_SYSTEM if req.page == "model3d" else llm.LISP_SYSTEM
    src, code, model, ai_chain, ai_err = _run_ai_tiers(
        engine,
        prompt=" ".join(req.text.split()),
        system_instruction=sys_inst,
        user=user,
        allow_roles={"ADMIN", "DESIGNER"},
        code_extract=True,
    )
    chain.extend(ai_chain)
    if src and code:
        label = (
            "Gemini API"
            if src == "GEMINI"
            else ("Antigravity-SDK" if src == "ANTIGRAVITY" else "Ollama")
        )
        return body(
            {
                "source": src,
                "lisp": code,
                "summary": f"{label}가 작성한 AX-LISP입니다. 코드를 확인한 뒤 실행하세요.",
                "model": model,
                "fallback_chain": chain,
            }
        )
    if engine in ("gemini", "antigravity", "ollama"):
        return body(
            {
                "source": "NONE",
                "error": ai_err or "선택한 AI 모델로 LISP를 생성하지 못했습니다.",
                "fallback_chain": chain,
            }
        )

    if req.page == "model3d":
        return body(
            {
                "source": "NONE",
                "error": "예: '100x50x20 상자 그리고 위에 지름 20 높이 30 원통', '반지름 20 높이 40 원뿔', "
                "'M8 탭 구멍 4개', 'M10x30 볼트 8개', '두께 2 판금'",
                "fallback_chain": chain,
            }
        )
    return body(
        {
            "source": "NONE",
            "error": "규칙으로 이해하지 못했습니다. 예: '100x50 사각형과 가운데 지름 20 원', "
            "'200x100 판 구멍 지름 10 모서리에서 15', '플랜지 외경 150 구멍 14 8개 PCD 110', "
            "'선택한 것 오른쪽으로 50 이동'. GEMINI_API_KEY를 설정하면 3단 Fallback으로 자유 문장도 생성합니다.",
            "fallback_chain": chain,
        }
    )


@router.post("/api/copilot/code")
def code_gen(req: CodeGenIn, user: CurrentUser) -> Any:
    """AI code generation/editing for LISP & VBA tabs with 3-tier fallback & model selection."""
    engine = req.engine
    chain: list[str] = []

    if engine in ("auto", "rule"):
        chain.append("RULE")
        if req.lang == "lisp":
            r = text2lisp.parse3d(req.text) if req.page == "model3d" else text2lisp.parse(req.text)
            if r is not None and r.get("lisp"):
                return body(
                    {
                        "source": "RULE",
                        "code": r["lisp"],
                        "summary": r.get("summary") or "규칙 기반 AX-LISP",
                        "fallback_chain": chain,
                    }
                )
        else:
            rv = _rule_vba(req.text)
            if rv is not None:
                return body(
                    {
                        "source": "RULE",
                        "code": rv["code"],
                        "summary": rv["summary"],
                        "fallback_chain": chain,
                    }
                )
        if engine == "rule":
            return body(
                {
                    "source": "NONE",
                    "error": f"규칙(Rulebase)으로 {req.lang.upper()} 코드를 생성하지 못했습니다. '자동(3단 Fallback)' 또는 AI 모델을 선택해 보세요.",
                    "fallback_chain": chain,
                }
            )

    sys_inst = (
        (LISP3D_SYSTEM if req.page == "model3d" else llm.LISP_SYSTEM)
        if req.lang == "lisp"
        else VBA_SYSTEM
    )
    prompt = req.text.strip()
    if req.current_code.strip():
        prompt = f"[기존 코드]\n{req.current_code.strip()[:2000]}\n\n[수정/생성 요청]\n{prompt}"

    src, code, model, ai_chain, ai_err = _run_ai_tiers(
        engine,
        prompt=prompt,
        system_instruction=sys_inst,
        user=user,
        allow_roles={"ADMIN", "DESIGNER"},
        code_extract=True,
    )
    chain.extend(ai_chain)
    if src and code:
        label = (
            "Gemini API"
            if src == "GEMINI"
            else ("Antigravity-SDK" if src == "ANTIGRAVITY" else "Ollama")
        )
        return body(
            {
                "source": src,
                "code": code,
                "summary": f"{label}가 생성한 {req.lang.upper()} 코드입니다.",
                "model": model,
                "fallback_chain": chain,
            }
        )
    return body(
        {
            "source": "NONE",
            "error": ai_err
            or f"{req.lang.upper()} 코드를 생성하지 못했습니다. GEMINI_API_KEY를 설정하거나 문장을 구체적으로 입력해 보세요.",
            "fallback_chain": chain,
        }
    )


@router.get("/api/copilot/help")
def help_topics(user: CurrentUser, page: Page = "other") -> Any:
    return body({"topics": kb.for_page(page, limit=8)})


@router.get("/api/copilot/settings")
def get_settings(user: CurrentUser) -> Any:
    return body(llm.public(_var()))


AUDITED = ("ollama_enabled", "ollama_url")


@router.put("/api/copilot/settings")
def put_settings(req: SettingsIn, user: CurrentUser, db: Db) -> Any:
    need(user, "ADMIN")
    before = llm.public(_var())
    try:
        llm.save(_var(), req.ollama_enabled, req.ollama_url)
    except ValueError:
        raise ApiError(
            422, "REQUEST_INVALID", "Ollama 주소는 이 PC(http://localhost)만 됩니다"
        ) from None
    after = llm.public(_var())
    db.add(
        AuditLog(
            object_type="copilot_settings",
            object_id="ollama",
            action="UPDATE",
            old_value={k: before[k] for k in AUDITED},
            new_value={k: after[k] for k in AUDITED},
            user_id=user.user_id,
        )
    )
    db.commit()
    return body(after)
