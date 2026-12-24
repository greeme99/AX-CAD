# DXF 하이브리드 Rust 병목 치환 실험 및 A/B 벤치마크 계획

- 브랜치: `feat/antigravity-dxf-rust-bench`
- 방식: **A안 (하이브리드 병목 치환)** — 기존 `ezdxf` 경로를 100% 보존하고, 병목 구간(대용량 ASCII DXF 파싱·flattening·render payload 직렬화)만 독립 Rust 크레이트(`crates/axcad-dxf-fast`)로 가속
- 제약 준수: **공유 배포·민감 파일 무수정** (`pyproject.toml`, `uv.lock`, `deploy/**`, `installer/**`, `.github/workflows/**`, `backend/db/migrations/**` 변경 0건)

---

## 1. 4가지 배포 리스크 완화 전략 매핑

| 배포 리스크 | 완화 설계 (본 실험 적용) | 향후 정식 통합 시 지점 |
|---|---|---|
| **1. Windows 패치·`--require-hashes` 충돌** | `crates/axcad-dxf-fast`를 기존 `pyproject.toml`/`uv.lock`에서 완전 분리. Python 브리지(`core/dxf/fast_bridge.py`)는 `try` 로딩 + Pure Python(`ezdxf`) 자동 fallback 제공 | 릴리스 승인 시 최초 1회 `full-patch.zip` 배포 또는 사전 빌드 `.pyd` 해시 고정 |
| **2. Python 3.12(Windows) / 3.13(Linux) ABI 불일치** | Python 버전 종속 PyO3 wheel 대신 **안정 C ABI(`extern "C"`, `cdylib`)** 사용 → Python 3.11~3.14 단일 바이너리로 호환 (`abi3` 이상 수준) | `release-windows.yml` / `api.Dockerfile`에서 동일 소스 1회 빌드 |
| **3. Docker / Render / 폐쇄망(`crates.io` 차단)** | **외부 크레이트 의존성 0개(`std` only)** → 오프라인/폐쇄망 빌드 가능, 컴파일 < 1초, `Cargo.lock` 공급망 리스크 최소 | `api.Dockerfile` multi-stage builder 추가(런타임은 `python:3.13-slim` 유지) |
| **4. Compose 운영 컨테이너(`read_only`, `mem_limit: 6g`)** | 순수 메모리 버퍼 입출력(파일시스템 쓰기 0건), 입력/포인트 상한(`MAX_FILE_BYTES=50MB`, `MAX_POINTS=1,000,000`) Rust 내부 동일 강제, 불필요한 스레드 생성 없음 | `mem_limit` 및 `RLIMIT_AS` 안전성 유지 |

---

## 2. Fast-Path 범위 및 정합성(Fallback) 계약

- **Rust Fast-Path 대상**:
  - ASCII DXF (R12~R2018+) 기본 2D 모델스페이스 도면
  - 헤더: `$INSUNITS`, `$CLAYER`, `$LTSCALE`, `$LIMMIN`, `$LIMMAX`
  - 테이블: `LAYER` (이름, 색상 ACI/True Color, 라인타입, 선가중치, off/frozen/locked)
  - 엔티티: `LINE`, `CIRCLE`, `ARC`, `POINT`, `LWPOLYLINE` (bulge 포함)
  - 출력: `core/dxf/reader.py`의 `RENDER_FORMAT=12` JSON 스키마 호환 payload (UTF-8 JSON 바이트)
- **자동 Fallback (`ezdxf`) 대상**:
  - `AXCAD_DXF_ENGINE=python` 지정 시
  - 바이너리 DXF (`AutoCAD Binary DXF`)
  - Fast-Path 미지원 섹션/엔티티 포함 시 (`INSERT`, `DIMENSION`, `LEADER`, `MULTILEADER`, `HATCH`, `SPLINE`, `ELLIPSE`, `TEXT`, `MTEXT`, `POLYLINE`, `XDATA`, `EXTDICT`, PaperSpace 엔티티/뷰포트 등)
  - 라이브러리 미빌드 또는 로딩 실패 시
  - 제한 초과/비유한 좌표/오류 발생 시 → 안전하게 `ezdxf` 또는 `DxfError`로 위임
- **킬스위치**: `AXCAD_DXF_ENGINE=auto|python|rust` (`auto` 기본)

---

## 3. A/B 벤치마크 계획

- 스크립트: `tools/bench_dxf_rust.py`
- 테스트 케이스 (합성 DXF, 기밀 도면 미사용):
  1. **소형 (기본 회귀)**: 200 엔티티 (`LINE`, `CIRCLE`, `ARC`, `LWPOLYLINE`)
  2. **중형 (~1~2 MB)**: 20,000 엔티티 (다수의 구멍 `CIRCLE` + `ARC` + `LINE`)
  3. **대형 (~10 MB, NFR-02 대상)**: 120,000+ 엔티티 (NFR-02의 10 MB 구멍/호 다수 DXF 모사)
- 측정 지표:
  - Wall-clock 파싱 시간 (median / min / max, 3회 반복 — 대형은 2회)
  - Speedup 배수 (`ezdxf` 시간 / `rust` 시간)
  - 출력 정합성: `summary.entity_count`, `summary.layer_count`, `extents` (오차 ≤ `1e-3` mm), `units`, `format`, `layers` 개수 일치 검증
- 통과 기준 (Go/No-Go):
  - 정합성 불일치 0건
  - 10 MB급 DXF 기준 **5배 이상 속도 향상** 확인 시 2단계(SPLINE/TEXT/INSERT/HATCH 확장 및 배포 파일 통합 승인 요청) 진행
