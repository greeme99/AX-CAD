"use client";

import { useState } from "react";
import { api, errText } from "@/lib/api";
import { useApi } from "@/lib/useApi";
import { btn2, btnPrimary, Err, field } from "@/components/ui";
import { useCopilot } from "./CopilotProvider";

type AgentStatus = {
  genai_sdk_installed: boolean;
  antigravity_sdk_installed: boolean;
  api_key_configured: boolean;
  api_key_help_url: string;
  allowed_write_dirs: string[];
  can_edit_code: boolean;
};

type AgentReply = {
  mode: "user" | "admin_code";
  output: string;
  interaction_id: string | null;
  usage: Record<string, unknown> | null;
};

type ChatItem = {
  role: "user" | "agent";
  mode: "user" | "admin_code";
  text: string;
};

export default function AgentTab() {
  const cp = useCopilot()!;
  const st = useApi<AgentStatus>("/agent/status");
  const status = st.data;
  const canEditCode = Boolean(status?.can_edit_code);

  const [mode, setMode] = useState<"user" | "admin_code">("user");
  const [prompt, setPrompt] = useState("");
  const [interactionId, setInteractionId] = useState<string | null>(null);
  const [items, setItems] = useState<ChatItem[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const activeMode = canEditCode ? mode : "user";

  async function send() {
    const text = prompt.trim();
    if (!text || busy) return;
    setBusy(true);
    setError(null);
    setItems((prev) => [...prev, { role: "user", mode: activeMode, text }]);
    setPrompt("");
    try {
      const res = await api<AgentReply>("/agent/chat", {
        method: "POST",
        json: {
          prompt: text,
          mode: activeMode,
          previous_interaction_id: activeMode === "user" ? interactionId : null,
          context: {
            page: cp.context.page,
            document_id: cp.context.document_id ?? null,
            revision_id: cp.context.revision_id ?? null,
            quote_id: cp.context.quote_id ?? null,
          },
        },
      });
      if (res.interaction_id) setInteractionId(res.interaction_id);
      setItems((prev) => [...prev, { role: "agent", mode: res.mode, text: res.output }]);
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex h-full flex-col gap-3 p-3 text-sm">
      <div className="flex flex-wrap items-center gap-1.5 text-xs">
        <span className={`rounded-full px-2 py-0.5 font-medium ${status?.genai_sdk_installed ? "bg-snap/15 text-[var(--color-success-text)]" : "bg-muted text-muted-foreground"}`}>
          GenAI SDK {status?.genai_sdk_installed ? "준비" : "미설치"}
        </span>
        <span className={`rounded-full px-2 py-0.5 font-medium ${status?.antigravity_sdk_installed ? "bg-snap/15 text-[var(--color-success-text)]" : "bg-muted text-muted-foreground"}`}>
          Antigravity SDK {status?.antigravity_sdk_installed ? "준비" : "미설치"}
        </span>
        {items.length > 0 && (
          <button
            type="button"
            className="ml-auto text-xs text-muted-foreground underline hover:text-foreground"
            onClick={() => {
              setItems([]);
              setInteractionId(null);
              setError(null);
            }}
          >
            새 대화
          </button>
        )}
      </div>

      {status && !status.api_key_configured && (
        <div role="status" className="space-y-1 rounded-md border border-[var(--color-cad-warning)]/40 bg-[var(--color-cad-warning)]/12 p-2.5 text-xs">
          <p className="font-semibold text-[var(--color-cad-warning)]">GEMINI_API_KEY 설정 필요</p>
          <p className="text-body">
            루트 <code className="font-mono">.env</code>에 <code className="font-mono">GEMINI_API_KEY=...</code>를 추가한 뒤 백엔드를 재시작하세요.
          </p>
          <a
            href={status.api_key_help_url}
            target="_blank"
            rel="noreferrer"
            className="inline-block font-medium text-[var(--color-primary)] underline"
          >
            Google AI Studio에서 API 키 발급 →
          </a>
        </div>
      )}

      {canEditCode && (
        <div className="space-y-1.5">
          <div role="group" aria-label="AI Agent 실행 모드" className="grid grid-cols-2 gap-1 rounded-md border border-line bg-muted p-1">
            <button
              type="button"
              aria-pressed={activeMode === "user"}
              onClick={() => setMode("user")}
              className={`rounded px-2 py-1 text-xs font-medium transition-colors ${activeMode === "user" ? "bg-card text-foreground shadow-xs" : "text-muted-foreground hover:text-foreground"}`}
            >
              일반 실시간 대응
            </button>
            <button
              type="button"
              aria-pressed={activeMode === "admin_code"}
              onClick={() => setMode("admin_code")}
              className={`rounded px-2 py-1 text-xs font-medium transition-colors ${activeMode === "admin_code" ? "bg-[var(--color-cad-warning)]/20 text-[var(--color-cad-warning)] shadow-xs" : "text-muted-foreground hover:text-foreground"}`}
            >
              Admin 코드 수정
            </button>
          </div>
          {activeMode === "admin_code" && (
            <p className="rounded-md border border-[var(--color-cad-warning)]/35 bg-[var(--color-cad-warning)]/10 px-2.5 py-1.5 text-xs text-body">
              <strong className="text-[var(--color-cad-warning)]">Admin 안전 쓰기 모드</strong>: 허용 경로(
              <code className="font-mono">{status?.allowed_write_dirs.join(", ")}</code>)만 수정 가능 · 시크릿/마이그레이션/셸 차단 · 감사 로그 기록
            </p>
          )}
        </div>
      )}

      <div className="min-h-0 flex-1 space-y-2 overflow-y-auto pr-0.5">
        {items.length === 0 && (
          <p className="rounded-md border border-dashed border-line p-3 text-xs text-muted-foreground">
            {activeMode === "admin_code"
              ? "Admin 권한으로 AX-CAD 소스 코드 분석 및 안전한 수정을 요청할 수 있습니다."
              : "2D 도면, 3D 모델링, 견적, 사용법 등 실시간으로 질문하세요."}
          </p>
        )}
        {items.map((m, idx) => (
          <div
            key={idx}
            className={`rounded-lg px-3 py-2 text-xs whitespace-pre-wrap ${
              m.role === "user"
                ? "ml-6 bg-[var(--color-primary-light)] text-foreground"
                : m.mode === "admin_code"
                  ? "mr-2 border border-[var(--color-cad-warning)]/35 bg-background text-body"
                  : "mr-2 border border-line bg-background text-body"
            }`}
          >
            {m.role === "agent" && (
              <div className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                {m.mode === "admin_code" ? "Antigravity SDK · Admin" : "GenAI Agent"}
              </div>
            )}
            {m.text}
          </div>
        ))}
        {busy && <p className="text-xs text-muted-foreground">{activeMode === "admin_code" ? "Admin 코딩 에이전트 실행 중..." : "응답 생성 중..."}</p>}
      </div>

      <Err text={error} />

      <form
        className="space-y-2 border-t border-line pt-2"
        onSubmit={(e) => {
          e.preventDefault();
          void send();
        }}
      >
        <textarea
          rows={3}
          value={prompt}
          disabled={busy}
          onChange={(e) => setPrompt(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              void send();
            }
          }}
          placeholder={activeMode === "admin_code" ? "예: PropertyInspector의 단위 표시를 보강해줘" : "요구사항이나 질문을 입력하세요 (Enter 전송)"}
          className={`${field} resize-none text-xs`}
        />
        <div className="flex justify-end gap-2">
          {busy && (
            <button type="button" className={btn2} disabled>
              처리 중
            </button>
          )}
          <button type="submit" disabled={busy || !prompt.trim()} className={btnPrimary}>
            {activeMode === "admin_code" ? "코드 에이전트 실행" : "전송"}
          </button>
        </div>
      </form>
    </div>
  );
}
