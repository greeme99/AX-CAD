"""Dual-mode AI Agent runtime for AX-CAD.

- User mode (`mode="user"`): Real-time Q&A and CAD assistance via Google Gen AI SDK
  (`google-genai` Interactions API). Never accesses the server filesystem.
- Admin code-edit mode (`mode="admin_code"`): Controlled codebase inspection & editing via
  Google Antigravity SDK (`google-antigravity`), restricted to allowed source directories
  (`frontend/src`, `backend/api`, `core`) with explicit deny policies on secrets, migrations,
  CI/CD, deploy, installer, and shell execution.
"""

from __future__ import annotations

import os
import re
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from backend.db.session import load_env

REPO_ROOT = Path(__file__).resolve().parents[2]
ALLOWED_WRITE_PREFIXES = ("frontend/src/", "backend/api/", "core/")
BLOCKED_PATH_PARTS = (
    ".env",
    ".git",
    ".github",
    "migrations",
    "deploy",
    "installer",
    "pyproject.toml",
    "uv.lock",
    "package.json",
    "pnpm-lock.yaml",
    "secrets",
)
API_KEY_HELP_URL = "https://aistudio.google.com/app/api-keys"
DEFAULT_GEMINI_MODEL = os.environ.get("GEMINI_MODEL", "gemini-3.8-flash")
GEMINI_FALLBACK_MODELS = ("gemini-3.8-flash", "gemini-2.5-flash")
MAX_PROMPT_LEN = 4000
ALLOWED_READ_DIRS = ("core", "backend", "frontend/src", "tests", "docs")
SECRET_DIR_PARTS = (".git", ".claude", ".agents", ".codex", ".ssh", "secrets")
SECRET_FILE_NAMES = (".mcp.json", "mcp_config.json", ".npmrc", ".netrc", "settings.local.json")
ADMIN_READ_TOOLS = ("view_file", "list_directory", "find_file")
ADMIN_WRITE_TOOLS = ("create_file", "edit_file")
ADMIN_AGENT_TIMEOUT_S = 180.0
READONLY_AGENT_TIMEOUT_S = 20.0
# one attempt, 15 s per HTTP call: the SDK default (5 attempts honoring Retry-After) can hold a
# request worker for minutes on 429/503; the model fallback loop is the retry
GENAI_HTTP_OPTIONS: Any = {  # google.genai.types.HttpOptionsDict
    "api_version": "v1beta",
    "timeout": 15_000,  # milliseconds
    "retry_options": {"attempts": 1},
}


class AgentConfigError(Exception):
    def __init__(self, code: str, message: str, http_status: int = 400) -> None:
        super().__init__(message)
        self.code = code
        self.message = message
        self.http_status = http_status


@dataclass(frozen=True)
class AgentResult:
    text: str
    mode: str
    interaction_id: str | None = None
    usage: dict[str, Any] | None = None


def get_api_key() -> str:
    load_env()
    return os.environ.get("GEMINI_API_KEY", "").strip()


def code_edit_enabled() -> bool:
    """Admin code-edit mode is off unless AGENT_CODE_EDIT_ENABLED=1 (never set it in production)."""
    load_env()
    return os.environ.get("AGENT_CODE_EDIT_ENABLED", "").strip() == "1"


def _has_module(name: str) -> bool:
    import importlib.util

    try:
        return importlib.util.find_spec(name) is not None
    except (ImportError, ValueError):
        return False


def sdk_status() -> dict[str, Any]:
    """Return runtime availability without ever exposing secret values."""
    return {
        "genai_sdk_installed": _has_module("google.genai"),
        "antigravity_sdk_installed": _has_module("google.antigravity"),
        "api_key_configured": bool(get_api_key()),
        "api_key_help_url": API_KEY_HELP_URL,
        "allowed_write_dirs": list(ALLOWED_WRITE_PREFIXES),
        "code_edit_enabled": code_edit_enabled(),
    }


def _extract_path_args(args: dict[str, Any]) -> list[str]:
    """Every path-like argument (key mentions path/file/dir, any case), file:// URIs decoded."""
    out: list[str] = []
    for key, val in args.items():
        k = str(key).lower()
        if not (isinstance(val, str) and val.strip()):
            continue
        if not any(t in k for t in ("path", "file", "dir")):
            continue
        val = val.strip()
        if val.lower().startswith("file:"):  # SDK wire format file:///D:/repo/x.py
            from urllib.parse import unquote, urlparse
            from urllib.request import url2pathname

            val = url2pathname(unquote(urlparse(val).path))
        out.append(val)
    return out


