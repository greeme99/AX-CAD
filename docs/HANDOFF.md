# AX-CAD 세션 인계 (Hand-off)

> **2026-11-30 기준(V5.8 — PR #130 `main-23t1bb` 열림, 2D 파라메트릭 구속 Phase 1 + 동적 블록 Phase 2 완료, CI 재검증 중)**.
> - `origin/main` = `831d600` (**PR #83~#122 전건 5/5 GREEN 머지 완료**, 마이그레이션 `0001~0045`).
> - 열린 PR: **#130**(`main-23t1bb`, 헤드 `3d06f83`): 2D 기하/치수 구속(Newton 솔버, DXF XRecord 영속, 27 tests) + 동적 블록 엔진(ParamType 8종, ActionType 8종, GripType 7종, ACAD_EVALUATION_GRAPH DXF 호환 이중 저장, 28 tests) — CI ruff format 수정 푸시, 재실행 대기.
> - 주요 완료 내역(2026-11-30): Phase 1 `core/geometry/constraint2d.py`·`parameters.py`·`core/dxf/constraints.py`·API 5종, Phase 2 `core/dxf/dynamic_blocks.py`(~450줄)·`eval_graph.py`(~270줄)·API 4종·`BlockEditorDialog.tsx`. 총 55 tests 녹색.
> - 이전 완료 내역(~2026-11-22): `COLLAB-02` 거버넌스 이관(#85), 결함 일괄 수정(#86~#89), **조립 A1~A7**(#90·#93·#96·#103), **CAM C1~C10**(#95·#101·#104), **CAE E1~E10**(#97·#102·#105), UI/UX 1~3차(#120~#122).
> - GitHub CLI: `greeme99` 인증 활성(`repo`, `workflow`, `read:org`).
> - 잔여 대기열: `docs/TASKS.md` (`TASK-016` 감사 보고서 수집 + §4 사용자 PC/외부 입력 항목). 새 세션은 `docs/AGENT_CONTRACT.md` → `docs/RACI.md` → `docs/TASKS.md` → 이 문서 순서로 읽고 시작한다.
> - `security-reviewer` 검토 필요: 신규 API 엔드포인트 4개(`routes_dynamic_blocks.py`) 및 DXF 파서 변경(`eval_graph.py` XRecord 읽기/쓰기).

## 하이브리드 Rust · 기동 최적화 인계 (2026-12-25, `ANTIGRAVITY-PM`, PR #267~#290 머지 완료)

- **전략**: 전면 Rust 재작성 대신 **A안(하이브리드 병목 치환)** 채택 (`origin/main` = `9466ba8`). 공유 패키지 파일(`pyproject.toml`, `uv.lock`, `frontend/package.json`) 수정 **0건**.
- **외부 의존성 0개 (`std` only) · 안정 C ABI (`cdylib`)**:
  - `crates/axcad-dxf-fast` (`519 KB`): `LINE`/`CIRCLE`/`ARC`/`POINT`/`LWPOLYLINE`/`ELLIPSE`/`TEXT`/`SOLID`/`TRACE` fast-path (**27.4x ~ 31.5x** JSON speedup, #267) + `BLOCKS`/중첩 `INSERT` 2D 변환 확장(500 `INSERT`s `847.9 ms` → `50.6 ms`, **16.8x**, `MAX_BLOCKS=500`/`MAX_BLOCK_DEPTH=16`/`MAX_EXPANDED=50_000`, #280). `XRECORD`/빈 handle(code 5)/`PB-*` 파라메트릭 블록/비등방·음수 스케일/`MINSERT`/`ATTRIB`/바이너리 DXF/미지원 엔티티는 자동 `ezdxf` fallback (#269, #280; `docs/samples/*.dxf` 11건 = handle 부재 9건 + `PB-*` 2건으로 전건 의도적 fallback 확인).
  - `crates/axcad-cam-fast` (`410 KB+`): `axcad_stock_sim_run` (**47.7x ~ 90.4x**, #268) + `axcad_drop_cutter_batch` (**5.5x ~ 10.8x**, #273) + `axcad_rasterize_height_map` (**4.3x**, #274) + `axcad_gcode_verify` (`1,375.8 ms` → `678.6 ms` → **`48.3 ms`**, **14.0x vs PR #284 / 28.5x vs orig**, 에러·경고·비ASCII·`blank_bbox != None` Python fallback, #284/#286) + `axcad_post_fanuc_mill` (**2.26x**, `byte_exact=True`, #285/#287) + `axcad_post_segments` (Siemens 840D **3.17x**, Heidenhain TNC **2.00x**, Generic Laser **2.29x**, Fanuc Lathe **3.41x** — **포스트프로세서 5/5 100% Rust 가속**, #288/#290). 전 항목 `atol=1e-9` 또는 `byte_exact=True` 정합성 통과.
- **순수 Python 알고리즘 최적화 (#282, #290)**:
  - `core/cam/mill25d.py::pocket`: 아일랜드 keepout bbox 선필터 + Z레벨 무관 `ring_blocked` 마스크 사전 계산 (`871.08 ms` → `401.93 ms`, **2.17x**, #282).
  - `core/cam/mill25d.py::_nearest_neighbor_order`: `math.hypot` + `lambda` → 제곱거리 루프 (1,000 holes `202.73 ms` → `99.56 ms`, **2.04x**, #290).
- **E2E 검증 보강 (#289)**:
  - `frontend/e2e/rust_pipeline.e2e.ts`: 실 Docker Compose + nginx 스택에서 지연 라우터 wake-up(`routes_cam`/`routes_construction_sim`/`routes_constraint2d`) + 4종 CAM 포스트 + `verify-gcode` 정상/오류 fallback 검증 (CI Playwright **9/9 pass**).
- **배포/CI 통합 (#269, #275)**:
  - `deploy/api.Dockerfile`: multi-stage `rust:slim-bookworm` `--offline` 빌더 → 런타임 이미지에는 `.so` 2개만 복사.
  - `.github/workflows/ci.yml`: `cargo test/build --offline` 추가, `deploy` job `AXCAD_TLS_PORT=8443` 적용(호스트 443 충돌 해소).
  - `.github/workflows/release-windows.yml`: `.dll` 2개를 `core/dxf/`, `core/cam/`으로 복사해 `server` 소형 패치(`patch.zip`)에 자동 포함.
  - `.gitignore`: `crates/*/target/` 제외 (#275).
- **기동/전송 최적화 (#270~#272, #276~#278)**:
  - `backend/api/lazy_routers.py`: `routes_assembly`/`routes_cam`/`routes_cae`/`routes_model`/`routes_photo3d`/`routes_underlay`/`routes_constraint2d`/`routes_construction_sim` 지연 로드 (#270, #271, #278).
  - `core/dxf/reader.py`: `timeout_s >= 1.0`에서 Rust fast-path `spawn` bypass (#271).
  - `backend/api/main.py`: 일반 DXF 업로드 `_store(raw_json=...)` Zero-Copy JSON 직결 쓰기 (`json.dumps` 제거, #272) + `parse_dxf_bytes_json`·`extract_meta_from_json`으로 전체 `json.loads` 생략 (3.18 MB DXF **2.51x**, `0.870 s` → `0.347 s`, #276).
  - `ezdxf` 지연 임포트 (`core/dxf/{reader,objects,template,underlay}.py`, `core/bom/dxf.py`, `core/quote_engine/{qto,metrics2d}.py`, `backend/api/main.py`): `import backend.api.main` **`5.181 s` → `1.987 s` (-61.6%)** (#277).
  - 최종 기동 시 무거운 라이브러리 9종 **전부 미로드**: `OCP=False`, `scipy=False`, `ezdxf=False`, `numpy=False`, `openpyxl=False`, `reportlab=False`, `pdfplumber=False`, `PIL=False`, `pypdfium2=False` (#278, `tests/test_lazy_routers.py` 검증).
- **킬스위치(즉시 롤백)**: `AXCAD_DXF_ENGINE=auto|python|rust`, `AXCAD_CAM_ENGINE=auto|python|rust`, `AXCAD_LAZY_ROUTERS=1|0`.
- **결론**: 남은 3D B-Rep(`OCP` C++), CAE(`numpy`/`scipy` C/Fortran), DWG(`ezdwg` Rust), PDF(`pypdfium2` C++), 이미지(`Pillow` C), AI/LLM(외부 API)은 이미 네이티브/외부 I-O 병목이므로 전면 Rust 재작성은 비권장.

## S9 곡면·역설계 인계 (2026-12-05, `CLAUDE-PARTNER`, 브랜치 `claude/vibrant-maxwell-0sa0th`, draft PR #132)

- **결정**: 곡면 NX 수준 보완 = ①제어점 편집+G3 ②STL 역설계 ③B-spline 시트 몸체 ④점군 XYZ/PLY(진행). 입력 형식 우선순위 STL → 점군 → OBJ. 마이그레이션 0047(`SURF_POLES`)·0048(`SURF_FIT_MESH`, main의 0046 CAM HSM과 겹치지 않게 재번호)은 사용자 승인 후 포함(공유 민감 경로, `main` 머지는 HUMAN).
- **변경**: `core/geometry/surface_poles.py`(극점 편집), `surface_analysis.py`(G3), `reverse.py`(STL 읽기·평면/구/원기둥 RANSAC·편차), `reverse_fit.py`(PCA 평면 매개변수화 + 정규화 최소제곱 3차 B-spline 시트), `routes_model.py`(피처 `SURF_POLES`·`SURF_FIT_MESH`, `POST /api/features/{id}/surface-poles`, `/api/reverse/stl-analysis`, `/api/documents/{id}/mesh-fits`), 프론트 SurfaceDialog·가져오기(.stl), 테스트 `test_surface_poles/reverse/reverse_fit` + `test_api_surface`.
- **검증(2026-12-05)**: ruff·mypy 통과, backend pytest 1082 통과/9 skip(신규 Postgres DB), frontend typecheck·vitest 459 통과(lint 기존 warning 1). 미검증: 원격 CI, 브라우저 UI 시각 확인, 실제 스캔 데이터.
- **함정**: ① 테스트 DB 이름은 `_test`로 끝나야 하고, 같은 DB로 pytest를 두 번 돌리면 `TRUNCATE features`(cam_setups FK)가 실패 → 실행마다 새 DB. ② PreToolUse 훅이 `DROP DATABASE`·복합(heredoc+git) 명령을 막음 → Edit 도구·단순 명령으로 분리. ③ OCP 새 API: `OCP.collections.Array2_gp_Pnt` 등, `Bnd_Box.CornerMin/Max`, 캐스트 `TopoDS.Face`.
- **한계(ponytail)**: 극점 편집은 잘리지 않은 면만·경계 극점은 이웃 면과 떨어지면 거부, G3는 `all_pass` 제외; 피팅은 높이장(열린 메시)만·경계 사각형 전체 덮음·PATCH 409(재업로드)·차수 3 고정.
- **다음**: 점군 XYZ/PLY → (기본형 면 몸체화, OBJ, 편차 색상 맵 UI). 비교 아티팩트(곡면 행)는 구버전이라 갱신 필요.

## 0. 요약

| 항목 | 상태 |
|---|---|
| 기준 커밋 | `main` = `10d6cf1` (PR #76까지 머지, 2026-11-12). 열린 PR **#77**(`main-23t1bb`, 헤드 `5760fae`): Phase 0(DWG acadrust 변환기·ViewCube·모드별 액센트 색), Phase 3(Dynamic Input·파라메트릭 타임라인·인라인 사이드패널·i18n 기초), 판금 S3b~S5 — CI 실행 #254 진행 중. 이전 기준 `66897e1`(PR #62, 2026-11-09). 마지막 릴리스 노트: `installer/release-notes/2.2.0.txt`(초안, 릴리스 전 — UPDATE 등급, 마이그레이션 0027·0028 포함) · 직전 2.1.1(릴리스 run은 사용자 PC 재검증 때 새로 만든다). 옛 기준: `ec3d2f8`(PR #31) |
| 작업 브랜치 | `main-23t1bb` — 머지 후 매번 `origin/main`에서 다시 시작 |
| 개발 진척 | S1~S12 + 견적 Revision + TC-82 E2E + CI + Track 2(품질) + **Track 3(사내 배포·운영·보안)** + **Track 4(외부 기준문서 대비 보완, plan.md §10)** + **Track 5(FreeCAD 기능 이식: 2D 스냅·편집 도구, 3D 가공 Feature, 색상·STL/BREP, plan.md §11)** + **Track 6(공사·설비 견적: 수량산출·철거/신설, 공종 단가·간접비, 지역·시점 보정·유효기한, 시나리오·민감도, 내역서·공사원가계산서, plan.md §12)** 완료 + **Track 7(운영 전환: PC별 Windows 설치·서명 패치, 로그인·결재·ERP 실연동 제거, plan.md §13)** + **Track 8 진행 중(표준 2D/3D CAD 완결, plan.md §14): P1 2D 완성 끝**(읽기·작도·편집·치수·해치·블록·레이어·측정·PDF 출력·DWG 변환기 연동), **P2 3D 코어 끝**(구속 스케치·돌출/포켓 확장·원시 형상·스윕/로프트/구배/두께·모서리·면 직접 선택·KS 구멍 마법사·억제/순서/롤백·3D 측정, 도면 시작 경로 3갈래), **P3 도면화 끝**(3D → 투상도·단면·상세·치수·구멍 지시·주석·표제란 DXF 리비전, 다시 생성, MULTILEADER, 시트 그대로 PDF), **P4 견적 연계 끝**(3D 가공 계측·기본 가공 규칙·부품별·3D 생성 도면·규격품 견적, 건설공사 표준품셈 일위대가·출처 추적·도면 객체 매핑·Revit/IFC 수량 JSON), **P5 기능 끝**(패치 등급·변경 내역·건너뛰기 규칙, 앱 화면 "업데이트"), PR #29~#31 머지(패치 서명 공개키 `installer/patch_pub.hex` 커밋, `release` 환경·시크릿 `AXCAD_PATCH_KEY` 등록, Windows release 1.0.0/1.0.1 성공). R1.0 리허설(TC-158)은 7단계(패치 적용)에서 BUG-53(Python 런타임 id 불일치)이 나와 빌드 폴더를 고정하는 수정(PR #31)을 하고 재릴리스(run #3·#4)했으며, **재설치본에 패치 적용 재검증 대기**. 별도로 **BUG-54(Fixed, 재검증 대기)**: 화면(Next.js 프록시) 경로의 10MB 초과 업로드 한도 옵션이 `experimental` 밖이라 무시돼 앱 화면 업데이트가 실제 패치 크기에서 실패할 수 있었음 → `experimental`로 이동·CI를 화면 경로로 복원(로컬 300MB까지 확인, **CI windows 잡이 실제 Windows 설치본에서 화면 경로로 통과**, 사용자 PC 화면 업데이트는 최종 확인 대기). 후속은 plan.md §10.5 백로그 B-1~B-10(CR로 착수). **Track 11 AI Copilot Drawing·AX-LISP·Text to Draw(plan.md §17)**: Drawing/Support 탭, AutoLISP 부분집합 해석기(2D·3D, 대화형 입력), 문장→LISP 규칙 + LLM 선택, PC LISP 라이브러리·명령행 실행 — 보안 검토 에이전트 재검토 대기(BUG-60 직접 점검 반영). **Track 10 DWG 보완(plan.md §16)**: 원본 DWG 보관·변환 보고서, 다른 이름으로 저장(DWG·DXF × AutoCAD 2018~2000·R12), 일괄 가져오기, 변환기 상태·ODA 설치 도우미 — 실제 ODA 변환 품질은 사용자 PC 확인 대기. **Track 9 완료(R2.0 보완 + AI Copilot, plan.md §15)**: Q1 AI Copilot(모든 화면 우측 패널·헤더 버튼·Ctrl+., 규칙 기반 설계 점검·견적 조언·자연어 명령·도움말, Gemini 2.5 Flash 접점 기본 꺼짐, PR #47) 완료 → Q2 조립·간섭(조립 문서·메이트 5종 솔버·간섭 검사·조립 BOM/STEP) 완료 → Q3 판금(베이스·모서리 플랜지·해석 전개·전개도 DXF·레이저/절곡 3D 견적) 완료 → Q4 파라미터 블록·스크립트·SDK(2D 파라미터 블록 6종·회사 템플릿 API, .axs 명령 스크립트, `sdk/axcad.py`·예제 3개) 완료 → Q5 통합 검증·R2.0 릴리스 노트(`installer/release-notes/2.0.0.txt`) 완료. 다음: `release-windows`로 2.0.0 릴리스 후 사용자 PC 설치본 확인 |
| 테스트 | **(2026-11-09) pytest 714 수집 · vitest 338(36개 파일) · CI 5개 잡(backend·frontend·deploy·windows·sdk-dotnet) 녹색** · (Track 9 Q2 후) pytest 586 수집 · vitest 199 · (이전) pytest 508 수집(성능 5는 `AXCAD_PERF=1`일 때만 실행, 2026-11-02 확인) · vitest 179 · Playwright E2E 1(TC-82, CI에서 compose 스택 대상) · CI `windows` 잡(설치·토큰·패치, TC-122) · FreeCAD 예제 재현 `uv run python -m tests.freecad_examples <파일...>`(저장소 밖 파일, CI 아님) · 테스트 보고서 V1.42 **Pass 136/143 (94.9%)**(폐지 7건 제외, TC-158 진행 중) |
| 2026-11-15 곡면 | **화면 추가(1단계)**: 3D 모델 화면 "곡면" 버튼 → `SurfaceDialog`(13종 입력), 속성 패널 "곡면 분석"(곡률 = 색 점, 연속성·구배 = 표, 제브라 = 메시 법선 셰이더). 브라우저 확인: 돌출·회전 곡면 생성, R60 반원통 평균 곡률 1/120·구배 0°. 커널 한계는 그대로 ↓. S6 `core/geometry/surface.py`(곡면 로프트·스윕·경계·채움·열린 단면 돌출/회전·오프셋, 0033), S7 `surface_edit.py`(연장·평면 자르기·분할·꿰매기·두께·면 교체, 0034), S8 `surface_analysis.py`(곡률·G0/G1/G2·구배·제브라, 읽기 전용 API 4개). 2026-11-15 수정: 연장이 솔리드를 만들던 결함(UV 범위 확장으로 교체), KNIT·REPLACE 입력 미추적. API 테스트 `tests/test_api_surface.py`. 2026-11-15 잔여 1/3: 자르기·분할의 절단 도구 = 평면/스케치 투영/곡면, 솔리드 대상 가능, 분할은 양쪽 남김, 두께 피처 뒤집힘 수정(plan §23.10). 잔여 2/3: 몸체 모서리 선택 채움(G0/G1/G2, 꿰매서 닫히면 솔리드)·`SURF_DELETE_FACE`(0035). 잔여 3/3: 곡률 지도 전체 면, 부호 있는 구배 + 언더컷 → **곡면 계획 잔여 완료**, 다음 조립 A1~A4. 남은 한계: 제브라 API는 첫 면만(화면 제브라는 메시 셰이더라 전체 면), 연장은 NURBS·잘린 면 거부(`linear` = `natural`) |
| 2026-11-13 추가 | **판금 완전 보강 S1~S5**(plan §23): 범용 전개기·절곡 기준정보 표(0029, #75), 다단·헴·조그·옆면 플랜지·릴리프·마이터·닫힌 모서리·단면 윤곽(#76), 접힌 판 컷·솔리드→판금(0030, #76), **S3b** 전개(SHEET_UNFOLD)→전개면 컷→다시 접기(SHEET_REFOLD, `FoldMap`이 면별 역변환으로 컷을 접힌 판에 옮김)·날카로운 모서리 솔리드 변환(SHEET_CONVERT_SHARP), **S4** 성형 6종 SHEET_FORM(엠보스·딤플·리브·브릿지·루버·랜스, 두께 유지, 전개도는 성형 전 기준), **S5** 견적: 헴·예각·셋업 교체 공수, V-die(≥8T 표준 다이), 굽힘 순서, 성형 타수 규칙 S-FORM, 재료 기준 `NEST`(1219×2438 원판 격자 배치, 0032). 0031: 피처 유형 4종 추가. 자동화 완전 보강 W0~W10(#64~#71), PC 모드 CSP(#72), Copilot 2단 K-EXAONE(#73), 도면 정리 제안 B-4·블록 안 블록 C-3(#74) |
| 2026-11-09 추가 | **견적 도면/일반 도면 구분**(0027, Copilot 견적 점검 선택 적용) · **2D 자동화 A1~A5**(plan §20: AutoLISP 완전판, VBA 매크로, .NET C# SDK, 명령 기록 .axs, 시작 파일·별칭·스크립트 라이브러리, PR #60) · **PDF/DWFx 언더레이 U1~U5**(plan §21: 부착·정렬·클립·스냅·객체 가져오기·PDF 출력, 0028, PR #61) · **언더레이 워커 격리 강화**(PR #62). 요구 문서: 새 FN-27·28(`docs/2`), TC-190~196, BUG-62~64 |
| CI | GitHub Actions `.github/workflows/ci.yml` — PR·main push마다 backend(Postgres 16 서비스 + ruff·mypy·pytest), frontend(typecheck·lint·test·build), deploy(compose 이미지 빌드·기동·보안 점검·**E2E TC-82**·백업/복구 훈련·자체 서명 HTTPS), **windows**(설치본 빌드·설치·기동·패치, Windows PowerShell 5.1) |
| 배포 | **PC별 Windows 설치본**(`installer/windows`, 사용법 `docs/PC_설치_가이드.md`), 릴리스는 Actions **Windows release**(서명 키 필요). `deploy/` docker compose는 개발·CI용으로 유지 |
| 결함 | 개발 결함 BUG-01~64 Fixed(BUG-53은 사용자 PC, BUG-54는 CI windows 잡 통과·사용자 PC 최종 확인 대기), 미해결 0. 성능 TC-97은 실도면 측정 후 목표 재설정(§4) |
| 마이그레이션 | 0001~0032 (아래 §3 표) |
| 사내 서버 | **보류**(Track 7): 서버 없이 PC별 설치로 전환. 이전 확정 사항(Linux·Docker·자체 서명 HTTPS)은 `deploy/README.md`에 보존 |
| 리허설 | **완료**(2026-10-11, 사용자 Windows PC: Docker Desktop+WSL2, RAM 8GB): 설치·HTTPS(Chrome·Edge 신뢰)·업로드·뷰어·백업 통과, 실도면 12개 측정(2D 4개뿐 → 목표 미확정) |
| 막힌 것 | 사용자 PC의 패치 적용 재검증(TC-158 7·8단계, 화면 업로드 포함), 2D 제작 도면 ≥10개 성능 측정, G1 기준정보·샘플 도면, 실제 공급자 정보, UAT — §4 참조 |

### 머지 이력

| PR | 내용 |
|---|---|
| #1 | S6 프론트 + S7 STEP/IGES (R2 마감) |
| #2 | S8 2D 메트릭·기준정보·G1 엑셀 가져오기 |
| #3 | S9 원가 엔진·견적 API·추적성 |
| #4 | S10 견적 UI·수동 조정·검증 |
| #5 | S11-a 견적 승인 + 첫 인계 문서 |
| #6 | S11-b 견적서 PDF·Excel |
| #7 | S11-b 보안 반영 + S12 BOM·ERP |
| #8 | 견적 Revision + 보안 반영 |
| #9 | TC-82 Playwright E2E |
| #10 | 인계 문서 V2.0 |
| #11 | GitHub Actions CI |
| #12 | Track 2: TC-07·16·24, 성능 측정, 감사 로그 범위·0014, UAT 가이드, 접근성 |
| #13 | MEMORY ADR-07/08, 압축 |
| #14 | NFR-02 실도면 측정 테스트·목표 재설정 절차 |
| #15 | Track 3: 배포 패키지·운영 기본기·CI E2E·DB 역할 분리·CSP |
| #16 | TC-100 모바일 안내 + 인계 문서 V3.0 |
| #17 | 사내 서버 확정: 자체 서명 HTTPS·PC 신뢰 등록(TC-106, BUG-40·41), 메모리 반영 |
| #18 | 사내 검증 가이드(서버 → 성능 → G1 → ERP → UAT) |
| #19 | Windows 리허설 반영, 3D를 DXF로 저장한 파일 보기 전용 표시(결정 10, TC-107, BUG-42) |
| #20 | 메모리: 개발 단계 서버 = 집의 개인 PC(Windows 10 + Docker Desktop + WSL2), 회사 전환 시 사내 Linux 서버로 이전 |
| #21 | Track 4: 외부 기준문서(SYNOPEX) 대비 plan §10, 견적 검증 도면 품질 경고, 내보내기 자체 검증, Undo 정리, 오픈소스 고지(BUG-43) |
| #22 | Track 5 FreeCAD 기능 이식(BUG-44) + Track 6 공사·설비 견적·시나리오·내역서(BUG-45) |
| #23 | Track 7 운영 전환: PC별 Windows 설치·서명 패치, 로그인·결재·ERP 실연동 제거(BUG-46) |
| #24 | 공사 견적서 산출근거 표기 정정(BUG-47) |
| #25 | Track 8 P1 2D 완성(FreeCAD 동등, 클린룸), DWG 변환기 연동(BUG-48) |
| #26 | Track 8 P2 3D 모델링 코어(FreeCAD PartDesign 동등, 클린룸), 도면 시작 경로 3갈래(BUG-49) |
| #27 | Track 8 P3 도면화 결과(TC-142~147, BUG-50) 문서 |
| #28 | Track 8 P4 견적 연계·표준품셈 결과(TC-148~154, BUG-51) 문서 |
| #29 | Track 8 P5 패치 등급·변경 내역·건너뛰기 규칙, 앱 안 업데이트 화면, 릴리스 워크플로, 서명 공개키(BUG-52) + CI 보정(스텝 사이 프로세스 확인, 패치 업로드 우회) |
| #30 | R1.0 수정 1(1.0.1) 릴리스 노트 |
| #31 | 빌드 작업 폴더를 `dist\stage`로 고정해 패치가 설치본 Python 런타임과 일치하도록 수정(BUG-53) |
| #32 | 개발 문서 전체 동기화, 루트 README, 화면 10MB 초과 업로드 수정(BUG-54) |
| #41·#42 | P6-6 기계경비 가져오기(경비산출표 PDF), P6-7 품셈 자원 ↔ 단가 이름 대응 |
| #43~#46 | 1.0.2 릴리스 노트, 패치 null notes·런타임 프로브, Windows release 등급 자동 결정, 메모리 교훈 |
| #47~#52 | Track 9: Q1 Copilot, Q2 조립·간섭, Q3 판금, Q4 파라미터 블록·스크립트·SDK, Q5 R2.0 통합·릴리스 노트, ADR-13 |
| #53 | Track 10 DWG 보완(저장·버전 선택·원본 보존·변환 보고서·일괄 가져오기) |
| #54·#55 | Track 11 Copilot Drawing/Support 탭, AX-LISP 해석기, 대화형 입력·Text to Draw·3D·PC 라이브러리 |
| #56 | AI Copilot LLM 3단계 대체 + DWG(ODA) 연동 보완 |
| #57·#58 | 2.1.0 릴리스 노트, 2.1.1(BUG-61: 업데이트 후 Copilot 화면 오류) |
| #59 | CI release: 패치만 받는 별도 아티팩트 |
| #60 | 견적/일반 도면 구분 + 2D 자동화 A1~A5(LISP·VBA·.NET SDK·명령 기록·보완) |
| #61 | PDF/DWFx 언더레이 U1~U5 |
| #62 | 언더레이 워커 격리 강화(비밀 환경변수 제거·CPU/파일 상한·교체·대기열) |
| #63·#64 | 문서 최신화·CAD 비교 가이드, 2.2.0 릴리스 노트 초안·plan §22·W0 커버리지 측정 |
| #65~#68 | W7a~d 서버 편집 API(엔티티 속성·MTEXT·종이 공간, 심볼 테이블, XDATA·사전, 블록·레이아웃·그룹) |
| #69~#71 | W1~W10 LISP 99.5%·VBA 85.2%·.NET 58종·적합성 시험 |
| #72·#73 | PC 모드 CSP·보안 헤더, Copilot 2단 Gemini → K-EXAONE 2.5 |
| #74 | 도면 정리 제안(B-4)·블록 안 블록(C-3)·보안 잔여 2건(최소 권한 DB 역할, DWG 임시 폴더 정리) |
| #75·#76 | 판금 S1(범용 전개기·절곡 기준정보 표), S2(플랜지 확장)·S3a(접힌 판 컷·솔리드→판금) |
| #77~#82 | UI Phase 0·3 + 판금 S3b~S5 + 곡면 S6~S8 화면·잔여 1~3(`0033~0035`) + 내장 DWG 변환기(`ezdwg`, plan §25) |
| #83·#84 | Antigravity 협업 명세(조립/CAM·CAE)·리뷰(`ponytail` 부채 포함)·Playwright E2E 4종(`tc82`/`model3d.sheet`/`surface`/`viewer.ui`) |
| #85 | `COLLAB-02` Project Main & GitHub 연동 이관 (Claude Code → Antigravity, `.claude/settings.json` 감사 전용 잠금) |
| #86~#89 | 결함 일괄 수정: 판금/DWG `TASK-007`(#86), 프론트엔드 `TASK-008`(#87), Surface/내장 DWG `TASK-012`(#88), 메모리 ADR-13 승격(#89) |
| #90·#93 | **조립 A1~A4(`TASK-002`, `0036~0038`)**: 메이트 7종·DOF·과구속(A1), 패턴·미러·계층·교체(A2), 간섭·접촉·여유·드래그·분해도(A3), 정밀 질량/관성·다단 BOM·`A-ASM` 견적(A4) |
| #94 | `docs/TASKS.md` · `docs/HANDOFF.md` V5.4 상태 동기화 |
| #95 | **CAM C1~C4(`TASK-010`, `0039`)**: 공구 마스터(G1 `17_공구절삭조건`), 2.5D 윤곽·포켓·드릴, 3D 피처 인식, Fanuc/레이저 후처리기(주입 차단), 레이저 위상 정렬, `CAM_TOOLPATH` 견적 trace, `CamPanel.tsx` |
| #96 | **조립 A1~A4 UI & STEP XDE(`TASK-015`)**: `AssemblyWorkbench.tsx`(12종 메이트·DOF·분해도 슬라이더·A4 질량/견적 패널) 및 다단 STEP AP242 XDE 라운드트립(`ASM-T10`) |
| #97 | **CAE E1~E3(`TASK-011`, `scipy`+`0040`)**: Tet4 메셔(`MAX_NODES=100k`), 희소 선형 정적 FEA(`CAE-T01~T04`), `CaePanel.tsx` 색 지도·변위 과장, PDF 보고서 |
| #98~#122 | UI/UX 1~3차 시각 회귀·키보드 접근성·런처 안정화 등 |
| #130 | **2D 파라메트릭 구속 + 동적 블록 엔진**: Phase 1 — `core/geometry/constraint2d.py`(기하·치수 구속 10종, Newton 솔버), `core/geometry/parameters.py`(매개변수 엔진), `core/dxf/constraints.py`(DXF XRecord 영속), `backend/api/routes_constraints.py` API 5개, 27 tests. Phase 2 — `core/dxf/dynamic_blocks.py`(ParamType 8종, ActionType 8종, GripType 7종, 평가 그래프·기하 변환 엔진 ~450줄), `core/dxf/eval_graph.py`(ACAD_EVALUATION_GRAPH DXF 호환 + AX_DYNBLOCK XRecord 이중 저장), `backend/api/routes_dynamic_blocks.py`(validate/evaluate/grip-move/param-types), `frontend/src/components/cad/BlockEditorDialog.tsx`, 28 tests. 총 55 tests 녹색 |

## 1. 환경 기동 (클라우드 컨테이너)

컨테이너가 재시작되면 **PostgreSQL과 dev 서버가 모두 꺼진다.** 아래 순서로 복구한다. 접속 정보 값은 문서·로그에 쓰지 않는다.

```bash
service postgresql start
uv sync && (cd frontend && pnpm install)
# 환경변수(값은 repo-root .env 또는 세션 env 파일, 커밋 금지)
#   필수  DATABASE_URL, TEST_DATABASE_URL(개발 DB와 분리), JWT_SECRET
#   선택  AXCAD_VAR_DIR
#   견적서 AXCAD_SUPPLIER_FILE  실제 공급자 정보 파일(저장소 밖 권장). 없으면 샘플 → 정식 견적서 409
#   ERP    ERP_API_URL(https, 개발만 localhost http), ERP_API_TOKEN, ERP_TIMEOUT_S(≤30), ERP_BACKOFF_S
uv run alembic upgrade head              # 개발 DB
uv run uvicorn backend.api.main:app --port 8000      # --reload 없음: 백엔드 코드 바꾸면 재시작
pnpm --dir frontend dev                  # :3000 (/api → :8000 프록시)
```

- `backend/db/session.py`가 repo-root `.env`를 읽는다(기존 환경변수 우선, 값 출력 안 함).
- 테스트는 `TEST_DATABASE_URL`만 쓴다(없으면 DB 테스트 skip, 개발 DB로 절대 대체 안 함). conftest가 세션 시작 때 base까지 downgrade 후 upgrade한다.
- 사내 서버 설치·운영(배포 패키지): `deploy/README.md`. 로컬 개발은 위 명령 그대로(앱도 DB 소유자 계정으로 접속).
- 로컬에서 배포 스택 시험: `dockerd`를 백그라운드로 띄우고, 베이스 이미지는 `mirror.gcr.io/library/*`, 빌드는 `--network=host` + 프록시 build-arg + `--secret id=ca,src=/root/.ccr/ca-bundle.crt`. 샌드박스는 Debian 저장소가 막혀 api 이미지는 Ubuntu 대체 베이스(`sandbox-python:local`)로만 빌드된다 — 기본(Debian) 빌드 검증은 CI `deploy` 잡. env는 `COMPOSE_ENV_FILES=<scratchpad env>`로 넘긴다(`deploy/.env`는 쓰기 금지 규칙).
- `tests/test_db_roles.py`는 DB 사용자에게 역할 생성 권한이 있어야 돈다(CI는 superuser). 이 샌드박스는 `ALTER ROLE axcad CREATEROLE` 해 둠.
- E2E: `frontend/e2e/README.md` (API를 `AXCAD_SUPPLIER_FILE=frontend/e2e/fixtures/supplier.json`으로 띄우고 `E2E_ADMIN_LOGIN`/`E2E_ADMIN_PASSWORD_FILE` 지정 후 `pnpm --dir frontend e2e`).

### 로컬 PC (2026-11-13부터 주 개발 환경)

- 로컬 폴더: **`D:\Workspace\AX-CAD`**(Windows). 저장소·브랜치는 그대로(`greeme99/AX-CAD`, 작업 브랜치 `main-23t1bb`). 클라우드 세션의 대화 기록은 옮기지 않는다 — 이 문서 → `CLAUDE.md` → `.claude/memory/MEMORY.md` → `plan.md` §23·§24가 컨텍스트 원본이다.
- 도구: Python 3.11+(uv가 맞춤, 클라우드는 3.13), uv, Node 22 + pnpm 10, PostgreSQL 16(직접 설치 또는 Docker), .NET 8 SDK(`sdk/dotnet`만), Git for Windows(훅이 `bash .claude/hooks/*.sh`를 부름).
- 비밀값은 repo-root `.env`(커밋 금지)에 새로 만든다 — 템플릿 `docs/local-dev.env.example`을 복사(API·pytest·alembic 모두 `backend/db/session.load_env()`로 읽음, 줄 끝 `#` 주석은 값에 포함되니 금지): `DATABASE_URL`·`TEST_DATABASE_URL`(이름이 `_test`로 끝나는 별도 DB)·`JWT_SECRET` 필수, 선택 `AXCAD_EXAONE_API_KEY`(Copilot LLM)·`AXCAD_SUPPLIER_FILE`·`AXCAD_DWG_CONVERTER`·`AXCAD_VAR_DIR`. 서명 키 `AXCAD_PATCH_KEY`는 GitHub `release` 환경에만 둔다(로컬 금지).
- 푸시 전 CI와 같은 4개를 돌린다: `uv run ruff check . && uv run ruff format --check . && uv run mypy core backend && uv run pytest -q tests/` (+ 화면 변경 시 `pnpm --dir frontend typecheck lint test`).
- 클라우드에만 있던 것: PR 이벤트 구독·예약 체크인(로컬 세션은 GitHub 이벤트를 받지 않음 → CI는 Actions 탭이나 `gh pr checks 77`로 확인), 개발 DB 테스트 데이터(`var/`, 다시 만들면 됨), 아티팩트 원본 HTML(아티팩트는 claude.ai에 그대로 있음).

### 개발 DB 상태 (전부 테스트 데이터)

| 대상 | 내용 |
|---|---|
| 사용자 | `e2e`(ADMIN), `e2e-reviewer`(REVIEWER), E2E 실행마다 생긴 `est-*`/`rev-*` |
| 기준정보 | ACTIVE `G1-2027`, `G1-2027B` — **가짜 단가**. G1 실데이터가 오면 새 버전으로 가져와 활성화 |
| 견적 | Q-…-000001·000002(초안), 000003(SUPERSEDED) → 000003-R1(확정), 000006·000007(E2E 확정) |
| BOM·ERP | 도면 ASM-01(문서 8, 승인됨)의 BOM 1건, ERP 작업 1건 SUCCESS(모의 ERP 대상) |
| 비밀번호 | 세션 scratchpad 파일에만 있음(새 세션에서는 관리자 API로 재발급) |

## 2. 작업 규칙 (이 프로젝트에서 굳어진 것)

| 규칙 | 이유 |
|---|---|
| PR은 CI(GitHub Actions) 녹색이어야 머지. 로컬에서도 같은 게이트를 먼저 돌린다 — `set -o pipefail` 후: ruff check → ruff format --check → mypy core backend → pytest / pnpm typecheck → lint → test → build (+ 필요 시 `pnpm e2e`) | `\| tail`이 실패를 가린 적 있음 |
| dev 서버가 떠 있으면 `pnpm build` 금지, 빌드 전 서버 종료 + `.next` 삭제 | `.next` 충돌 |
| 프론트 의존성을 바꾸면 dev 서버 재시작 + `.next` 삭제 | `@playwright/test` 추가 후 Next 모듈 경로가 바뀌어 빈 화면 |
| DB 테스트 스위트 2개 동시 실행 금지 | 같은 테스트 DB를 truncate/downgrade |
| 서버 종료는 `ps`로 PID 찾아 kill (`pkill -f` 금지) | 자기 셸까지 종료됨 |
| DROP/TRUNCATE 문자열이 들어가는 파일·명령은 Edit/Write 도구로 | 위험 명령 훅이 bash 문자열을 차단 |
| 머지 전 마이그레이션은 제자리 수정 가능(개발 DB는 해당 리비전 아래로 내렸다가 다시 올림), **머지된 마이그레이션은 새 리비전으로만** 변경 | 0009→0010 사례 |
| 증거 테이블(승인 이력, 발행 견적서, Revision)이 있으면 downgrade는 거부하도록 작성 | 감사 증적 보존 |
| PR 작업은 `gh api` REST: `pulls`(생성·본문), `pulls/{n}/ccr/ready_for_review`, `pulls/{n}/merge`(merge_method=merge, sha 지정) | GitHub MCP가 "invalid session" 반환 |
| 머지 후 작업 브랜치는 `git fetch origin main && git merge --ff-only origin/main` 후 일반 push | force push는 위험 명령 훅이 차단 |
| 배포(`deploy/`)·CI를 바꾸면 로컬 compose로 기동·E2E·백업/복구를 돌려 보고, 기본 빌드는 CI `deploy` 잡 녹색으로 확인 | 샌드박스와 실제 베이스 이미지가 다름 |
| CI 셸 검사는 한 줄 한 검사(`A && B` 금지), deploy 잡은 `shell: bash`(pipefail) | `bash -e`가 `&&` 앞쪽 실패를 놓침(BUG-39) |
| 기능 단위 커밋 + `Co-Authored-By`/`Claude-Session` 트레일러, 매 작업 `docs/7` 결과·`docs/2` 구현 결정·`docs/README` 변경 이력 갱신 | DoD |
| 업로드·인증·승인·금액·외부 연동 변경은 `security-reviewer`(백그라운드) → 지적 반영 커밋 → PR 본문에 반영 표 | `.claude/rules/security.md`, 지금까지 매번 실제 결함을 찾음 |
| G1 작성본(단가·임률)·실제 공급자 정보는 저장소에 커밋하지 않음 | 사내 기밀 |

## 3. 시스템 구조 요약

### 마이그레이션

| 리비전 | 내용 |
|---|---|
| 0001~0004 | 사용자·프로젝트·문서·리비전·도면 승인·감사 로그, 3D Feature(Extrude/Revolve/Boolean/IMPORT) |
| 0005 | 기준정보(버전·재질·단가·공정 규칙·원가 비율·매핑 규칙), ACTIVE 후 동결 |
| 0006 | 견적 헤더·라인·trace·검증 로그, 계산값 불변 트리거, override CHECK |
| 0007·0008 | 확정/검토 중 견적 override 변경 거부, `quote_approvals`(PENDING 1건 유일) |
| 0009·0010 | 견적서 발행 대장 `quote_reports`(정식본 바이트·sha256 저장, 형식별 1회 발행) |
| 0011 | BOM 헤더·품목(수량 불변, 품번 규칙 CHECK, 헤더 불변) |
| 0012 | ERP `integration_jobs`(멱등 키, run_id 소유권, 전송 완료 동결) |
| 0013 | 견적 Revision(체인·번호·사유), 헤더 가드(원천·금액·계보 불변, 상태 전이 제한) |
| 0014 | 감사 로그: 변경 불가 대용량 컬럼은 값이 같으면 UPDATE 이미지에서 생략(ERP `request_payload`) |
| 0015 | `features.feature_type`에 가공 Feature(FILLET·CHAMFER·HOLE·PATTERN·MIRROR·SHELL) 추가 |
| 0016 | 공종 단가 `work_items`·보정계수 `adjust_factors`(동결·감사), 재질·단가 `valid_until`, 간접노무비율·간접공사비율, 매핑 `QTO_LAYER`, 견적 원천 `CONSTRUCTION`(리비전 필수) |
| 0017 | `features.feature_type`에 `SKETCH`(평면·요소·구속, 풀린 상태 저장, 몸체 없음) |
| 0018 | `POCKET`·`PRIMITIVE` |
| 0019 | `SWEEP`·`LOFT`·`DRAFT` (두께 옵션은 SHELL 파라미터) |
| 0020 | `features.suppressed`(억제: 기준 몸체 통과) |
| 0021 | 소재 여유 `cost_ratios.stock_allowance_mm`, 3D 견적의 생성 도면 참조 `quote_headers.revision_id`, 규격품 `STANDARD` Feature·`PURCHASE` 단가 (Track 8 P4) |
| 0022 | 표준품셈 `costbook_items`·`costbook_resources`·`resource_prices`, 도면 객체 `qto_objects`, 공종의 품셈 코드, trace `EXTERNAL`(Revit/IFC) (Track 8 P4-6) |
| 0023 | 품셈 비율 투입량 `costbook_resources.percent_of`, 자원단가 기준일별 다중 행(`resource_prices` 키 = 버전+자원+기준일) (Track 8 P6-1) |
| 0024 | 품셈 항목 `daily_output`(일당 시공량: 투입량이 하루 인원·대수이고 엔진이 시공량으로 나눔), `remark`(원문 비고·[주]) (Track 8 P6-6) |
| 0025 | `assembly_components`(조립 문서에 배치된 부품 몸체: 원본 문서·피처, 위치·XYZ 회전, 고정)·`assembly_mates`(면 서명 2개, 종류 5종, 값·같은 방향, 상태·잔차), BOM `source_type` `ASSEMBLY` 추가 (Track 9 Q2) |
| 0026 | 피처 유형 `SHEET_BASE`(스케치 외곽 판: 두께·내측 R·K)·`SHEET_FLANGE`(외곽 변 플랜지: 직선부 길이·각도·위/아래·들여쓰기) (Track 9 Q3) |
| 0027 | `projects.needs_quote`·`documents.needs_quote` — 견적 도면/일반 도면 구분(기존 행은 견적 도면) |
| 0028 | `underlay_files` — 프로젝트별 PDF/DWFx 참조 파일(내용 해시 저장) |
| 0029 | 판금 절곡 기준정보 표(재질×두께 → 내측 R·K 또는 BD90) (plan §23 S1) |
| 0030 | 피처 유형 `SHEET_CUT`·`SHEET_CONVERT` (S3a) |
| 0031 | 피처 유형 `SHEET_UNFOLD`·`SHEET_REFOLD`·`SHEET_FORM`·`SHEET_CONVERT_SHARP` (S3b·S4) |
| 0032 | `cost_ratios.material_basis`에 `NEST`(네스팅 원판 몫) 추가 — downgrade는 NEST를 BBOX로 바꿈 (S5) |

### 견적 흐름과 규칙

- **산출**: 메트릭(2D `core/quote_engine/metrics2d.py`, 3D `_bodies`) → `compute_quote()`(`cost.py`) → 라인·trace·로그 → `validate_quote()`(`validate.py`). 금액은 전부 `Decimal`/`numeric`, 공식은 AST 화이트리스트(`formula.py`).
- **추적성**: 라인당 trace 1개(원천 리비전 + 엔티티 핸들/3D Feature), 화면 "도면에서 보기"로 하이라이트.
- **조정(FN-19)**: `calculated_*` 불변, `override_*` + 사유·작성자·시각. DRAFT에서만 가능.
- **승인(FN-22)**: **Track 7에서 폐지**(도면·견적 모두). 견적은 늘 DRAFT.
- **견적서(FN-21)**: 언제나 현재 값으로 출력(내부용 산출근거 선택), 공급자 정보가 샘플이면 "샘플 공급자" 워터마크(Track 7).
- **Revision(FN-19)**: Track 7에서 폐지. 다시 계산은 "재산출"(새 견적).
- **공사 견적(Track 6)**: 리비전 → `compute_qto()`(`qto.py`, 레이어 → 실·벽·문… 역할, 기존 리비전과 형상 키 비교로 new/demo/keep) → `compute_construction()`(`construction.py`, 공종 수량식 → 재료·노무·경비 → 간접노무비·간접공사비) → `summarize(construction=True)`(이윤 = 노무비+경비+일반관리비 기준). 보정계수·시나리오는 `Quote` 생성자에서 두 견적 유형 공통 적용, 시나리오 비교는 저장 없이 엔진 재실행(`_recompute`).
- **검증 코드**: PRICE_MISSING, QTY_INVALID, MATERIAL_REQUIRED, TOTAL_MISMATCH, AMOUNT_OVERFLOW(ERROR) / OVERRIDE_LARGE(±30%), DUPLICATE_LINE, OVERHEAD_STALE, SOURCE_OUTDATED, MASTER_OUTDATED(WARN) + 엔진 ERROR 승계.

### BOM·ERP

- **BOM(FN-23)**: 도면 블록 INSERT/MINSERT 집계(중첩 곱, 메모이즈 + 연산 예산), 품번은 ATTRIB에서 읽고 없으면 미매핑 → 수동 지정(AUTO 품번·전송된 BOM은 수정 불가), CSV/JSON. 3D는 STEP 부품 인스턴스 수.
- **ERP(FN-24)**: Track 7에서 실연동 폐지 → BOM "ERP 업로드 파일(Excel)"(`export?format=erp`, 현재 도면 BOM·미매핑 0).

### 화면

`/projects` · `/documents/[id]`(리비전·견적 목록·BOM 링크) · `/viewer/[rev]`(2D, 견적 메트릭·공사 견적) · `/model/[doc]`(3D) · `/quotes/[id]`(라인·요약·시나리오·검증·출력) · `/documents/[id]/bom`(ERP 업로드 파일) · `/admin/master-data`(G1 가져오기) · `/admin/users`(서버 모드만) · `/admin/audit`

## 4. 남은 작업 — 외부 입력별

Track 7 이후 설치·업데이트는 [`docs/PC_설치_가이드.md`](PC_설치_가이드.md)가 기준이다. [`docs/사내_검증_가이드.md`](사내_검증_가이드.md)의 서버 설치·ERP 절차는 보류, 성능·G1·UAT 절차는 PC 설치본에서 그대로 쓴다.

| 입력이 오면 | 할 일 | TC / 산출물 |
|---|---|---|
| **G1 엑셀 작성본** (1~6 시트) | 기준정보 화면에서 새 버전 생성 → G1 가져오기 → 확인 → 활성화. 가짜 단가 버전(`G1-2027*`)은 새 버전 활성화 뒤 사용 중지 | FN-16 시드 |
| **G1 7 시트 + 샘플 도면** (DXF ≥15, STEP ≥5) | 5·6 시트 레이어/표제란 규칙 반영 → 샘플별 기대 메트릭 회귀 테스트 `tests/test_quote.py` | TC-60, TC-64 (S8-d) |
| **G1 8 시트** (수기 견적 3건) | 같은 도면으로 견적 산출 → 원 단위 비교, 차이는 규칙·단가·절사 원인 분석 | TC-67 (R3 수락) |
| **블록명→품번 매핑 결정** | G1 시트 추가 시 `mapping_rules`에 BOM 매핑 유형 추가, `core/bom/dxf.py`에서 사용 | FN-23 |
| **실제 공급자 정보** | 저장소 밖 JSON(키는 `backend/config/supplier.json`과 동일, `_sample` 없음, 사업자번호 `123-45-67890` 형식이며 `000-00-00000`은 거부) → `AXCAD_SUPPLIER_FILE` 지정 | 정식 견적서 |
| ~~**패치 서명 키**(최초 1회)~~ **완료(2026-10-27)**: 공개키 커밋(`installer/patch_pub.hex`), 환경 시크릿 등록, 릴리스 성공. 아래는 처음 절차 기록 | 사용자 PC에서 `uv run python installer\patcher.py keygen %USERPROFILE%\axcad-patch.key` → 출력된 공개키를 `installer/patch_pub.hex`로 커밋(공개키는 채팅으로 받아도 됨), 개인키 파일 내용은 GitHub Secret `AXCAD_PATCH_KEY`(사용자가 직접 등록) → Actions **Windows release** 실행 | TC-122, 첫 설치본 |
| ~~**BUG-54 수정**~~ **코드 완료(PR #32)**: `frontend/next.config.ts`의 `experimental.middlewareClientMaxBodySize = "1gb"`(최상위는 무시됨, `next@15.5.27`), CI windows 잡의 패치 업로드를 화면 경로(`:13000`)로 복원. 로컬 standalone + 스텁 API로 5·11·60·300MB 확인. CI windows 잡 통과(2026-11-02, 실제 설치본·화면 경로). **남은 것**: 사용자 PC에서 화면 "업데이트"로 패치 적용 | TC-158 7단계, BUG-54 |
| **R1.0 리허설**(Track 8 P5, **진행 중**: 1.0.0/1.0.1 재릴리스 완료 → 재설치본에 패치 적용 재검증 대기) | 서명 키 등록 후 Actions **Windows release** `1.0.0`·`UPDATE` → 사용자 PC 설치 → `docs/PC_설치_가이드.md` §4.4 체크리스트 9단계(1.0.1 수정 릴리스를 앱 화면 "업데이트"로 적용 포함). 변경 내역은 `installer/release-notes/<버전>.txt` | TC-158, R1.0 확정 |
| **언더레이 실사용 검증**(2026-11 신규) | 사내 PDF 도면(벡터·스캔 각 1개 이상)과 AutoCAD가 만든 DWFx를 올려 부착·두 점 정렬·스냅·PDFIMPORT·PDF 출력을 확인, 실패 시 오류 코드만 공유. 고전 DWF는 지원하지 않음(AutoCAD에서 DWFx/PDF로 다시 내보내기) | TC-195·196 (실파일 확장) |
| **ERP 업로드 양식** | 회사 ERP의 BOM 일괄 등록 양식(열 이름·순서)을 받으면 `routes_bom.py::ERP_COLS`만 맞춘다 | FN-24 |
| **UAT** | PC 설치본으로 설치 → 사용자가 `docs/UAT_가이드.md` §7 시나리오 수행(결재·ERP 전송 항목 제외) | R4 릴리스 판정 |
| **내장 DWG 변환기**(plan §25) | 설치 없이 동작. 사용자 PC에서 ① 실제 DWG 몇 개를 올려 변환 보고서(가져오지 못한 객체)와 화면을 원본과 비교 ② "다른 이름으로 저장"한 DWG 2000을 **AutoCAD에서 열어 확인**(이 환경에는 AutoCAD가 없어 LibreDWG까지만 검증) — 결과만 공유. ODA를 계속 쓰려면 `axcad.env`에 `DWG_CONVERTER=` 지정(자동 탐지 없음) | TC-206 |
| **사내 구멍·나사 기준**(선택, Track 8 P2-4) | 카운터보어·접시 지름/깊이 사내 표준이 있으면 `core/geometry/holes_std.py`의 `COUNTERBORE`·`COUNTERSINK_SHARE`만 바꾼다(지금은 업계 참고값). 막힌 구멍 바닥은 평평(드릴 끝 118° 미적용) | TC-136 |
| **제작도면 UAT**(Track 8 P3) | 사내 부품 몇 개를 3D로 만들고 "도면 만들기" → 사내 도면 양식과 비교(뷰 배치·선 굵기·치수 위치·구멍 지시 표기·표제란 항목). 사내 표제란이 있는 DXF 시트를 올려 "PDF 출력"(시트 그대로)도 확인. 표기 차이만 알려 주면 맞춤 | TC-142~146 |
| **가공 견적 UAT**(Track 8 P4) | 기준정보 "기본 가공 규칙 넣기" 후 사내 공수표·임률·기계경비로 값 교체 → 사내 부품 몇 개를 3D로 만들고(구멍·탭 포함) 견적 → 사내 견적서와 비교. 소재 여유(원가 비율)와 규격품 구매 단가(G1 `11_구매품단가`)도 입력 | TC-148·149·153 |
| **표준품셈 입력·공사 견적 UAT**(Track 8 P4-6) | G1 `12_품셈항목`·`13_품셈투입량`·`14_자원단가`의 예시 15항목("?")에 2026 표준품셈 원문(국토교통부 공고 제2025-1574호) 값·페이지·원문 SHA-256·검수자를 입력, 시중노임단가·자재·기계경비 단가 입력 → `9_공종단가` 품셈코드 연결 → 평면도 공사 견적의 일위대가표 확인. 사내 도면 레이어·블록 규칙은 `15_도면객체`로, Revit 수량은 Dynamo로 뽑은 JSON(요소·수량·단위·공종코드)으로 시험 | TC-150~152 |
| **3D 부품 UAT**(Track 8 P2) | 사용자가 사내 부품 몇 개를 스케치·돌출·가공으로 직접 모델링해 부피·STEP을 기존 CAD와 비교. 선택 모서리 재탐색 허용 범위(몸체 크기 10%)가 실제 수정 폭에 맞는지 확인 | TC-133~139 |
| **판금 UAT**(plan §23, 2026-11 신규) | 사내 판금 부품 몇 개를 베이스·플랜지·컷·성형으로 만들고 전개도 DXF·견적을 사내 전개도·견적과 비교. 사내 V-die 목록·재질별 계수, 원판 규격(현재 1219×2438 하나), 헴·예각·셋업·성형 공수는 기준정보 공정 규칙 값만 바꾸면 됨. 성형은 벽 수직·모서리 R 없음, 브릿지·루버·랜스는 축에 나란한 사각형만 | §23.5 검증 사례 |
| **실도면 DXF**(2D 제작 도면 ≥10개, 5MB 이상 포함) | 사용자가 **설치한 PC**에서 측정(`docs/사내_검증_가이드.md` §2, 3D를 DXF로 저장한 파일은 제외) 후 `NFR-02 real` 줄만 전달 → p95×1.5로 NFR-02 업로드 목표 제안·확정 → SRS·TC-97 갱신 (`docs/7` §2.5). 리허설 값(PC, 참고용): p95 3.70초 | TC-97 |

## 5. 미결 결정 (사용자 / G1 회의)

1. 셋업 시간: 개당 vs 로트당
2. 절사 규칙·단위·적용 시점(라인별 / 합계 1회) 실값
3. 제조간접비 배부 기준(기계시간 × 기계경비 vs 노무비 비율)
4. 재료 중량 기준(순면적 vs BBox) — 현재 기본 순면적
5. 역할별 단가 열람 범위 — 현재 프로젝트 구성원(ESTIMATOR·REVIEWER·MANUFACTURING)이면 견적 단가 열람 가능
6. 공급자 정보·견적 유효기간·결제조건·견적서 양식(회사 양식이 있으면 반영)
7. ~~ERP 연동 방식~~ → **결정(2026-10-21): 실연동 없음, 업로드 파일.** 블록명→품번 기준정보 시트 추가 여부는 미결
8. 수동 품번 지정에 2인 확인(직무 분리)을 둘지
9. ~~NFR-02 업로드 목표~~ → **결정(2026-10-10): 실도면 측정 후 재설정.** 확정 목표를 실도면이 넘을 때만 비동기 업로드 재검토
10. ~~3D를 DXF로 저장한 파일~~ → **결정(2026-10-11): 안내 + 보기 전용 표시(2안).** 3DFACE·3D POLYLINE·폴리페이스/메시·HELIX는 평면 투영 선으로 표시(편집·견적 제외), 3DSOLID 등 솔리드는 "STEP으로 올려 달라" 안내

## 6. 보안 검토에서 보고만 하고 남긴 항목

| 항목 | 현재 상태 | 처리 방향 |
|---|---|---|
| ~~단일 DB 역할~~ | **배포 패키지에서 해소**(Track 3-4): API는 `axcad_app`(DML만), 소유자는 migrate·백업만. 로컬 개발·테스트는 여전히 소유자 | — |
| 토큰 sessionStorage | 서버 모드 전용. PC 모드는 설치 토큰을 localStorage에 둔다(XSS면 읽힘). **CSP 이식 완료(2026-11-11)**: 화면은 `next.config.ts` headers가 nginx와 같은 CSP(외부 fetch·스크립트·폼 전송 차단)·`Referrer-Policy`, API 응답은 앱이 직접 `sandbox` CSP(Next 프록시는 rewrite 응답에 headers()를 적용하지 않음). TC-197 | 더 강하게: 요청별 nonce + `'strict-dynamic'`(동적 렌더링 필요) |
| PC 모드 같은 사용자 접근 | 설치 토큰(BUG-46)으로 다른 계정·사이트는 막힘. **같은 Windows 계정**의 다른 프로그램은 설정 파일을 읽을 수 있어 막을 수 없음(같은 계정 악성코드는 범위 밖) | 공용 계정·공용 PC 설치 금지 안내 |
| PC 설치본 PostgreSQL 미고정(Track 7) | `build.ps1`이 러너 이미지의 PostgreSQL을 복사 — 버전·OpenSSL DLL이 이미지에 따라 바뀜(Node는 해시 고정). 이 세션은 EDB 다운로드가 막혀 해시를 못 구함 | EDB 바이너리 zip을 SHA-256 고정으로 받기 |
| 첫 설치본 무서명(Track 7) | `SHA256SUMS.txt`가 설치본과 같은 경로로 전달돼 손상만 검출. 설치본의 공개키는 전달 경로를 믿는 셈 | 공개키 지문·설치본 해시를 별도 경로(사내 공지)로 공유, 또는 Authenticode 서명 |
| ~~PC 모드 DB 단일 역할(Track 7)~~ | **해소(2026-11-11)**: 시작할 때마다 `backend.cli app-role`로 `axcad_app` 역할·권한을 소유자로 (재)설정하고(설치·마이그레이션·예전 백업 복구 모두 대응), API는 그 역할로만 접속(소유자 비밀번호 `PGPASSWORD` 미전달), 웹 서버는 DB 정보 없음. 예전 설치본은 첫 시작 때 `axcad.env`에 `APP_DB_PASSWORD`가 추가됨(`installer/windows/common.ps1`). TC-201 | — |
| 견적서 발행 기록 없음(Track 7) | 결재 제거로 견적서를 매번 새로 만들고 저장하지 않음 → 고객에게 보낸 판본 기록이 없음, 출력 후에도 조정 가능 | 필요 시 출력본을 `quote_reports`에 저장(발행 대장) |
| 서버 모드 초안 내보내기(Track 7) | 결재 제거로 서버 모드에서도 VIEWER 포함 구성원이 DXF·STEP 내보내기 가능(PC 모드는 관리자 1명) | 서버 재도입 시 `need(user, …)` 검토 |
| 설치 스크립트 소소한 항목(Track 7) | 바로가기 `-ExecutionPolicy Bypass`, `powershell.exe` 등 일부 이름 호출, 사용자 지정 `-Dest`의 폴더 권한, 포트 선점 프로그램이 상태 확인에 응답 가능, API `/docs` 노출(127.0.0.1), `cli local-user`가 기존 `local` 계정 상태 미확인, USB 백업 암호화 없음 | 같은 계정 범위·사용자 안내(BitLocker To Go)로 수용 |
| 감사 귀속 위조 | 앱 역할이 `app.user_id` 설정·`audit_logs` INSERT 가능 → 앱이 침해되면 작성자 위조 가능(앱 코드 신뢰 모델로 수용) | `fn_audit_log` SECURITY DEFINER + 앱의 `audit_logs` INSERT 회수 |
| COPY 개정본의 원천이 구 리비전 | `SOURCE_OUTDATED`는 WARN 유지 | 정책 결정 시 ERROR로 |
| 조정 취소 사유 없음 | 공통 규칙 유지 | — |
| Undo 무변경 비교 비용(Track 4) | 커밋마다 엔티티 목록을 비교(같은 객체는 즉시 통과, 바뀐 것만 형상 JSON 비교) | 초대형 도면에서 느려지면 변경 핸들만 비교 |
| 수량산출 캐시 증가(Track 6) | (리비전, 기존 리비전) 쌍마다 캐시 파일·워커 실행. 1회 비용은 실 이름 예산·슬롯으로 묶였고 리비전은 구성원 DESIGNER만 만듦 | 커지면 리비전별 측정 캐시 + 비교는 부모 프로세스에서 |
| DWG 변환기 격리 나머지(Track 8, BUG-48) | 프로세스 트리 종료·폴더 크기 감시·Linux 파일/메모리 제한은 적용. **Windows는 메모리 제한 없음**(Job Object 미적용), 변환기가 DWG 안의 외부 참조·네트워크 경로(UNC)를 따라가는지 미확인, ~~비정상 종료로 남은 `axcad-dwg-*` 임시 폴더~~ **API 시작 때 삭제(2026-11-11, 이 계정 소유·링크 아님·변환 최대 시간보다 오래된 것만, TC-201)** | 변환기 아웃바운드 방화벽 차단 규칙, 필요 시 Job Object·시작 시 정리 |
| 해치 패턴 계산 비용(Track 8, BUG-48 Low) | 꼭짓점 많은 경계 × 아주 작은 패턴 축척은 30초 워커 제한·슬롯으로만 묶임(출력은 해치당 2만 선·전체 100만 점 상한) | 경계 상자로 선 개수를 미리 추정해 일찍 경계만 표시 |
| 새 블록 정의의 잠긴 레이어(Track 8, Low) | 블록 정의(`blocks`) 안 엔티티는 잠긴 레이어에도 놓일 수 있음. 레이어 잠금은 실수 방지용(DESIGNER는 언제든 해제 가능)이라 수용 | — |
| 도면 생성 중 DB 연결 점유(Track 8 P3, BUG-50 Low) | `POST /drawing`은 문서 행 잠금(같은 문서 동시 생성 직렬화)을 쥔 채 커널 슬롯 대기(≤120초)와 투상(≤120초)을 한다 → 동시 요청이 몰리면 DB 연결 풀이 줄어듦. PC 모드(사용자 1명)에서는 영향 없음 | 서버 재도입 시 잠금 대신 문서별 메모리 잠금 + 커밋 후 커널 실행 |
| 공사 견적 정식본의 원가 내역(Track 6) | 정식본에도 공사원가계산서·내역서(일반관리비·이윤·간접비·단가)가 붙음 — 국내 공사 내역서 관행 | **사용자 확인 필요**: "정식본에 내부 원가 없음" 원칙과 다름. 숨기려면 정식본에서 별첨 A·B 제외 |

의도적 단순화는 코드의 `ponytail:` 주석 43곳에 있다(`/ponytail-debt`로 목록화 가능).

## 7. 알려진 함정

- OCCT 8: `_s` 접미사 불일치, IGES 정적 파라미터는 `IGESControl_Controller.Init_s()` 이후에만 유효, IGES `ReadStream` 실패 → 저장 파일 `ReadFile` (MEMORY.md ADR-06).
- `ezdxf.new()` 기본 단위는 **m**(`$INSUNITS=6`) → 테스트 도면에서 mm를 의도하면 `units=ezdxf.units.MM`. 안 그러면 1000배 큰 도형으로 파싱됨(성능 측정에서 겪음).
- vitest는 `@/` 별칭·JSX 미설정 → 테스트 대상 로직은 `src/lib/*.ts`, 상대 경로 import. E2E 파일은 `*.e2e.ts`(vitest가 집어가지 않게).
- Playwright `browser.newContext()`는 config의 `baseURL`을 물려받지 않음 → 직접 넘김. `import.meta` 쓰면 ESM 취급되어 로더 오류 → `__dirname`.
- SQLAlchemy: 이미 로드된 행은 `with_for_update()`로 다시 읽지 않음 → 잠금 조회는 `populate_existing`(`_locked_quote`).
- 견적 헤더 상태는 트리거가 전이를 제한한다 — 테스트에서 SQL로 확정 상태를 만들 땐 DRAFT → IN_REVIEW → CONFIRMED 두 단계.
- 마이그레이션 downgrade는 `IF EXISTS`(구버전 DB 대비). conftest는 downgrade 전에 features·quote_headers를 비운다.
- API는 금액을 문자열로 반환 → 비교 전 `Decimal(str(x))`.
- `str.replace` 일괄 치환이 같은 문장을 가진 다른 모델/함수까지 바꾼 적 있음 → 치환 후 diff 확인.
- API는 모든 POST에 `Content-Length`를 요구 → 본문 없는 POST는 `curl -d ""`(아니면 411).
- 기준정보 "현재 버전"은 **오늘 적용 중인** ACTIVE 버전 → 테스트용 버전의 `effective_from`은 오늘 날짜.
- PostgreSQL 16: CREATEROLE 사용자는 `NOSUPERUSER` 같은 속성을 명시조차 못 함(기본값이 이미 안전) → 생성 후 속성을 조회해 검증.
- nginx: location에 `add_header`가 하나라도 있으면 server 레벨 헤더가 사라짐 → 공통 헤더는 `headers.inc`를 location마다 include. upstream은 `resolver` + 변수로(재생성된 컨테이너 IP 추적).
- ezdxf(Track 8 P1): 대칭(음수 축척) 블록 참조의 속성 위치를 `transform()`·`add_auto_attribs()`가 잘못 놓음 → `writer._place`가 직접 배치. `Matrix44.inverse()`는 제자리 변경(None 반환). LEADER는 `normal_vector`(`extrusion` 없음). `add_cad_spline_control_frame()`은 통과점을 저장하지 않음. 새 문서의 `EZDXF` 치수 스타일은 m 기준 → `Standard` + 재정의.
- 블록 확장 엔티티는 조각마다 부모 핸들 공유 → 편집 정의(`geom`)는 첫 조각에만, 조각 `type`은 그대로(형상 유형은 `geom.type`). 렌더 데이터 형식(`RENDER_FORMAT`)을 올리면 이전 리비전은 처음 볼 때 다시 해석된다.
- 클라우드 컨테이너가 재시작되면 Postgres·개발 서버가 멈춘다 → `service postgresql start`, API·웹 재기동. 코드를 바꾼 뒤 API를 다시 띄울 때 옛 uvicorn이 포트를 쥐고 있으면 새 프로세스가 바로 종료된다(`pgrep -af uvicorn`으로 확인).
- OCP(Track 8 P2): `OCP.GCPnt` 모듈이 없음 → 모서리 길이는 `BRepGProp.LinearProperties_s`. `resolve()`에 넘기는 몸체는 같은 `TopoDS_Shape` 객체여야 함(`box()`를 두 번 만들면 다른 모서리라 `FindFromKey` 예외).
- 저장소에 prettier 설정이 없다(손으로 맞춘 긴 줄) → 기존 파일에 prettier를 돌리면 수천 줄이 바뀐다. 새 파일만 필요하면 `--print-width 240`.
- ezdxf MULTILEADER(Track 8 P3): `MultiLeaderBuilder.build(insert=Vec2(...))`만 받음(튜플이면 AssertionError), 빌더가 도그레그 8mm·문자 위치를 스타일로 정함 → 편집용은 빌드 후 `context`(leader 꼭짓점·`last_leader_point`·`mtext.insert`)를 직접 쓰고 `has_dogleg` 재정의 플래그를 켬. `dxf.char_height` 속성은 없음(`context.char_height`). R12 문서에는 만들 수 없음.
- paper space 한계: ezdxf `page_setup(margins=...)`는 `limmin`을 −여백으로 둔다(용지 왼쪽 아래 = −여백) → 시트 PDF는 `paper.min`을 원점으로 옮긴다.
- 렌더 데이터에 필드를 더하면 `RENDER_FORMAT`을 올린다(P3에서 7: `drawing` 설정·편집 가능한 MULTILEADER). 도면 재생성은 DXF를 다시 읽지 않고 이 저장 데이터의 `drawing`을 검증해 쓴다.
- FreeCAD 파일 판독(`tests/freecad_examples.py`): Pad는 스케치 법선 방향, Pocket은 반대 방향, `Reversed`가 둘 다 뒤집음. Pocket "관통+대칭"은 AX-CAD 대칭 길이(몸체보다 길게)로 옮김.
- 샌드박스 네트워크: Docker Hub 429 → `mirror.gcr.io`, ghcr 블롭·Debian 저장소 차단, 프록시는 127.0.0.1(빌드 시 `--network=host`).
- 설치본 빌드 폴더(Track 8 P5, BUG-53): `build.ps1`의 작업 폴더는 `dist\stage`로 **고정**한다. pip가 `Scripts\*.exe` 14개와 `RECORD` 10개에 `python.exe` 절대 경로를 새기므로 폴더 이름에 버전이 있으면 릴리스마다 python 컴포넌트 id가 달라 작은 패치가 거부된다. 이 이전에 만든 설치본은 패치를 받을 수 없어 재설치해야 한다. CI windows 잡은 설치본을 복사해 패치를 만들기 때문에 이 문제를 잡지 못한다(서로 다른 빌드 간 id 비교 테스트는 아직 없음).
- 패치 적용 전 점검(사용자 PC): 설치본 `app\components.json`의 `components.python.id`와 패치 `manifest.json`의 `requires.python`이 같아야 한다. UPDATE 등급은 런타임 id가 바뀌는 패치(full patch 포함)를 거부하므로 "apply the full patch" 메시지는 UPDATE에서는 해결책이 아니다.
- Next.js 15.5(Track 8 P5, BUG-54): `/api` 재작성 프록시는 요청 본문을 기본 10MB까지만 중계한다(초과 시 `Request body exceeded 10MB` + `ECONNRESET`). 한도 옵션 `middlewareClientMaxBodySize`는 `experimental` 아래에 있어야 하며 최상위에 두면 조용히 무시된다(현재 1gb). 로컬에서 확인하려면 `NEXT_OUTPUT=standalone`으로 빌드해 본문 바이트를 세는 스텁 API 앞에서 큰 POST를 보낸다. 시험 서버는 프로세스 이름이 `next-server`라 `ps … | grep server.js`로는 안 보이니 PID로 종료한다.
- GitHub 연결(클라우드 세션): Actions 실행 권한이 없다(`workflow_dispatch` 403). 릴리스는 사용자가 Actions 탭에서 실행한다. `Windows release`의 서명 잡은 `refs/heads/main`에서만 돌고(`if:`), `release` 환경(승인자·main 전용)을 쓴다. 아티팩트: 서명본(`AX-CAD-<v>-windows`) 30일, 서명 전 `bundle` 1일.
- **CI 화면의 "#번호"는 실행 번호**(run number)다. PR 번호와 다르다(2026-11-13: "CI … #251"은 PR #77의 실행 251). 구독·조회 전에 `actions_list`의 `pull_requests` 필드로 PR 번호를 확인한다.
- OCP 캐스트: `TopoDS.Face(x)`·`TopoDS.Wire(x)`(OCCT 8은 네임스페이스라 `_s` 없음). `Bnd_Box.Get()`은 파이썬으로 반환값 변환 실패 → `SetGap(0)` 후 `CornerMin()/CornerMax()`. `measure()` 키는 `volume_mm3`·`surface_area_mm2`.
- 판금 전개면 컷(S3b): 접힌 판으로 옮길 때 `unfold_with_map`의 `fixed`가 `flat()`과 같아야(베이스 아랫면 고정) 화면 전개도 좌표와 일치한다. 성형된 몸체는 전개하지 않는다(`sheet_job`이 성형 전 몸체로 전개도를 만든다).
- 공정 기본 규칙(`machining.PROCESS_RULES`)을 하나 늘리면 G1 템플릿 `2_공정` 예시 행이 밀려 `test_g1.py`의 행 번호 기대값이 바뀐다.
- 로컬 테스트 DB: 컨테이너의 Postgres 16을 `postgres` 홈 아래 데이터 폴더(`/var/lib/postgresql/axcad_pg`, 포트 55432, `trust` 인증)로 띄우면 DB 테스트가 돈다. 단 `trust`라 `test_db_roles`(잘못된 비밀번호 거부)는 실패하므로 제외하고, 같은 DB에 pytest 두 개를 동시에 돌리지 않는다(스키마 경합). `JWT_SECRET`은 셸에서 임의 생성값.
- 프로젝트 훅이 `rm -rf`를 사람 승인 없이 막는다 — 정리 명령에 넣지 않는다.
- 곡면 S8(OCP): 이 OCP 빌드에는 `TopTools_IndexedDataMapOfShapeListOfShape`·`TopExp.MapShapesAndAncestors_s`가 없다 → 모서리-면 인접은 면별 `TopExp_Explorer` + `IsSame()`으로 직접 만든다. `BRep_Tool.Surface_s`·`BRepAdaptor_Surface`에는 `TopoDS.Face()` 캐스트 필요. OCCT 곡률 부호는 볼록면이 **음수**(원통 R=10: k_min=−0.1, k_max=0) → 테스트는 `abs()`로 비교.
- CI backend 잡은 `ruff check`뿐 아니라 **`ruff format --check`와 `mypy`**도 돈다(2026-11-13 S6~S8 푸시 후 두 번 실패). 새 `*Params`를 만들면 `PARAMS` 사전뿐 아니라 `Params` 유니온에도 넣어야 mypy가 통과한다.
