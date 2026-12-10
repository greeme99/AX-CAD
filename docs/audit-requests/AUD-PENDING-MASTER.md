# AUD-PENDING-MASTER — Antigravity Main 이관 후 Claude Code 미결 감사 총괄 인덱스

> **거버넌스**: `COLLAB-02` (`docs/AGENT_CONTRACT.md` V2.0 · `docs/RACI.md`)
> - **Project Main / 구현 / GitHub 총괄**: `antigravity` (`ANTIGRAVITY-PM`, `New Worktree Mode`)
> - **독립 검수 / 보안 감사**: `claude-auditor` (`CLAUDE-AUDITOR`, `docs/audit-requests/` 기반 감사만 수행)
> - **Hard Guardrail**: `CLAUDE-AUDITOR`는 코드·설정·마이그레이션을 직접 수정할 수 없으며, 모든 감사 결과는 `docs/audit-reports/AUD-<동일 ID>.md`로만 기록합니다.

---

## 1. 우선순위별 감사 대상 요약 (총 30건)

| 우선순위 | 그룹 | 대상 Audit ID | 핵심 감사 내용 | 상태 |
|---|---|---|---|---|
| **Top P0** | **AI-assistant & Agent SDK** | `AUD-20261123-001` | 3단 Fallback(Rule→Gemini→Antigravity), EXAONE 삭제, Ollama 격리, Admin 코드 수정 모드, 500 방어 | **Audit Pending** |
| **P1** | **UI/UX 디자인 고도화** | `AUD-20261121-001`<br>`AUD-20261121-002` | 메뉴명 'AI-assistant' 변경, Full Design Pipeline(토큰·듀얼테마·접근성·카드 균등화) | **Audit Pending** |
| **P2** | **R3.0 핵심 기능 (조립·CAM·CAE)** | `AUD-20261120-001` ~ `016` | 거버넌스(001), 판금/DWG(002), WebGL(003), Surface(004), 조립 A1~A4(005~008), CAM C1~C4(009), 조립 UI(010), CAE E1~E3(011), CAM C5~C8(012), CAE E4~E7(013), 조립 A5~A7(014), CAM C9~C10(015), CAE E8~E10(016) | **Audit Pending** |
| **P3** | **R3.0 세부 단위 검증** | `AUD-20261120-017` ~ `027` | 세부 마이그레이션·API 엔드포인트·경계조건·예외 처리 단위 감사 | **Audit Pending** |

---

## 2. 상세 감사 항목별 레퍼런스

### [그룹 1] 최우선 검수: AI-assistant 3단 Fallback & Agent SDK (`AUD-20261123-001`)
- **요청서**: `docs/audit-requests/AUD-20261123-001.md`
- **브랜치/커밋**: `feat/antigravity-ai-agent-sdk`
- **중점 감사 기준**:
  1. **3단 Fallback 체인 동작**: `1단 Rulebase → 2단 GEMINI_API_KEY(무료 Gemini API) → 3단 Antigravity-SDK` 순차적 폴백 및 모델 자동 재시도
  2. **독립 모델 지정**: `Rulebase`, `Gemini API`, `Antigravity-SDK`, `Ollama` 선택 시 지정된 엔진만 호출되는지 검증
  3. **EXAONE 완전 제거**: 코드베이스(`core/copilot/**`, `backend/**`, `frontend/**`, `tests/**`, `kb.json`) 내 잔재 유무
  4. **Ollama 격리**: 3단 Fallback에 포함되지 않고 `engine="ollama"` 지정 시에만 로컬(`http://localhost:11434/v1`) 호출되는지 확인
  5. **최신 Rulebase 반영**: 2D 이미지 언더레이(PNG/JPG/SVG/WEBP/BMP), 자동 따라그리기, 자동 치수, 3D 뷰큐브, 바운딩 박스 파싱 및 LISP/VBA 생성 규칙
  6. **AI Agent 탭 보안**: 일반 실시간 응답(Gemini) vs Admin 전용 코드 수정 모드(Antigravity SDK), RBAC(`ADMIN` 필수), 경로 화이트리스트 및 시크릿 차단 정책(`build_admin_policies`)
  7. **HTTP 500 방어**: `Antigravity SDK` 도구 루프 차단(`tools=[]`), 20초 스레드풀 타임아웃, Free Tier 429 쿼터 초과 및 503 모델 과부하 예외 메시지 정상 200 반환 여부

