"""Tests for dual-mode AI Agent SDK (google-genai user chat + google-antigravity Admin code-edit)."""

from __future__ import annotations

from sqlalchemy import select
from sqlalchemy.orm import Session

from backend.db.models import AuditLog
from backend.db.session import engine
from core.agent import runtime


def test_write_and_secret_path_policies():
    # Allowed source directories
    assert runtime.is_blocked_write_path("frontend/src/components/copilot/AgentTab.tsx") is False
    assert runtime.is_blocked_write_path("backend/api/routes_agent.py") is False
    assert runtime.is_blocked_write_path("core/agent/runtime.py") is False

    # Blocked sensitive paths & path traversal
    for bad in (
        ".env",
        ".env.local",
        "backend/db/migrations/versions/0001_initial.py",
        "deploy/compose.yaml",
        "installer/windows/build.ps1",
        "pyproject.toml",
        "uv.lock",
        "frontend/package.json",
        "frontend/pnpm-lock.yaml",
        ".github/workflows/ci.yml",
        "../../etc/passwd",
        "docs/TASKS.md",
    ):
        assert runtime.is_blocked_write_path(bad) is True, f"Should block write: {bad}"

    # Secret read protection
    assert runtime.is_secret_path(".env") is True
    assert runtime.is_secret_path(".env.production") is True
    assert runtime.is_secret_path("frontend/src/app/page.tsx") is False
    for bad in (
        "certs/server.pem",
        "keys/id.key",
        "aws_credentials.json",
        ".claude/settings.local.json",
    ):
        assert runtime.is_secret_path(bad) is True, f"Should block read: {bad}"


def _decide(tool: str, args: dict) -> bool:
    import asyncio

    from google.antigravity import types
    from google.antigravity.hooks import policy

    hook = policy.enforce(runtime.build_admin_policies())
    return asyncio.run(hook.run(None, types.ToolCall(name=tool, args=args))).allow


def test_admin_policy_is_allowlist():
    # tools outside the allowlist are denied whatever their args
    for tool in (
        "search_directory",
        "read_url_content",
        "search_web",
        "invoke_subagent",
        "run_workflow",
        "schedule",
        "run_command",
        "some_future_tool",
    ):
        assert _decide(tool, {"path": "core/agent/runtime.py"}) is False, tool
    # path-checked reads and writes
    src = str(runtime.REPO_ROOT / "core" / "agent" / "runtime.py")
    assert _decide("view_file", {"path": src}) is True
    assert _decide("view_file", {"path": (runtime.REPO_ROOT / "core").as_uri() + "/x.py"}) is True
    assert _decide("view_file", {"path": str(runtime.REPO_ROOT / ".env")}) is False
    assert _decide("view_file", {}) is False
    assert _decide("list_directory", {"directory_path": str(runtime.REPO_ROOT / "core")}) is True
    root = runtime.REPO_ROOT
    for bad_read in (
        {"path": str(root / ".env") + "::$DATA"},  # NTFS alternate data stream
        {"path": str(root / ".env.")},  # Windows trailing dot
        {"path": "~/.ssh/id_rsa"},
        {"path": str(root / ".git" / "config")},
        {"path": str(root / ".agents" / "mcp_config.json")},
        {"path": str(root / "pyproject.toml")},  # outside read dirs
        {"path": src, "SearchDirectory": str(root / ".claude")},  # every path arg checked
        {"path": "FILE:///" + str(root / ".env").replace("\\", "/")},
    ):
        assert _decide("view_file", bad_read) is False, bad_read
    assert _decide("edit_file", {"TargetFile": src}) is True
    assert _decide("edit_file", {"TargetFile": str(runtime.REPO_ROOT / "pyproject.toml")}) is False
    assert _decide("create_file", {"path": str(runtime.REPO_ROOT / "docs" / "x.md")}) is False


def test_admin_code_mode_disabled_by_default(client, world, monkeypatch):
    monkeypatch.delenv("AGENT_CODE_EDIT_ENABLED", raising=False)
    monkeypatch.setattr(runtime, "load_env", lambda: None)
    r = client.post(
        "/api/agent/chat",
        json={"prompt": "Modify frontend code", "mode": "admin_code"},
        headers=world.h["admin"],
    )
    assert r.status_code == 403
    assert r.json()["error"]["code"] == "AGENT_CODE_EDIT_DISABLED"
    st = client.get("/api/agent/status", headers=world.h["admin"]).json()["data"]
    assert st["can_edit_code"] is False
    with Session(engine()) as db:
        row = db.scalars(
            select(AuditLog)
            .where(AuditLog.action == "AGENT_CODE_EDIT_FAILED")
            .order_by(AuditLog.audit_log_id.desc())
        ).first()
        assert row is not None and row.new_value["error"] == "AGENT_CODE_EDIT_DISABLED"


