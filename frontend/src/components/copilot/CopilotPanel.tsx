"use client";

import { useEffect, useRef, useState } from "react";
import { api, can, errText, type User } from "@/lib/api";
import {
  ENGINE_OPTIONS,
  findingsPath,
  loadEngine,
  runnable,
  saveEngine,
  SEVERITY_LABEL,
  SOURCE_LABEL,
  whereToRun,
  type Action,
  type Answer,
  type CopilotEngine,
  type Finding,
  type Findings,
  type Settings,
  type Topic,
} from "@/lib/copilot";
import { useApi } from "@/lib/useApi";
import { btn2, btnPrimary, field } from "@/components/ui";
import { useCopilot } from "./CopilotProvider";
import AgentTab from "./AgentTab";
import DrawTab from "./DrawTab";
import LispTab from "./LispTab";
import VbaTab from "./VbaTab";

type Tab = "drawing" | "support" | "agent";
type Sub = "text" | "lisp" | "vba" | "check" | "chat" | "help" | "agent";
type Msg = {
  role: "user" | "bot";
  text: string;
  source?: Answer["source"];
  model?: string | null;
  fallback_chain?: string[];
  actions?: Action[];
  related?: Topic[];
  done?: string;
};
type AgentStatusLite = {
  genai_sdk_installed: boolean;
  antigravity_sdk_installed: boolean;
  api_key_configured: boolean;
  api_key_help_url: string;
};
const MAX_MSGS = 40;
const SEV_STYLE: Record<Finding["severity"], string> = {
  ERROR: "border-red-500/60 bg-red-500/10 text-red-700 dark:text-red-300",
  WARN: "border-amber-500/60 bg-amber-500/10 text-amber-800 dark:text-amber-200",
  INFO: "border-line bg-[var(--color-bg-subtle)] text-body",
};