### [그룹 2] UI/UX 디자인 파이프라인 (`AUD-20261121-001` ~ `002`)
- **요청서**: `docs/audit-requests/AUD-20261121-001.md`, `AUD-20261121-002.md`
- **브랜치**: `feat/antigravity-ui-design-pipeline`
- **중점 감사 기준**:
  1. 메뉴명 'AI Copilot' → 'AI-assistant' 일괄 변경 누락 여부
  2. 디자인 토큰 규격 (`design-tokens.json`, `tokens.ts`) 및 듀얼 테마 (`globals.css`)
  3. 접근성 WCAG AA (4.5:1 대비율, 다크모드 `text-red-400`, 체크박스 `color-scheme`)
  4. 헤더 브랜드 로고, SSR 무깜빡임 테마 토글, 카드 높이 균등화

### [그룹 3] R3.0 대규모 코어 기능 감사 (`AUD-20261120-001` ~ `016`)
- **통합 인덱스**: `docs/audit-requests/AUD-20261120-INDEX.md`
- **주요 감사 항목**:
  - `001`: `COLLAB-02` 거버넌스 및 `.claude/settings.json` 잠금 (`deny=32`)
  - `002`: 판금 S1~S5, acadrust DWG P0/P1 결함 수정
  - `003`: WebGL 컨텍스트 누수 방지 및 20만 점 대형 모델 스택 오버플로 가드
  - `004`: 곡면(Surface) S6~S8 백엔드 수정 및 `ezdwg` elevation 복원
  - `005~008`: 조립 A1~A4 (메이트 7종, 패턴/순환방지 깊이≤8, 간섭/접촉, 정밀 질량/BOM)
  - `009`: CAM C1~C4 (G코드 주입 차단, 안전 헤더, 툴패스)
  - `010`: 조립 UI(`AssemblyWorkbench.tsx`) 및 STEP XDE 다단 구조
  - `011`: CAE E1~E3 (선형 정적 FEA, 강체 구속 부족 422, MAX_NODES, PDF 면책)
  - `012~016`: CAM NX 고도화(C5~C10), CAE Simcenter 고도화(E4~E10), 조립 대형 BVH/기구학/분해도(A5~A7)

---

## 3. Claude Code 세션 작업 지시 프롬프트

사용자가 로컬 Claude Code 터미널에서 즉시 실행할 수 있는 지시문입니다:

### [옵션 A] 최우선 신규 작업 감사 (권장 시작점)
```text
COLLAB-02 규칙(CLAUDE.md, .claude/settings.json)에 따라
docs/audit-requests/AUD-20261123-001.md (AI-assistant 3단 Fallback & Agent SDK 통합)을 독립 검수하고,
검증 결과를 docs/audit-reports/AUD-20261123-001.md에 작성해 주세요.
(코드/설정 직접 수정 금지, 검증 게이트: ruff, mypy, pytest, tsc, vitest 확인 필수)
```

### [옵션 B] 미결 감사 일괄 순차 실행
```text
COLLAB-02 규칙에 따라 docs/audit-requests/AUD-PENDING-MASTER.md에 정의된 미결 감사 항목을
우선순위 순(AUD-20261123-001 → AUD-20261121-001~002 → AUD-20261120-001~016)으로 순차 검수하고,
각 결과를 docs/audit-reports/AUD-<동일 ID>.md로 작성해 주세요.
(코드 직접 수정 금지, P0/P1 발견 시 FAIL 및 재현 근거 기록)
```