def test_admin_agent_failure_is_audited(client, world, monkeypatch):
    async def boom(prompt: str, **kwargs):
        raise RuntimeError("provider says: secret-ish detail")

    monkeypatch.setattr(runtime, "run_admin_code_agent", boom)
    r = client.post(
        "/api/agent/chat",
        json={"prompt": "audit me", "mode": "admin_code"},
        headers=world.h["admin"],
    )
    assert r.status_code == 502
    assert "secret-ish" not in r.text
    with Session(engine()) as db:
        actions = [
            a.action
            for a in db.scalars(
                select(AuditLog)
                .where(AuditLog.object_type == "agent_code")
                .order_by(AuditLog.audit_log_id.desc())
                .limit(2)
            )
        ]
    assert actions == ["AGENT_CODE_EDIT_FAILED", "AGENT_CODE_EDIT_ATTEMPT"]


def test_admin_agent_times_out(monkeypatch):
    import asyncio
    import types as pytypes

    import pytest

    class SlowAgent:
        def __init__(self, config):
            pass

        async def __aenter__(self):
            await asyncio.sleep(10)

        async def __aexit__(self, *a):
            return False

    fake = pytypes.SimpleNamespace(Agent=SlowAgent, LocalAgentConfig=lambda **kw: kw)
    monkeypatch.setitem(__import__("sys").modules, "google.antigravity", fake)
    monkeypatch.setattr(runtime, "code_edit_enabled", lambda: True)
    monkeypatch.setattr(runtime, "get_api_key", lambda: "k")
    monkeypatch.setattr(runtime, "build_admin_policies", lambda root: [])
    monkeypatch.setattr(runtime, "ADMIN_AGENT_TIMEOUT_S", 0.1)
    with pytest.raises(TimeoutError):
        asyncio.run(runtime.run_admin_code_agent("x"))


def test_foreign_interaction_id_is_ignored(client, world, monkeypatch):
    seen: list = []

    async def fake_user(prompt: str, **kwargs):
        seen.append(kwargs.get("previous_interaction_id"))
        return runtime.AgentResult(text="ok", mode="user", interaction_id=f"int-{len(seen)}")

    monkeypatch.setattr(runtime, "run_user_agent", fake_user)
    chat = {"prompt": "hi", "mode": "user"}
    client.post("/api/agent/chat", json=chat, headers=world.h["designer"])  # -> int-1
    client.post(
        "/api/agent/chat",
        json={**chat, "previous_interaction_id": "int-1"},
        headers=world.h["designer"],
    )
    client.post(
        "/api/agent/chat",
        json={**chat, "previous_interaction_id": "int-1"},
        headers=world.h["admin"],
    )
    assert seen == [None, "int-1", None]


def test_agent_status_rbac(client, world, monkeypatch):
    monkeypatch.setattr(runtime, "code_edit_enabled", lambda: True)
    r_admin = client.get("/api/agent/status", headers=world.h["admin"])
    assert r_admin.status_code == 200
    d_admin = r_admin.json()["data"]
    assert d_admin["can_edit_code"] is True
    assert d_admin["genai_sdk_installed"] is True
    assert d_admin["antigravity_sdk_installed"] is True

    r_user = client.get("/api/agent/status", headers=world.h["designer"])
    assert r_user.status_code == 200
    assert r_user.json()["data"]["can_edit_code"] is False


def test_non_admin_blocked_from_admin_code_mode(client, world):
    r = client.post(
        "/api/agent/chat",
        json={"prompt": "Modify frontend code", "mode": "admin_code"},
        headers=world.h["designer"],
    )
    assert r.status_code == 403


def test_missing_api_key_returns_clear_400(client, world, monkeypatch):
    monkeypatch.setattr(runtime, "get_api_key", lambda: "")
    r = client.post(
        "/api/agent/chat",
        json={"prompt": "2D 스냅 사용법 알려줘", "mode": "user"},
        headers=world.h["designer"],
    )
    assert r.status_code == 400
    err = r.json()["error"]
    assert err["code"] == "AGENT_API_KEY_MISSING"
    assert "aistudio.google.com" in err["message"]


