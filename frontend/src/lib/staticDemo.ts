import { ApiError, type Doc, type Project, type User } from "./api";

const DEMO_USER: User = {
  user_id: 1,
  login_id: "demo",
  user_name: "AX-CAD 미리보기",
  roles: ["ADMIN", "DESIGNER", "ESTIMATOR", "REVIEWER"],
  local: true,
};

const DEMO_PROJECTS: Project[] = [
  {
    project_id: 1,
    project_code: "PRJ-2026-001",
    project_name: "샘플 브래킷 어셈블리 (정적 미리보기)",
    customer_name: "AX-CAD Demo",
    status: "ACTIVE",
    needs_quote: true,
    created_by: 1,
    created_at: "2026-12-01T09:00:00Z",
    document_count: 2,
  },
  {
    project_id: 2,
    project_code: "PRJ-2026-002",
    project_name: "판금 하우징 케이스 (정적 미리보기)",
    customer_name: "AX-CAD Demo",
    status: "ACTIVE",
    needs_quote: false,
    created_by: 1,
    created_at: "2026-12-02T09:00:00Z",
    document_count: 1,
  },
];

const DEMO_DOCS: Doc[] = [
  {
    document_id: 1,
    project_id: 1,
    doc_no: "DWG-001",
    doc_type: "DRAWING",
    title: "메인 브래킷 2D 도면",
    status: "DRAFT",
    needs_quote: true,
    current_revision_id: "demo",
    current_revision_no: 1,
    created_by: 1,
    created_at: "2026-12-01T09:30:00Z",
  },
  {
    document_id: 2,
    project_id: 1,
    doc_no: "MDL-001",
    doc_type: "PART",
    title: "메인 브래킷 3D 모델",
    status: "DRAFT",
    needs_quote: true,
    current_revision_id: null,
    current_revision_no: null,
    created_by: 1,
    created_at: "2026-12-01T10:00:00Z",
  },
];

const DEMO_TOPICS = [
  {
    id: "copilot",
    q: "AI-assistant는 무엇을 하나요?",
    a: "Drawing(문장으로 그리기·LISP·VBA), Support(설계 점검·질문·도움말), AI Agent 탭으로 구성되며 3단 Fallback(Rulebase → Gemini API → Antigravity-SDK)과 지정 모델(Ollama 포함)을 지원합니다.",
  },
  {
    id: "underlay",
    q: "PDF, 이미지, DWF 도면을 깔고 그 위에 그릴 수 있나요?",
    a: "2D 도면 화면에서 PDF·이미지(PNG/JPG/SVG/WEBP/BMP)·DWFx 파일을 언더레이로 부착하고 자동 따라그리기(Auto-trace) 및 자동 치수 기입을 실행할 수 있습니다.",
  },
  {
    id: "static-preview",
    q: "GitHub Pages 미리보기 안내",
    a: "현재 화면은 백엔드 서버 없이 GitHub Pages에서 동작하는 정적 프론트엔드 미리보기입니다. 전체 CAD 연산·저장·AI API 호출은 로컬 또는 사내 서버 환경에서 이용하세요.",
  },
];

