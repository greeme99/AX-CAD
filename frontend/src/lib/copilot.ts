// Track 9 Q1: AI Copilot client types and helpers (plan.md §15.2).

export type Page = "home" | "project" | "document" | "cad2d" | "model3d" | "quote" | "admin" | "other";
export type CopilotContext = { page: Page; document_id?: number; revision_id?: string; quote_id?: number };
export type Severity = "ERROR" | "WARN" | "INFO";
export type Target = { kind: "feature" | "line" | "entity"; id: number | string };
export type Finding = { severity: Severity; code: string; message: string; fix: string; target: Target | null };
export type Findings = { document_type: string | null; findings: Finding[]; counts: Record<Severity, number> };
export type Topic = { id: string; q: string; a: string };
export type Action =
  | { kind: "cad2d"; inputs: string[]; summary: string }
  | { kind: "feature"; feature_type: string; params: Record<string, unknown>; summary: string }
  | { kind: "dialog"; dialog: string; values: Record<string, unknown>; summary: string };
export type CopilotEngine = "auto" | "rule" | "gemini" | "antigravity" | "ollama";
export type AnswerSource = "RULE" | "KB" | "GEMINI" | "ANTIGRAVITY" | "OLLAMA" | "NONE";
export type Answer = {
  answer: string;
  source: AnswerSource;
  model?: string | null;
  fallback_chain?: string[];
  actions: Action[];
  findings: Finding[];
  related: Topic[];
};
export type Settings = {
  ollama_enabled: boolean;
  ollama_url: string;
  ollama_models: string[];
};

/** What a page can do with a proposal; a page that cannot run a kind leaves it out. */
export type Handlers = {
  cad2d?: (inputs: string[]) => string | null; // null = done, else the error to show
  feature?: (featureType: string, params: Record<string, unknown>) => Promise<string | null>;
  dialog?: (dialog: string, values: Record<string, unknown>) => void;
  target?: (t: Target) => void;
  /** Track 11: run an AX-LISP program (and then one of its c: commands); null error = applied */
  lisp?: (src: string, command?: string) => Promise<LispRun>;
  /** 2D automation A2: a VBA macro (one Sub) on the drawing; same result shape as AX-LISP */
  vba?: (src: string, macro?: string) => Promise<LispRun>;
};
export type LispRun = { error: string | null; log: string[]; commands: string[]; applied: number };

export const OPEN_KEY = "axcad.copilot.open";
export const ENGINE_KEY = "axcad.copilot.engine";
export const ENGINE_OPTIONS: { value: CopilotEngine; label: string; short: string }[] = [
  { value: "auto", label: "자동 · 3단 Fallback (Rule → Gemini → Antigravity)", short: "3단 Fallback" },
  { value: "rule", label: "지정 · Rulebase (로컬 규칙 전용)", short: "Rulebase" },
  { value: "gemini", label: "지정 · GEMINI_API_KEY (무료)", short: "Gemini API" },
  { value: "antigravity", label: "지정 · Antigravity-SDK", short: "Antigravity-SDK" },
  { value: "ollama", label: "지정 · Ollama (로컬 PC)", short: "Ollama" },
];
export const SOURCE_LABEL: Record<AnswerSource, string> = {
  RULE: "규칙(Rulebase)",
  KB: "도움말(KB)",
  GEMINI: "Gemini API",
  ANTIGRAVITY: "Antigravity-SDK",
  OLLAMA: "Ollama",
  NONE: "답 없음",
};
export const SEVERITY_LABEL: Record<Severity, string> = { ERROR: "오류", WARN: "경고", INFO: "참고" };

export function loadEngine(store: Pick<Storage, "getItem"> | undefined): CopilotEngine {
  try {
    const v = store?.getItem(ENGINE_KEY);
    if (v === "auto" || v === "rule" || v === "gemini" || v === "antigravity" || v === "ollama") return v;
    return "auto";
  } catch {
    return "auto";
  }
}

export function saveEngine(store: Pick<Storage, "setItem"> | undefined, engine: CopilotEngine) {
  try {
    store?.setItem(ENGINE_KEY, engine);
  } catch {
    // convenience only
  }
}

/** Saved open state; storage can be blocked (private window, previews): default closed. */
export function loadOpen(store: Pick<Storage, "getItem"> | undefined): boolean {
  try {
    return store?.getItem(OPEN_KEY) === "1";
  } catch {
    return false;
  }
}

export function saveOpen(store: Pick<Storage, "setItem"> | undefined, open: boolean) {
  try {
    store?.setItem(OPEN_KEY, open ? "1" : "0");
  } catch {
    // remembering is a convenience only
  }
}

/** Ctrl+. (or Cmd+. on macOS) toggles the panel, wherever the focus is. */
export const isToggleKey = (e: Pick<KeyboardEvent, "key" | "ctrlKey" | "metaKey" | "altKey" | "shiftKey">) =>
  e.key === "." && (e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey;

/** Query string for the findings of a context, or null when there is nothing to check. */
export function findingsPath(c: CopilotContext): string | null {
  if (c.quote_id) return `/copilot/findings?quote_id=${c.quote_id}`;
  if (c.revision_id) return `/copilot/findings?revision_id=${encodeURIComponent(c.revision_id)}`;
  if (c.document_id) return `/copilot/findings?document_id=${c.document_id}`;
  return null;
}

/** Whether a page registered a handler that can run this proposal. */
export function runnable(a: Action, h: Handlers): boolean {
  return a.kind === "cad2d" ? !!h.cad2d : a.kind === "feature" ? !!h.feature : !!h.dialog;
}

export const whereToRun: Record<Action["kind"], string> = {
  cad2d: "2D 도면 편집 화면에서 실행할 수 있습니다",
  feature: "3D 모델 화면에서 실행할 수 있습니다",
  dialog: "3D 모델 화면에서 열 수 있습니다",
};

/** The page context from the URL, so business pages need no wiring (a 2D viewer passes ?doc=). */
export function contextFromPath(path: string): CopilotContext {
  const seg = path.split("?")[0].split("/").filter(Boolean);
  const id = (s?: string) => (s && /^\d{1,18}$/.test(s) ? Number(s) : undefined);
  switch (seg[0]) {
    case undefined:
      return { page: "home" };
    case "projects":
      return { page: "project" };
    case "documents":
      return { page: "document", document_id: id(seg[1]) };
    case "model":
      return { page: "model3d", document_id: id(seg[1]) };
    case "viewer":
      return { page: "cad2d", revision_id: seg[1] && /^[0-9a-f]{32}$/.test(seg[1]) ? seg[1] : undefined };
    case "quotes":
      return { page: "quote", quote_id: id(seg[1]) };
    case "admin":
      return { page: "admin" };
    default:
      return { page: "other" };
  }
}
