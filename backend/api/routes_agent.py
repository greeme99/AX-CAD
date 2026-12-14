"""AI Agent API routes: real-time user assistance (google-genai) & Admin-only code editing (google-antigravity)."""

from __future__ import annotations

import logging
from collections import OrderedDict
from typing import Annotated, Any, Literal

from fastapi import APIRouter
from pydantic import BaseModel, ConfigDict, Field

from backend.api.auth import CurrentUser, Db, need
from backend.api.common import ApiError, body
from backend.db.models import AuditLog
from core.agent import runtime

router = APIRouter(tags=["agent"])
log = logging.getLogger(__name__)

# interaction id -> owning user id: all users share one server API key, so a client-supplied
# previous_interaction_id is honored only for its owner (per-process; unknown ids start fresh)
_INTERACTION_OWNER: OrderedDict[str, int] = OrderedDict()
_INTERACTION_CAP = 10_000


def _remember_interaction(interaction_id: str | None, user_id: int) -> None:
    if not interaction_id:
        return
    _INTERACTION_OWNER[interaction_id] = user_id
    _INTERACTION_OWNER.move_to_end(interaction_id)
    while len(_INTERACTION_OWNER) > _INTERACTION_CAP:
        _INTERACTION_OWNER.popitem(last=False)


def _owned_interaction(interaction_id: str | None, user_id: int) -> str | None:
    if not interaction_id:
        return None
    if _INTERACTION_OWNER.get(interaction_id) == user_id:
        return interaction_id
    log.warning("ignored previous_interaction_id not owned by user %s", user_id)
    return None


class AgentContext(BaseModel):
    model_config = ConfigDict(extra="forbid")
    page: Annotated[str, Field(max_length=64)] = "other"
    document_id: int | None = None
    revision_id: Annotated[str, Field(max_length=64)] | None = None
    quote_id: int | None = None


class AgentChatIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    prompt: Annotated[str, Field(min_length=1, max_length=runtime.MAX_PROMPT_LEN)]
    mode: Literal["user", "admin_code"] = "user"
    previous_interaction_id: Annotated[str, Field(max_length=200)] | None = None
    context: AgentContext = AgentContext()


def _is_admin(user: Any) -> bool:
    roles = {r.role_code for r in getattr(user, "roles", [])}
    return "ADMIN" in roles


def _context_summary(ctx: AgentContext) -> str:
    parts = [f"page={ctx.page}"]
    if ctx.document_id is not None:
        parts.append(f"document_id={ctx.document_id}")
    if ctx.revision_id is not None:
        parts.append(f"revision_id={ctx.revision_id}")
    if ctx.quote_id is not None:
        parts.append(f"quote_id={ctx.quote_id}")
    return ", ".join(parts)


def _audit(db: Any, user_id: int, action: str, value: dict[str, Any]) -> None:
    """Commit at once so the attempt survives a later failure of the agent call."""
    db.add(
        AuditLog(
            object_type="agent_code",
            object_id="workspace",
            action=action,
            old_value=None,
            new_value=value,
            user_id=user_id,
        )
    )
    db.commit()


@router.get("/api/agent/status")
def agent_status(user: CurrentUser) -> Any:
    """Return SDK installation, API key presence, and whether current user can run Admin code-edit mode."""
    return body(
        {
            **runtime.sdk_status(),
            "can_edit_code": _is_admin(user) and runtime.code_edit_enabled(),
        }
    )


@router.post("/api/agent/chat")
async def agent_chat(req: AgentChatIn, user: CurrentUser, db: Db) -> Any:
    """Execute real-time user agent or Admin-only Antigravity code-editing agent."""
    prompt = req.prompt.strip()
    if not prompt:
        raise ApiError(400, "AGENT_EMPTY_PROMPT", "요청 내용을 입력하세요")

    ctx_text = _context_summary(req.context)

    if req.mode == "admin_code":
        need(user, "ADMIN")
        attempt = {"prompt": prompt[:500], "context": ctx_text}
        _audit(db, user.user_id, "AGENT_CODE_EDIT_ATTEMPT", attempt)
        try:
            res = await runtime.run_admin_code_agent(prompt, context_summary=ctx_text)
        except runtime.AgentConfigError as exc:
            _audit(db, user.user_id, "AGENT_CODE_EDIT_FAILED", {**attempt, "error": exc.code})
            raise ApiError(exc.http_status, exc.code, exc.message) from None
        except Exception as exc:  # noqa: BLE001
            log.warning("admin code agent failed: %r", exc)
            _audit(
                db,
                user.user_id,
                "AGENT_CODE_EDIT_FAILED",
                {**attempt, "error": type(exc).__name__},
            )
            raise ApiError(
                502,
                "AGENT_RUNTIME_ERROR",
                "Admin 코딩 에이전트 실행 중 오류가 발생했습니다. 서버 로그 및 API 키 상태를 확인하세요.",
            ) from None
        _audit(
            db,
            user.user_id,
            "AGENT_CODE_EDIT",
            {**attempt, "output_preview": res.text[:500]},
        )
    else:
        try:
            res = await runtime.run_user_agent(
                prompt,
                previous_interaction_id=_owned_interaction(
                    req.previous_interaction_id, user.user_id
                ),
                context_summary=ctx_text,
            )
        except runtime.AgentConfigError as exc:
            raise ApiError(exc.http_status, exc.code, exc.message) from None
        except Exception as exc:  # noqa: BLE001
            log.warning("user agent failed: %r", exc)
            raise ApiError(
                502,
                "AGENT_RUNTIME_ERROR",
                "AI Agent 응답 생성 중 오류가 발생했습니다. GEMINI_API_KEY 및 네트워크 상태를 확인하세요.",
            ) from None
        _remember_interaction(res.interaction_id, user.user_id)

    return body(
        {
            "mode": res.mode,
            "output": res.text,
            "interaction_id": res.interaction_id,
            "usage": res.usage,
        }
    )