export default function CopilotPanel() {
  const cp = useCopilot()!;
  const drawable = cp.context.page === "cad2d" || cp.context.page === "model3d";
  // Track 11: Drawing (text to draw, AX-LISP) and Support (checks, questions, help)
  const [tab, setTab] = useState<Tab>(drawable ? "drawing" : "support");
  const [sub, setSub] = useState<Record<Tab, Sub>>({ drawing: "text", support: "check", agent: "agent" });
  const [engine, setEngine] = useState<CopilotEngine>(() =>
    loadEngine(typeof window === "undefined" ? undefined : window.localStorage),
  );
  const agentStatus = useApi<AgentStatusLite>("/agent/status");
  const closeRef = useRef<HTMLButtonElement>(null);
  useEffect(() => { closeRef.current?.focus(); }, []);
  const onEngineChange = (next: CopilotEngine) => {
    setEngine(next);
    saveEngine(typeof window === "undefined" ? undefined : window.localStorage, next);
  };
  const tabs: [Tab, string][] = [["drawing", "Drawing"], ["support", "Support"], ["agent", "AI Agent"]];
  const subs: Record<Tab, [Sub, string][]> = {
    drawing: cp.context.page === "model3d" ? [["text", "문장으로 그리기"], ["lisp", "LISP"]] : [["text", "문장으로 그리기"], ["lisp", "LISP"], ["vba", "VBA"]],
    support: [["check", cp.context.page === "quote" ? "견적 조언" : "설계 점검"], ["chat", "질문"], ["help", "도움말"]],
    agent: [],
  };
  const cur = sub[tab];
  const apiKeyReady = agentStatus.data?.api_key_configured ?? false;
  return (
    <aside
      id="copilot-panel"
      aria-label="AI-assistant"
      className="fixed inset-y-0 right-0 z-40 flex w-full max-w-[360px] flex-col border-l border-line bg-card shadow-[var(--shadow-card)] md:sticky md:top-0 md:h-screen md:w-[360px] md:shrink-0 md:shadow-none"
      onKeyDown={(e) => e.key === "Escape" && cp.setOpen(false)}
    >
      <div className="flex h-12 shrink-0 items-center gap-2 border-b border-line px-3">
        <span className="font-semibold text-foreground">AI-assistant</span>
        <span className="rounded bg-[var(--color-primary-light)] px-1.5 py-0.5 text-xs font-medium text-[var(--color-primary-hover)]">3단 Fallback</span>
        <span className="flex-1" />
        <button
          ref={closeRef}
          type="button"
          onClick={() => cp.setOpen(false)}
          aria-label="AI-assistant 감추기"
          title="감추기 (Ctrl+. / Esc)"
          className="rounded-md px-2 py-1 text-body hover:bg-hover focus-visible:outline-2 focus-visible:outline-ring"
        >
          ✕
        </button>
      </div>
      <div role="tablist" aria-label="AI-assistant 메뉴" className="flex shrink-0 gap-1 border-b border-line px-2 py-1.5">
        {tabs.map(([t, label]) => (
          <button
            key={t}
            type="button"
            role="tab"
            aria-selected={tab === t}
            onClick={() => setTab(t)}
            className={`rounded-md px-3 py-1 text-sm focus-visible:outline-2 focus-visible:outline-ring ${tab === t ? "bg-[var(--color-primary-light)] font-medium text-[var(--color-primary-hover)]" : "text-body hover:bg-hover"}`}
          >
            {label}
          </button>
        ))}
      </div>
      {tab !== "agent" && (
        <div className="shrink-0 space-y-1 border-b border-line bg-[var(--color-bg-subtle)]/60 px-2.5 py-1.5">
          <div className="flex items-center gap-1.5">
            <label htmlFor="copilot-engine" className="shrink-0 text-[11px] font-medium text-muted-foreground">
              엔진
            </label>
            <select
              id="copilot-engine"
              aria-label="AI 엔진 및 모델 선택"
              value={engine}
              onChange={(e) => onEngineChange(e.target.value as CopilotEngine)}
              className={`${field} py-1 text-xs`}
            >
              {ENGINE_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>
          {agentStatus.data && !apiKeyReady && (engine === "gemini" || engine === "antigravity") && (
            <p className="text-[11px] text-amber-700 dark:text-amber-300">
              GEMINI_API_KEY 미설정 —{" "}
              <a
                href={agentStatus.data.api_key_help_url}
                target="_blank"
                rel="noreferrer"
                className="underline"
              >
                무료 키 발급
              </a>{" "}
              후 .env에 등록하세요.
            </p>
          )}
        </div>
      )}
      {subs[tab].length > 0 && (
        <div role="tablist" aria-label={`${tab === "drawing" ? "Drawing" : "Support"} 하위 메뉴`} className="flex shrink-0 gap-1 border-b border-line px-2 py-1">
          {subs[tab].map(([t, label]) => (
            <button
              key={t}
              type="button"
              role="tab"
              aria-selected={cur === t}
              onClick={() => setSub((x) => ({ ...x, [tab]: t }))}
              className={`rounded px-2 py-0.5 text-xs focus-visible:outline-2 focus-visible:outline-ring ${cur === t ? "bg-[var(--color-bg-subtle)] font-medium text-foreground" : "text-muted-foreground hover:bg-hover"}`}
            >
              {label}
            </button>
          ))}
        </div>
      )}
      <div role="tabpanel" className="min-h-0 flex-1 overflow-y-auto">
        {cur === "agent" && <AgentTab />}
        {cur === "text" && (drawable ? <DrawTab engine={engine} /> : <ChatTab key="draw" mode="draw" engine={engine} />)}
        {cur === "lisp" && <LispTab engine={engine} />}
        {cur === "vba" && <VbaTab engine={engine} />}
        {cur === "check" && <CheckTab engine={engine} />}
        {cur === "chat" && <ChatTab key="ask" mode="ask" engine={engine} />}
        {cur === "help" && <HelpTab engine={engine} />}
      </div>
    </aside>
  );
}

function CheckTab({ engine }: { engine: CopilotEngine }) {
  const cp = useCopilot()!;
  const path = findingsPath(cp.context);
  const res = useApi<Findings>(path);
  const [aiBusy, setAiBusy] = useState(false);
  const [aiAdv, setAiAdv] = useState<Answer | null>(null);
  const [aiErr, setAiErr] = useState<string | null>(null);
  if (!path)
    return <p className="p-4 text-sm text-muted-foreground">도면·3D 모델·견적 화면에서 열면 지금 문서의 설계 문제(DFM)와 견적 검증 결과를 고칠 방법과 함께 보여 줍니다.</p>;
  const jump = cp.handlers.current?.target;
  const runAiAdvice = async () => {
    if (aiBusy) return;
    setAiBusy(true);
    setAiErr(null);
    try {
      const a = await api<Answer>("/copilot/ask", {
        method: "POST",
        json: {
          message:
            cp.context.page === "quote"
              ? "현재 견적 검증 결과를 바탕으로 원가·공정 리스크와 우선 개선 항목을 요약해 줘."
              : "현재 설계 점검(DFM) 결과를 바탕으로 우선순위와 구체적인 수정 방법을 요약해 줘.",
          context: cp.context,
          engine: engine === "rule" ? "rule" : engine,
        },
      });
      setAiAdv(a);
    } catch (e) {
      setAiErr(errText(e));
    } finally {
      setAiBusy(false);
    }
  };
  return (
    <div className="space-y-3 p-3">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        {res.data && (
          <span className="text-body">
            오류 <b>{res.data.counts.ERROR}</b> · 경고 <b>{res.data.counts.WARN}</b> · 참고 <b>{res.data.counts.INFO}</b>
          </span>
        )}
        <span className="flex-1" />
        <button type="button" className={btn2} onClick={res.reload}>
          다시 점검
        </button>
        <button type="button" className={btnPrimary} disabled={aiBusy} onClick={() => void runAiAdvice()}>
          {aiBusy ? "분석 중…" : "AI 심화 분석"}
        </button>
      </div>
      {aiErr && <p className="text-xs text-red-600">{aiErr}</p>}
      {aiAdv && (
        <div className="space-y-1 rounded-md border border-[var(--color-primary)]/40 bg-[var(--color-primary-light)]/40 p-2.5 text-xs">
          <p className="font-medium text-foreground">
            {SOURCE_LABEL[aiAdv.source]}
            {aiAdv.model ? ` · ${aiAdv.model}` : ""}
            {aiAdv.fallback_chain && aiAdv.fallback_chain.length > 1 ? ` (${aiAdv.fallback_chain.join("→")})` : ""}
          </p>
          <p className="whitespace-pre-wrap text-body">{aiAdv.answer}</p>
        </div>
      )}
      {res.error && <p className="text-sm text-red-600">{errText(res.error)}</p>}
      {!res.data && !res.error && <p className="text-sm text-muted-foreground">점검 중…</p>}
      {res.data && !res.data.findings.length && <p className="text-sm text-[var(--color-success-text)]">지적 사항이 없습니다.</p>}
      <ul className="space-y-2">
        {res.data?.findings.map((f, i) => (
          <li key={`${f.code}-${i}`} className={`rounded-md border p-2.5 text-sm ${SEV_STYLE[f.severity]}`}>
            <div className="flex items-start gap-2">
              <span className="shrink-0 rounded px-1 text-xs font-semibold">{SEVERITY_LABEL[f.severity]}</span>
              <span className="min-w-0 break-words">{f.message}</span>
            </div>
            <p className="mt-1 text-xs text-body">→ {f.fix}</p>
            {f.target && jump && (
              <button type="button" className="mt-1 text-xs text-[var(--color-primary)] hover:underline" onClick={() => jump(f.target!)}>
                {f.target.kind === "line" ? `라인 ${f.target.id}로 이동` : `피처 #${f.target.id} 선택`}
              </button>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

function ChatTab({ mode, engine }: { mode: "draw" | "ask"; engine: CopilotEngine }) {
  const cp = useCopilot()!;
  const [msgs, setMsgs] = useState<Msg[]>([
    {
      role: "bot",
      text:
        mode === "ask"
          ? "사용법·단축키·견적 규칙을 묻거나 '점검해 줘', '이미지 언더레이 방법', '자동 치수 기입'처럼 물어보세요."
          : cp.context.page === "cad2d"
          ? "무엇을 그릴까요? 예: '100x50 사각형과 치수', '이미지 언더레이', '자동 따라그리기', '반지름 20 원', '육각형 반지름 30'"
          : cp.context.page === "model3d"
            ? "예: '100x50x20 상자', '지름 30 높이 50 원통', 'M8 탭 구멍 4개', 'M10x30 볼트 8개', '탑뷰 보기', '바운딩 박스', '점검해 줘'"
            : "도면(2D) 또는 3D 모델 화면에서 문장으로 그릴 수 있습니다.",
    },
  ]);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => { end.current?.scrollIntoView({ block: "end" }); }, [msgs]);
  const push = (m: Msg) => setMsgs((xs) => [...xs, m].slice(-MAX_MSGS));

  const send = async () => {
    const q = text.trim();
    if (!q || busy) return;
    setText("");
    push({ role: "user", text: q });
    setBusy(true);
    try {
      const a = await api<Answer>("/copilot/ask", { method: "POST", json: { message: q, context: cp.context, engine } });
      push({ role: "bot", text: a.answer, source: a.source, model: a.model, fallback_chain: a.fallback_chain, actions: a.actions, related: a.related });
    } catch (e) {
      push({ role: "bot", text: errText(e) });
    } finally {
      setBusy(false);
    }
  };

  const run = async (i: number, a: Action) => {
    const h = cp.handlers.current ?? {};
    let err: string | null = null;
    try {
      if (a.kind === "cad2d" && h.cad2d) err = h.cad2d(a.inputs);
      else if (a.kind === "feature" && h.feature) err = await h.feature(a.feature_type, a.params);
      else if (a.kind === "dialog" && h.dialog) h.dialog(a.dialog, a.values);
    } catch (e) {
      err = errText(e);
    }
    setMsgs((xs) => xs.map((m, j) => (j === i ? { ...m, done: err ? `실행 실패: ${err}` : a.kind === "dialog" ? "창을 열었습니다" : "실행했습니다" } : m)));
  };

  return (
    <div className="flex h-full flex-col">
      <div className="min-h-0 flex-1 space-y-2 overflow-y-auto p-3" aria-live="polite">
        {msgs.map((m, i) => (
          <div key={i} className={m.role === "user" ? "ml-8 rounded-lg bg-[var(--color-primary-light)] p-2 text-sm text-foreground" : "mr-4 rounded-lg border border-line p-2 text-sm text-body"}>
            {m.source && (
              <span className="mb-1 block text-xs text-muted-foreground">
                {SOURCE_LABEL[m.source]}
                {m.model ? ` · ${m.model}` : ""}
                {m.fallback_chain && m.fallback_chain.length > 1 ? ` (${m.fallback_chain.join("→")})` : ""}
              </span>
            )}
            <p className="whitespace-pre-wrap break-words">{m.text}</p>
            {m.actions?.map((a, k) => (
              <div key={k} className="mt-2 rounded-md bg-[var(--color-bg-subtle)] p-2">
                <p className="text-xs font-medium text-foreground">미리보기: {a.summary}</p>
                {a.kind === "cad2d" && <code className="mt-1 block break-all font-mono text-xs text-body">{a.inputs.map((x) => (x === "" ? "⏎" : x)).join(" → ")}</code>}
                {a.kind === "feature" && <code className="mt-1 block break-all font-mono text-xs text-body">{a.feature_type} {JSON.stringify(a.params)}</code>}
                {m.done ? (
                  <p className="mt-1 text-xs text-muted-foreground">{m.done}</p>
                ) : runnable(a, cp.handlers.current ?? {}) ? (
                  <button type="button" className={`${btnPrimary} mt-2`} onClick={() => run(i, a)}>
                    {a.kind === "dialog" ? "열기" : "실행"}
                  </button>
                ) : (
                  <p className="mt-1 text-xs text-muted-foreground">{whereToRun[a.kind]}</p>
                )}
              </div>
            ))}
            {!!m.related?.length && (
              <ul className="mt-2 space-y-1 text-xs">
                {m.related.map((t) => (
                  <li key={t.id}>
                    <details>
                      <summary className="cursor-pointer text-[var(--color-primary)]">{t.q}</summary>
                      <p className="mt-1 text-body">{t.a}</p>
                    </details>
                  </li>
                ))}
              </ul>
            )}
          </div>
        ))}
        {busy && <p className="text-xs text-muted-foreground">생각 중…</p>}
        <div ref={end} />
      </div>
      <form
        className="flex shrink-0 gap-2 border-t border-line p-2"
        onSubmit={(e) => {
          e.preventDefault();
          void send();
        }}
      >
        <label htmlFor="copilot-input" className="sr-only">
          AI-assistant에게 묻기
        </label>
        <input id="copilot-input" value={text} maxLength={500} onChange={(e) => setText(e.target.value)} placeholder={mode === "draw" ? "그릴 것을 문장으로 입력하세요" : "질문을 입력하세요"} className={field} autoComplete="off" />
        <button type="submit" className={`${btnPrimary} shrink-0 whitespace-nowrap`} disabled={busy || !text.trim()}>
          보내기
        </button>
      </form>
    </div>
  );
}

function HelpTab({ engine }: { engine: CopilotEngine }) {
  const cp = useCopilot()!;
  const topics = useApi<{ topics: Topic[] }>(`/copilot/help?page=${cp.context.page}`);
  const me = useApi<User>("/auth/me");
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState(false);
  const [ans, setAns] = useState<Answer | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const askHelp = async () => {
    const trimmed = q.trim();
    if (!trimmed || busy) return;
    setBusy(true);
    setErr(null);
    try {
      const a = await api<Answer>("/copilot/ask", {
        method: "POST",
        json: { message: trimmed, context: cp.context, engine },
      });
      setAns(a);
    } catch (e) {
      setErr(errText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="space-y-3 p-3 text-sm">
      <p className="text-muted-foreground">단축키: Ctrl+. 패널 보이기/감추기 · Esc 닫기</p>
      <form
        className="flex gap-1.5"
        onSubmit={(e) => {
          e.preventDefault();
          void askHelp();
        }}
      >
        <label htmlFor="help-ai-q" className="sr-only">
          도움말 AI 질문
        </label>
        <input
          id="help-ai-q"
          value={q}
          maxLength={500}
          onChange={(e) => setQ(e.target.value)}
          placeholder="도움말 검색 / AI 질문…"
          className={`${field} text-xs`}
          autoComplete="off"
        />
        <button type="submit" className={`${btnPrimary} shrink-0 whitespace-nowrap`} disabled={busy || !q.trim()}>
          {busy ? "검색 중…" : "질문"}
        </button>
      </form>
      {err && <p className="text-xs text-red-600">{err}</p>}
      {ans && (
        <div className="space-y-1 rounded-md border border-line bg-[var(--color-bg-subtle)] p-2 text-xs">
          <p className="font-medium text-muted-foreground">
            {SOURCE_LABEL[ans.source]}
            {ans.model ? ` · ${ans.model}` : ""}
            {ans.fallback_chain && ans.fallback_chain.length > 1 ? ` (${ans.fallback_chain.join("→")})` : ""}
          </p>
          <p className="whitespace-pre-wrap text-body">{ans.answer}</p>
        </div>
      )}
      <ul className="space-y-2">
        {topics.data?.topics.map((t) => (
          <li key={t.id} className="rounded-md border border-line p-2">
            <details>
              <summary className="cursor-pointer font-medium text-foreground">{t.q}</summary>
              <p className="mt-1 text-body">{t.a}</p>
            </details>
          </li>
        ))}
      </ul>
      {me.data && can(me.data, "ADMIN") && <OllamaSettings />}
    </div>
  );
}

function OllamaSettings() {
  const s = useApi<Settings>("/copilot/settings");
  const [url, setUrl] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const save = (json: { ollama_enabled?: boolean; ollama_url?: string }) =>
    api<Settings>("/copilot/settings", { method: "PUT", json }).then(
      () => {
        setUrl(null);
        setNote("저장했습니다");
        s.reload();
      },
      (e) => setNote(errText(e)),
    );
  if (!s.data) return null;
  return (
    <section className="space-y-2 rounded-md border border-line p-2" aria-label="Ollama 설정">
      <h2 className="font-medium text-foreground">Ollama 연결 (관리자 · 지정 선택 전용)</h2>
      <p className="text-xs text-muted-foreground">
        3단 Fallback(Rulebase → GEMINI_API_KEY → Antigravity-SDK)과 무관하게 상단 엔진에서{" "}
        <b>지정 · Ollama (로컬 PC)</b>를 선택한 경우에만 이 PC의 Ollama({(s.data.ollama_models ?? []).join(" / ")})로 실행합니다. 도면 파일·좌표·견적 금액은 전송하지 않습니다.
      </p>
      <label className="flex items-center gap-2">
        <input type="checkbox" checked={!!s.data.ollama_enabled} onChange={(e) => save({ ollama_enabled: e.target.checked })} />
        Ollama 사용 (이 PC, 인터넷 없이)
      </label>
      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (url !== null) void save({ ollama_url: url.trim() });
        }}
      >
        <label htmlFor="copilot-ollama" className="sr-only">
          Ollama 주소
        </label>
        <input id="copilot-ollama" value={url ?? s.data.ollama_url ?? ""} onChange={(e) => setUrl(e.target.value)} placeholder="http://localhost:11434/v1" className={field} autoComplete="off" />
        <button type="submit" className={`${btn2} shrink-0 whitespace-nowrap`} disabled={url === null}>
          저장
        </button>
      </form>
      {note && <p className="text-xs text-muted-foreground">{note}</p>}
    </section>
  );
}
