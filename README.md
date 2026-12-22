# AX-CAD

중견 제조기업을 위한 **사내 CAD(2D/3D · 판금 · 곡면 · 조립 · CAM · CAE) 및 한국 표준 자동 견적·BOM 시스템**. 개별 PC에 Windows 설치본으로 배포해 사용하며, 기능 개선은 Ed25519 서명 패치로 적용한다.

| 항목 | 내용 |
|---|---|
| 주요 사용자 | 설계·기술 엔지니어, 생산·품질 관리자, 영업·원가 견적 담당자 |
| 현재 기준 | **`origin/main` (`7cc52fd`, PR #137 머지 완료)** — R3.0/R3.1 + CAM C11~C14 · 곡면 S9 · STL 역설계 · PMI/GD&T · 유사 견적 검색 반영 |
| 운영 방식 | 서버 없이 **PC마다 Windows 설치**, 로그인·결재 없음(`127.0.0.1` 전용), 데이터는 해당 PC에만 저장 |

## 진행 현황 (2026-11-29)

| 구분 | 상태 |
|---|---|
| S1~S12 · Track 2~7 (DXF·3D·STEP/IGES·기준정보·견적·BOM·배포·보안·공사 견적·PC 운영 전환) | 완료 |
| Track 8 P1~P5 (2D 완성·3D 모델링·도면화·견적 연계·서명 패치/업데이트) | 기능 완료 (**TC-158** 사용자 PC 재검증 대기) |
| Track 9~11 (`AI-assistant`·조립·판금·DWG·AX-LISP·Text to Draw) | 완료 |
| 2D 자동화(A1~A5) · PDF/DWFx/이미지 언더레이(U1~U5 + PNG/JPG/SVG/WEBP/BMP 자동 트레이스) · 내장 DWG(`ezdwg`) | 완료 (PR #60~#88, #125) |
| 판금 S1~S5 · 곡면 S6~S9 · 조립 A1~A7 · CAM C1~C14 · CAE E1~E10 · 공사 시뮬레이션 | 완료 (PR #75~#105, #130, #132, #137, 마이그레이션 `0001~0048`) |
| UI/UX 1~4차 고도화 (디자인 토큰·듀얼 테마·시각 회귀·키보드 접근성·크로스 패널 동기화·WebGL 오류 복구) | 완료 (PR #119~#124, 콘솔/페이지 오류 0건) |
| 결함 & 안정화 | BUG-01~64 Fixed + 런처/프록시 500·Hydration Mismatch 해소(PR #120) + `ezdxf` CRLF 파싱 수정(PR #126) |
| 개발 거버넌스 & 토큰 최적화 | `COLLAB-02 rev` (`ANTIGRAVITY-PM` + `CLAUDE-PARTNER`/`AUDITOR`) 및 Cost Engineering v2.1 적용 (PR #127~#128) |
| 테스트 | pytest 920+ · vitest 459(53개 파일) · Playwright E2E 4종 · 시각 회귀 11종 · CI 5/5 GREEN (`backend`·`frontend`·`deploy`·`windows`·`sdk-dotnet`) |

남은 일과 알려진 문제는 [`docs/HANDOFF.md`](docs/HANDOFF.md), [`docs/TASKS.md`](docs/TASKS.md), [`docs/7`](docs/7.AX-CAD_테스트계획_및_결과보고서.md)에 있다.

## 주요 기능

- **캐드 메뉴**: 홈·"캐드 메뉴"에서 프로젝트 없이 바로 새 도면을 그리거나 DXF·DWG를 열어 본다(공용 "빠른 도면" 프로젝트에 보관)
- **2D 제도**: DXF/DWG(`ezdwg` 내장 및 변환기 선택) 읽기, 선·원·호·폴리라인·해치·치수·블록·동적 블록·2D 기하 구속(`Constraint2D`)·지시선, 인터랙티브 블록 팔레트(`Ctrl+3`, 실시간 미리보기·연속 배치·단축키), 레이어·선종류, 스냅(끝점·중점·중심·교점·사분점·수직·근접), 편집 도구, 측정, PDF 출력
- **3D 모델링**: 구속 스케치, 돌출·회전·포켓·스윕·로프트·구배·두께, 불리언, 필렛·챔퍼·구멍(KS/ISO 마법사), 모서리·면 직접 선택, 억제·순서·롤백, 3D 측정, STEP(AP242)/IGES/STL/BREP 교환
- **곡면(Surface, S6~S9) · 역설계**: 곡면 로프트·스윕·경계·채움·오프셋·연장·자르기·분할·꿰매기·두께·면 삭제, NURBS 제어점 편집(`SURF_POLES`), 곡률·G0/G1/G2/G3 연속성·구배/언더컷·제브라 분석, STL 역설계 1차(평면·원기둥·구 RANSAC 인식 및 편차 분석)
- **판금(Sheet Metal, S1~S5)**: 베이스·모서리·다단·헴·조그·옆면 플랜지, K-factor 해석 전개, 전개·컷·재절곡(`FoldMap`), 성형 6종(엠보스·딤플·리브·브릿지·루버·랜스), 원판 네스팅(`NEST`), 레이저/절곡 견적
- **조립(Assembly, A1~A7)**: 12종 메이트·DOF·과구속 판정, 패턴·미러·계층·교체, 간섭·여유·기구학 모션, 분해도(2D DXF·풍선·다단 BOM), 대형 어셈블리 BVH/LOD, STEP AP242 XDE 다단 라운드트립
- **CAM (C1~C14)**: 2.5D 윤곽/포켓/드릴, 3축 자유곡면·HSM 고속가공·2축 선반·3+2 인덱싱·동시 5축 RTCP, 덱셀 스톡 시뮬레이션, Fanuc/Siemens/Heidenhain/레이저 후처리, G코드 역파싱/한계 검증, `CAM_TOOLPATH` 견적 연계
- **CAE (E1~E10)**: Tet4/Tet10 메셔, 선형 정적 FEA·모달·좌굴·정상/과도 열전달·열응력, 다물체 접촉·비선형 J2 탄소성, PDF 해석 보고서
- **제작도면**: 3D에서 투상도(제3각/제1각)·단면도·상세도·치수·구멍 지시·주석·표제란을 DXF로 생성, 다시 생성, 시트 그대로 PDF
- **견적 & BOM**: 도면 형상·3D 가공·PMI/GD&T 품질 원가 계측 기반 재료비·가공비·경비 산출, 유사 견적 검색, 원천 객체 → 공정/규칙 → 단가 → 견적 라인 추적성(`calculated_*`/`override_*` 분리), 견적서 PDF/Excel, BOM 집계·ERP 업로드 파일(Excel)
- **공사 견적 & 시뮬레이션**: 철거/신설/유지 수량산출, 공종 단가·표준품셈 일위대가(고시·페이지·SHA-256 출처), 지역·시점 보정, 시나리오 비교, 공사원가계산서·내역서, Revit/IFC 수량 JSON 가져오기
- **AI-assistant (`Ctrl+.`) · AX-LISP · Text to Draw**: 모든 화면 우측 패널에서 설계 점검(DFM)·견적 조언·자연어 도면 생성 실행, AutoLISP 안전한 부분집합 해석기 및 PC 라이브러리 지원(규칙 기반 기본, LLM은 K-EXAONE 2.5 → 로컬 Ollama 선택)
- **자동화**: 2D 파라미터 블록(내장 6종 + 회사 템플릿), 명령 스크립트(`.axs`)·저널, 화면 내 AX-LISP·VBA 매크로, Python SDK(`sdk/axcad.py`) · `.NET C# SDK`(`sdk/dotnet`)
- **언더레이**: PDF·DWFx 참조 도면 부착(`PDFATTACH`, 정렬·클립·스냅)·벡터 가져오기(`PDFIMPORT`) 및 이미지 오버레이(PNG/JPG/SVG/WEBP/BMP, 자동 트레이스·자동 치수 기입)
- **패치 업데이트**: Ed25519 서명 패치, 앱 화면 "업데이트"(검사 → 백업 → 교체 → 재시작, 실패 시 자동 원복)

## 구조

```text
클라이언트(웹 UI) ↔ CAD 엔진(기하·DXF·견적·CAM·CAE) ↔ PostgreSQL
core/        geometry(OCCT) · dxf(ezdxf) · quote_engine · bom · cam · cae · underlay · construction_sim · copilot · photo3d
backend/     FastAPI api(routes_*) · db(Alembic 마이그레이션 0001~0048) · config
frontend/    Next.js 15 · React 19 · TypeScript · Tailwind CSS v4 · Three.js · Canvas 2D
sdk/         Python SDK(표준 라이브러리) · .NET C# SDK(`sdk/dotnet`) · 예제
installer/   Windows 설치본 · 서명 패치(patcher.py) · 릴리스 노트(`1.0.0`~`3.0.0`)
deploy/      docker compose(개발·CI용 배포 패키지)
tests/       pytest(도면 샘플 기반 기하·견적·CAM·CAE 검증)
docs/        7단계 개발 문서 · 거버넌스(`AGENT_CONTRACT`, `RACI`) · 설치·UAT·인계 가이드
```

스택: Python 3.11+, `ezdxf`, OpenCASCADE(`cadquery-ocp-novtk`), `ezdwg`, `numpy`, `scipy`, FastAPI, SQLAlchemy 2.0, PostgreSQL 16+, Next.js 15 (`pnpm`). 렌더링과 기하 연산은 분리하고, 모든 금액은 `Decimal`로 계산한다.

## 개발 환경

```bash
uv sync && pnpm --dir frontend install
uv run alembic upgrade head                        # DATABASE_URL 필요(.env, 커밋 금지)
uv run uvicorn backend.api.main:app --port 8000
pnpm --dir frontend dev                            # http://localhost:3000

# 품질 게이트 (CI와 동일)
uv run ruff check . && uv run ruff format --check .
uv run mypy --platform linux core backend
uv run pytest -q tests/                            # DB 테스트는 TEST_DATABASE_URL 필요
pnpm --dir frontend typecheck && pnpm --dir frontend lint && pnpm --dir frontend test && pnpm --dir frontend build
```

환경변수·테스트 DB·작업 규칙·알려진 함정은 [`docs/HANDOFF.md`](docs/HANDOFF.md)를 따른다. dev 서버가 떠 있으면 `pnpm build`를 하지 않는다.

## 설치와 릴리스

- **사용자**: 릴리스의 `AX-CAD-<버전>-win-x64.zip`을 풀고 `install.cmd` 실행(관리자 권한 불필요). 백업·복구·업데이트는 시작 메뉴 또는 앱 화면에서 한다. 자세한 절차는 [`docs/PC_설치_가이드.md`](docs/PC_설치_가이드.md).
- **개발자**: GitHub Actions **Windows release**(수동 실행, `main` 브랜치, `release` 환경 승인)가 설치본과 서명 패치를 만든다. 변경 내역은 `installer/release-notes/<버전>.txt`.
- 작은 패치는 설치본과 Python 런타임이 같아야 한다(빌드 작업 폴더를 `dist\stage`로 고정한 이유, BUG-53).
- 서명 개인키는 저장소에 두지 않는다(GitHub `release` 환경 시크릿 `AXCAD_PATCH_KEY`). 공개키는 `installer/patch_pub.hex`.

## 문서

| 문서 | 내용 |
|---|---|
| [`plan.md`](plan.md) | 일정·방법론·게이트·스프린트, Track별 결과 |
| [`docs/README.md`](docs/README.md) | 7단계 문서 지도와 관리 규칙 |
| [`docs/HANDOFF.md`](docs/HANDOFF.md) · [`docs/TASKS.md`](docs/TASKS.md) | 세션 인계: 현재 상태, 환경 기동, 작업 대기열 |
| [`docs/AGENT_CONTRACT.md`](docs/AGENT_CONTRACT.md) · [`docs/RACI.md`](docs/RACI.md) | 멀티 에이전트 협업 규칙(`COLLAB-02 rev`) |
| [`docs/PC_설치_가이드.md`](docs/PC_설치_가이드.md) | 설치·백업·복구·패치·릴리스·리허설 체크리스트 |
| [`docs/UAT_가이드.md`](docs/UAT_가이드.md) · [`docs/사내_검증_가이드.md`](docs/사내_검증_가이드.md) | UAT·사내 검증 절차 |
| [`CLAUDE.md`](CLAUDE.md) · [`GEMINI.md`](GEMINI.md) · [`HARNESS.md`](HARNESS.md) · [`DESIGN.md`](DESIGN.md) | 에이전트 규칙·하네스·디자인 토큰 |
| 앱 상단 **사용설명서**(`/manual`) · **플레이북**(`/playbooks`) | 화면별 사용법·용어·지식, 현장 사례별 화면 경로·샘플 도면 (`frontend/src/lib/guides/`) |
| [`docs/E2E_시나리오북.md`](docs/E2E_시나리오북.md) | 기능 흐름별 E2E 시나리오와 자동·수동 검증 현황 |
| [`manual.html`](manual.html) | 이전 제품(SkCAD) 매뉴얼. AX-CAD 내용이 아니므로 앱의 사용설명서를 본다 |

## 보안과 기밀

- 모든 서비스는 `127.0.0.1`에만 열리고, 설치별 무작위 토큰이 없는 API 요청과 localhost가 아닌 Host·Origin은 거부한다.
- 업로드(DXF·STEP·DWG)는 형식·크기·시간 제한을 두고 격리 워커에서 처리한다. 패치는 서명·파일 해시·경로를 검증한다.
- 실도면, 기준정보 작성본(G1), 실제 공급자 정보, 비밀번호·토큰·서명 개인키는 저장소에 두지 않는다.

## 라이선스와 고지

저장소에 `LICENSE` 파일은 없다. 외부 오픈소스 의존성 고지는 [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md). FreeCAD(LGPL) 관련 기능은 알고리즘만 참고해 새로 구현했고 코드를 복사하지 않았다.