def _rel_posix(raw_path: str, root: Path = REPO_ROOT) -> str | None:
    """Resolve raw_path relative to repo root; returns None if outside root or ambiguous."""
    if not raw_path or raw_path.startswith("~"):
        return None
    drive_less = raw_path[2:] if re.match(r"^[A-Za-z]:", raw_path) else raw_path
    if ":" in drive_less:  # NTFS alternate data stream (.env::$DATA) or odd URI
        return None
    try:
        p = Path(raw_path)
        resolved = (p if p.is_absolute() else root / p).resolve()
        rel = resolved.relative_to(root.resolve())
    except (ValueError, OSError):
        return None
    if any(part != part.rstrip(". ") for part in rel.parts):  # Windows drops trailing dot/space
        return None
    return rel.as_posix()


def is_secret_path(raw_path: str, root: Path = REPO_ROOT) -> bool:
    """Block reading secrets/env/agent-config files even in read-only tools."""
    rel = _rel_posix(raw_path, root)
    if rel is None:
        return True
    low = rel.lower()
    name = Path(low).name
    return (
        any(part in SECRET_DIR_PARTS for part in Path(low).parts)
        or name == ".env"
        or name.startswith(".env.")
        or any(k in name for k in ("secret", "credential", "id_rsa", "id_ed25519"))
        or name.endswith((".pem", ".key", ".p12", ".pfx", ".jks"))
        or name in SECRET_FILE_NAMES
        or "patch_key" in low
    )


def is_blocked_read_path(raw_path: str, root: Path = REPO_ROOT) -> bool:
    """Reads are limited to ALLOWED_READ_DIRS and never reach secret files."""
    if is_secret_path(raw_path, root):
        return True
    rel = (_rel_posix(raw_path, root) or "").lower()
    return not any(rel == d or rel.startswith(d + "/") for d in ALLOWED_READ_DIRS)


def is_blocked_write_path(raw_path: str, root: Path = REPO_ROOT) -> bool:
    """Return True if a write/edit target is outside allowed dirs or hits sensitive files."""
    rel = _rel_posix(raw_path, root)
    if rel is None:
        return True
    low = rel.lower()
    parts = [p.lower() for p in Path(rel).parts]
    for blocked in BLOCKED_PATH_PARTS:
        if blocked in parts or any(p.startswith(blocked) for p in parts):
            return True
    return not any(low.startswith(prefix) for prefix in ALLOWED_WRITE_PREFIXES)


def build_admin_policies(root: Path = REPO_ROOT) -> list[Any]:
    """Allowlist policies for Admin code-edit sessions.

    Everything is denied (`deny("*")`) except path-checked read tools and path-checked
    writes inside ALLOWED_WRITE_PREFIXES. The SDK evaluates specific-tool DENY before
    specific-tool APPROVE before the wildcard, so the conditional denies win.
    `search_directory` (grep over file contents), shell, web, subagent, workflow and
    schedule tools fall through to the wildcard deny.
    """
    from google.antigravity.hooks import policy

    # every path-like arg is checked; a call with none is denied (fail closed)
    def blocked_read(args: dict[str, Any]) -> bool:
        paths = _extract_path_args(args)
        return not paths or any(is_blocked_read_path(p, root) for p in paths)

    def blocked_write(args: dict[str, Any]) -> bool:
        paths = _extract_path_args(args)
        return not paths or any(is_blocked_write_path(p, root) for p in paths)

    rules: list[Any] = []
    for tool in ADMIN_READ_TOOLS:
        rules += [
            policy.deny(tool, when=blocked_read, name=f"deny_disallowed_{tool}"),
            policy.allow(tool, name=f"allow_{tool}"),
        ]
    for tool in ADMIN_WRITE_TOOLS:
        rules += [
            policy.deny(tool, when=blocked_write, name=f"deny_disallowed_{tool}"),
            policy.allow(tool, name=f"allow_{tool}"),
        ]
    rules.append(policy.deny("*", name="deny_all_other_tools"))
    return rules


def _extract_interaction_text(interaction: Any) -> str:
    txt = getattr(interaction, "output_text", None)
    if isinstance(txt, str) and txt.strip():
        return txt.strip()
    outputs = getattr(interaction, "outputs", None) or []
    parts: list[str] = []
    for item in outputs:
        t = getattr(item, "text", None)
        if isinstance(t, str) and t.strip():
            parts.append(t.strip())
    return "\n".join(parts).strip() or "응답이 비어 있습니다."


def _extract_usage(obj: Any) -> dict[str, Any] | None:
    usage = getattr(obj, "usage", None)
    if usage is None:
        return None
    if isinstance(usage, dict):
        return usage
    if hasattr(usage, "model_dump"):
        return dict(usage.model_dump(exclude_none=True))
    return None