def test_user_and_admin_modes_mocked_and_audited(client, world, monkeypatch):
    async def fake_user(prompt: str, **kwargs):
        return runtime.AgentResult(
            text=f"답변: {prompt}",
            mode="user",
            interaction_id="int-12345",
            usage={"total_tokens": 42},
        )

    async def fake_admin(prompt: str, **kwargs):
        return runtime.AgentResult(
            text=f"수정 완료: {prompt}",
            mode="admin_code",
        )

    monkeypatch.setattr(runtime, "run_user_agent", fake_user)
    monkeypatch.setattr(runtime, "run_admin_code_agent", fake_admin)

    # 1. User real-time mode
    r_u = client.post(
        "/api/agent/chat",
        json={"prompt": "치수 기입 단축키는?", "mode": "user"},
        headers=world.h["designer"],
    )
    assert r_u.status_code == 200
    du = r_u.json()["data"]
    assert du["mode"] == "user"
    assert du["interaction_id"] == "int-12345"
    assert "치수 기입 단축키는?" in du["output"]

    # 2. Admin code-edit mode + AuditLog verification
    r_a = client.post(
        "/api/agent/chat",
        json={"prompt": "PropertyInspector 단위 표시 보강", "mode": "admin_code"},
        headers=world.h["admin"],
    )
    assert r_a.status_code == 200
    da = r_a.json()["data"]
    assert da["mode"] == "admin_code"
    assert "수정 완료" in da["output"]

    with Session(engine()) as db:
        row = db.scalars(
            select(AuditLog)
            .where(AuditLog.action == "AGENT_CODE_EDIT")
            .order_by(AuditLog.audit_log_id.desc())
        ).first()
        assert row is not None
        assert row.object_type == "agent_code"
        assert row.user_id == world.ids["admin"]


def test_copilot_three_tier_fallback_and_explicit_engine(client, world, monkeypatch):
    # 1. Auto 3-tier fallback on /api/copilot/ask: Rule misses -> Gemini fails -> Antigravity succeeds
    def fail_gemini(prompt: str, **kwargs):
        raise RuntimeError("gemini 429")

    def ok_ag(prompt: str, **kwargs):
        return ("Antigravity 분석 결과입니다.", "antigravity-sdk")

    monkeypatch.setattr(runtime, "call_gemini_sync", fail_gemini)
    monkeypatch.setattr(runtime, "call_antigravity_readonly_sync", ok_ag)

    r_auto = client.post(
        "/api/copilot/ask",
        json={
            "message": "zzzzquantumxyz qwertyuiop",
            "context": {"page": "other"},
            "engine": "auto",
        },
        headers=world.h["designer"],
    )
    assert r_auto.status_code == 200
    d_auto = r_auto.json()["data"]
    assert d_auto["source"] == "ANTIGRAVITY"
    assert d_auto["fallback_chain"] == ["RULE", "GEMINI", "ANTIGRAVITY"]
    assert "Antigravity" in d_auto["answer"]

    # 2. Explicit model selection (Antigravity-SDK) bypasses Rulebase even for a rule-matchable prompt
    r_sel = client.post(
        "/api/copilot/draw",
        json={"text": "100x50 사각형", "page": "cad2d", "engine": "antigravity"},
        headers=world.h["designer"],
    )
    assert r_sel.status_code == 200
    d_sel = r_sel.json()["data"]
    assert d_sel["source"] == "ANTIGRAVITY"
    assert d_sel["fallback_chain"] == ["ANTIGRAVITY"]

    # 3. Rule-only mode stops at Tier 1 on /api/copilot/code (VBA)
    r_vba_rule = client.post(
        "/api/copilot/code",
        json={"lang": "vba", "text": "200x100 사각형 그려줘", "page": "cad2d", "engine": "rule"},
        headers=world.h["designer"],
    )
    assert r_vba_rule.status_code == 200
    d_vba = r_vba_rule.json()["data"]
    assert d_vba["source"] == "RULE"
    assert "Sub Main()" in d_vba["code"]

    # 4. Explicit Gemini selection on /api/copilot/code (LISP)
    monkeypatch.setattr(
        runtime,
        "call_gemini_sync",
        lambda prompt, **kwargs: ('(command "C" (list 0 0) 25)', "gemini-2.5-flash"),
    )
    r_gem = client.post(
        "/api/copilot/code",
        json={"lang": "lisp", "text": "반지름 25 원", "page": "cad2d", "engine": "gemini"},
        headers=world.h["designer"],
    )
    assert r_gem.status_code == 200
    d_gem = r_gem.json()["data"]
    assert d_gem["source"] == "GEMINI"
    assert d_gem["model"] == "gemini-2.5-flash"
    assert d_gem["fallback_chain"] == ["GEMINI"]
    assert '(command "C"' in d_gem["code"]