export async function staticDemoApi<T>(
  path: string,
  init: { method?: string; json?: unknown } = {},
): Promise<T> {
  const method = (init.method ?? "GET").toUpperCase();
  const clean = path.split("?")[0];

  if (clean === "/auth/me") return DEMO_USER as T;
  if (clean === "/auth/login" && method === "POST") {
    return { access_token: "demo-access", refresh_token: "demo-refresh" } as T;
  }
  if (clean === "/projects" && method === "GET") {
    return { items: DEMO_PROJECTS, total: DEMO_PROJECTS.length } as T;
  }
  if (clean === "/quick-cad" && method === "POST") {
    return DEMO_PROJECTS[0] as T;
  }
  const projMatch = /^\/projects\/([^/]+)$/.exec(clean);
  if (projMatch && method === "GET") {
    const pid = Number(projMatch[1]);
    return (DEMO_PROJECTS.find((p) => p.project_id === pid) ?? DEMO_PROJECTS[0]) as T;
  }
  if (/^\/projects\/[^/]+\/documents$/.test(clean) && method === "GET") {
    return { items: DEMO_DOCS, total: DEMO_DOCS.length } as T;
  }
  if (/^\/projects\/[^/]+\/members$/.test(clean) && method === "GET") {
    return { items: [DEMO_USER], total: 1 } as T;
  }
  const docMatch = /^\/documents\/([^/]+)$/.exec(clean);
  if (docMatch && method === "GET") {
    const did = Number(docMatch[1]);
    return (DEMO_DOCS.find((d) => d.document_id === did) ?? DEMO_DOCS[0]) as T;
  }
  if (clean === "/copilot/help") {
    return { topics: DEMO_TOPICS } as T;
  }
  if (clean === "/copilot/settings") {
    return {
      ollama_enabled: false,
      ollama_url: "http://localhost:11434/v1",
      ollama_models: ["qwen3:4b-q4_K_M", "qwen2.5-coder:7b-instruct-q4_K_M"],
    } as T;
  }
  if (clean === "/copilot/findings") {
    return { document_type: null, findings: [], counts: { ERROR: 0, WARN: 0, INFO: 0 } } as T;
  }
  if (clean === "/copilot/ask" && method === "POST") {
    return {
      answer:
        "GitHub Pages 정적 프론트엔드 미리보기 모드입니다. 실제 3단 Fallback(Rulebase → Gemini API → Antigravity-SDK) 및 Ollama 추론은 백엔드 API 서버가 연결된 환경에서 동작합니다.",
      source: "KB",
      actions: [],
      findings: [],
      related: DEMO_TOPICS,
      fallback_chain: ["RULE"],
    } as T;
  }
  if (clean === "/copilot/draw" && method === "POST") {
    return {
      code: '(command "RECTANG" (list 0 0) (list 100 50))',
      summary: "정적 미리보기 샘플: 100×50 사각형 LISP",
      source: "RULE",
      fallback_chain: ["RULE"],
    } as T;
  }
  if (clean === "/copilot/code" && method === "POST") {
    return {
      code: "' GitHub Pages 정적 미리보기 샘플\nSub Main()\n  Debug.Print \"AX-CAD Preview\"\nEnd Sub",
      summary: "정적 미리보기 샘플 코드",
      source: "RULE",
      fallback_chain: ["RULE"],
    } as T;
  }
  if (clean === "/agent/status") {
    return {
      genai_sdk_installed: true,
      antigravity_sdk_installed: true,
      api_key_configured: false,
      is_admin: true,
      api_key_help_url: "https://aistudio.google.com/app/api-keys",
      allowed_write_dirs: ["frontend/src", "backend/api", "core"],
    } as T;
  }
  if (clean === "/agent/chat" && method === "POST") {
    return {
      text: "GitHub Pages 정적 미리보기 모드입니다. 실시간 AI Agent 대화 및 Admin 코드 수정 기능은 백엔드 서버 실행 환경에서 동작합니다.",
      mode: "user_chat",
    } as T;
  }
  if (clean === "/system/dwg-converter") {
    return { available: false, mode: "builtin", message: "GitHub Pages 정적 미리보기 모드" } as T;
  }
  if (clean === "/system/release") {
    return { version: "3.0.0-pages", patches: [] } as T;
  }
  if (clean === "/master-versions/current") {
    return { adjust_factors: [] } as T;
  }
  if (method === "GET") {
    return { items: [], total: 0 } as T;
  }
  throw new ApiError(
    "STATIC_PREVIEW",
    "GitHub Pages 정적 미리보기 모드에서는 서버 저장 기능을 지원하지 않습니다.",
    400,
  );
}