async def run_user_agent(
    prompt: str,
    *,
    previous_interaction_id: str | None = None,
    context_summary: str = "",
) -> AgentResult:
    """Real-time user response via Google Gen AI SDK Interactions API (no server FS access)."""
    api_key = get_api_key()
    if not api_key:
        raise AgentConfigError(
            "AGENT_API_KEY_MISSING",
            f"GEMINI_API_KEY가 설정되지 않았습니다. Google AI Studio({API_KEY_HELP_URL})에서 키를 발급받아 .env에 등록하세요.",
        )
    try:
        from google import genai
    except ImportError as exc:
        raise AgentConfigError(
            "AGENT_SDK_MISSING",
            "google-genai 패키지가 설치되지 않았습니다.",
            http_status=503,
        ) from exc

    full_input = (
        f"[AX-CAD 화면 컨텍스트]\n{context_summary}\n\n[사용자 요청]\n{prompt}"
        if context_summary
        else prompt
    )
    client = genai.Client(api_key=api_key, http_options=GENAI_HTTP_OPTIONS)
    models_to_try = [DEFAULT_GEMINI_MODEL] + [
        m for m in GEMINI_FALLBACK_MODELS if m != DEFAULT_GEMINI_MODEL
    ]
    interaction = None
    last_exc: Exception | None = None
    for target_model in models_to_try:
        kwargs: dict[str, Any] = {
            "model": target_model,
            "input": full_input,
            "system_instruction": (
                "너는 AX-CAD(2D/3D CAD 및 한국표준 자동 견적 시스템)의 실시간 AI Agent이다. "
                "일반 사용자의 도면 작업, 3D 모델링, 견적, UI 사용법 질문에 한국어로 명확하고 간결하게 답변하라. "
                "서버 파일 수정은 관리자(Admin) 전용 모드에서만 가능함을 안내하라."
            ),
        }
        if previous_interaction_id:
            kwargs["previous_interaction_id"] = previous_interaction_id
        try:
            interaction = await client.aio.interactions.create(**kwargs)
            break
        except Exception as exc:  # noqa: BLE001
            last_exc = exc
            continue

    if interaction is None:
        if last_exc:
            raise last_exc
        raise AgentConfigError("AGENT_CALL_FAILED", "Gemini 모델 응답을 받지 못했습니다.")
    return AgentResult(
        text=_extract_interaction_text(interaction),
        mode="user",
        interaction_id=getattr(interaction, "id", None),
        usage=_extract_usage(interaction),
    )


async def run_admin_code_agent(
    prompt: str,
    *,
    context_summary: str = "",
    root: Path = REPO_ROOT,
) -> AgentResult:
    """Admin-only codebase analysis & modification via Google Antigravity SDK."""
    if not code_edit_enabled():
        raise AgentConfigError(
            "AGENT_CODE_EDIT_DISABLED",
            "Admin 코드 수정 모드가 비활성화되어 있습니다(AGENT_CODE_EDIT_ENABLED). 운영 환경에서는 사용할 수 없습니다.",
            http_status=403,
        )
    api_key = get_api_key()
    if not api_key:
        raise AgentConfigError(
            "AGENT_API_KEY_MISSING",
            f"GEMINI_API_KEY가 설정되지 않았습니다. Google AI Studio({API_KEY_HELP_URL})에서 키를 발급받아 .env에 등록하세요.",
        )
    try:
        from google.antigravity import Agent, LocalAgentConfig
    except ImportError as exc:
        raise AgentConfigError(
            "AGENT_SDK_MISSING",
            "google-antigravity 패키지가 설치되지 않았습니다.",
            http_status=503,
        ) from exc

    system_instructions = (
        "너는 AX-CAD의 Admin 전용 자율 코딩 에이전트이다. "
        "허용된 소스 디렉터리(frontend/src, backend/api, core) 안에서만 안전하게 코드를 분석·수정한다. "
        ".env, 시크릿, DB 마이그레이션, 배포/설치 설정, 패키지 매니페스트 수정 및 셸 명령 실행은 금지된다. "
        "작업 완료 후 수정한 파일 경로, 변경 요약, 권장 검증 명령을 한국어로 간결하게 보고하라."
    )
    config = LocalAgentConfig(
        api_key=api_key,
        workspaces=[str(root)],
        system_instructions=system_instructions,
        policies=build_admin_policies(root),
    )
    full_prompt = (
        f"[현재 화면 컨텍스트]\n{context_summary}\n\n[Admin 수정 요청]\n{prompt}"
        if context_summary
        else prompt
    )
    import asyncio

    async def _run() -> Any:
        async with Agent(config=config) as agent:
            response = await agent.chat(full_prompt)
            return await response.text()

    try:
        text = await asyncio.wait_for(_run(), timeout=ADMIN_AGENT_TIMEOUT_S)
    except TimeoutError as exc:
        raise TimeoutError(
            f"Admin 코딩 에이전트 응답 시간({ADMIN_AGENT_TIMEOUT_S:.0f}초)이 초과되었습니다."
        ) from exc
    return AgentResult(
        text=text.strip() if isinstance(text, str) else str(text),
        mode="admin_code",
    )


def build_readonly_policies() -> list[Any]:
    """Deny all filesystem & shell tools when Antigravity SDK runs in general Drawing/Support mode."""
    from google.antigravity.hooks import policy

    return [
        policy.deny("run_command", name="deny_shell"),
        policy.deny("create_file", name="deny_create"),
        policy.deny("edit_file", name="deny_edit"),
        policy.deny("view_file", name="deny_read"),
    ]


def call_gemini_sync(
    prompt: str,
    *,
    system_instruction: str,
    model: str = DEFAULT_GEMINI_MODEL,
) -> tuple[str, str]:
    """Tier 2: Synchronous Gemini API (free tier via GEMINI_API_KEY) call for Copilot Drawing/Support."""
    api_key = get_api_key()
    if not api_key:
        raise AgentConfigError(
            "AGENT_API_KEY_MISSING",
            f"GEMINI_API_KEY가 설정되지 않았습니다. Google AI Studio({API_KEY_HELP_URL})에서 무료 키를 발급받아 .env에 등록하세요.",
        )
    try:
        from google import genai
    except ImportError as exc:
        raise AgentConfigError(
            "AGENT_SDK_MISSING",
            "google-genai 패키지가 설치되지 않았습니다.",
            http_status=503,
        ) from exc

    client = genai.Client(api_key=api_key, http_options=GENAI_HTTP_OPTIONS)
    models_to_try = [model] + [m for m in GEMINI_FALLBACK_MODELS if m != model]
    last_exc: Exception | None = None
    for target_model in models_to_try:
        try:
            interaction = client.interactions.create(
                model=target_model,
                input=prompt,
                system_instruction=system_instruction,
                timeout=15.0,
            )
            return _extract_interaction_text(interaction), target_model
        except Exception as exc:  # noqa: BLE001
            last_exc = exc
            # If rate limited (503/429) or model missing (404), try next fallback model
            continue
    if last_exc:
        raise last_exc
    return "응답이 비어 있습니다.", model


async def _call_antigravity_readonly_async(
    prompt: str,
    *,
    system_instruction: str,
) -> tuple[str, str]:
    api_key = get_api_key()
    if not api_key:
        raise AgentConfigError(
            "AGENT_API_KEY_MISSING",
            f"GEMINI_API_KEY가 설정되지 않았습니다. Google AI Studio({API_KEY_HELP_URL})에서 무료 키를 발급받아 .env에 등록하세요.",
        )
    try:
        from google.antigravity import Agent, LocalAgentConfig
    except ImportError as exc:
        raise AgentConfigError(
            "AGENT_SDK_MISSING",
            "google-antigravity 패키지가 설치되지 않았습니다.",
            http_status=503,
        ) from exc

    import asyncio

    config = LocalAgentConfig(
        api_key=api_key,
        model=DEFAULT_GEMINI_MODEL,
        tools=[],  # Drawing/Support 질의응답에서는 불필요한 파일/셸 탐색 루프 원천 차단
        system_instructions=system_instruction,
        policies=build_readonly_policies(),
    )

    async def _run() -> Any:
        async with Agent(config=config) as agent:
            response = await agent.chat(prompt)
            return await response.text()

    # covers Agent startup too, not only chat()
    text = await asyncio.wait_for(_run(), timeout=READONLY_AGENT_TIMEOUT_S)
    return (text.strip() if isinstance(text, str) else str(text)), "antigravity-sdk"


def call_antigravity_readonly_sync(
    prompt: str,
    *,
    system_instruction: str,
) -> tuple[str, str]:
    """Tier 3: Safe read-only Antigravity SDK call for Copilot Drawing/Support."""
    import asyncio
    import concurrent.futures

    # no `with`: its shutdown(wait=True) would block until a hung thread finishes
    executor = concurrent.futures.ThreadPoolExecutor(max_workers=1)
    future = executor.submit(
        asyncio.run,
        _call_antigravity_readonly_async(prompt, system_instruction=system_instruction),
    )
    try:
        return future.result(timeout=READONLY_AGENT_TIMEOUT_S)
    except (concurrent.futures.TimeoutError, TimeoutError) as exc:
        raise TimeoutError(
            f"Antigravity SDK 응답 시간({READONLY_AGENT_TIMEOUT_S:.0f}초)이 초과되었습니다."
        ) from exc
    finally:
        executor.shutdown(wait=False, cancel_futures=True)
