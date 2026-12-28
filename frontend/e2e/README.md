# E2E Suites

Runs against a live stack; each test creates its own users, project and document (names end with a run
suffix). `tc82.e2e.ts` needs an ACTIVE master data version **in effect today**.

| File | Coverage |
|---|---|
| `tc82.e2e.ts` | Quote create → adjust → validate → official PDF download (Track 7) |
| `model3d.sheet.e2e.ts` | 3D modeler: Sheet Metal base/flange, flat pattern DXF download, UI Phase 3 `InlinePanel` & `FeatureTimeline` |
| `flow.e2e.ts` | New drawing form (codes, retry), unsaved-edit guard, save before quote, 재산출 chain, 확정 |
| `viewer.ui.e2e.ts` | 2D viewer: UI Phase 3 `DynamicInput` (`F12`), AI Copilot rule-based check, BOM navigation |
| `playbook03.e2e.ts` | Playbook-03 on the real screens: house plan batch extrude by layer with door/window cuts → drawing as the next revision; spur gear with its mating gear → natural frequencies → mode shape view |
| `playbook04.e2e.ts` | Playbook-04 on the real screens: plan image attached from the toolbar (auto trace off) and scaled in the underlay panel → WALL and ROOM tools → saved revision read back (room name, area text, underlay scale); and the 1:100 office PDF at scale 100 → Fit shows the page → PDFIMPORT 79 objects → 회의실 on ROOM |
| `playbook.nav.e2e.ts` | Playbooks page side menu: Playbook-01~04, chapter jump, chapter being read marked, a case anchor (`#T-4`) opens its playbook, folded menu on a phone; progress: a case checklist ticked → status on the case, the chapter flow, the board and the menu, kept with the account (a second browser context sees the same ticks), reset per playbook |
| `project.delete.e2e.ts` | Projects screen: ADMIN ticks projects, 선택 삭제 (they leave the list and their screens), 상태 '삭제됨' lists them, 복구 brings one back |
| `surface.e2e.ts` | 3D modeler: Surface boundary create + curvature/continuity/draft/zebra analysis |
| `rust_pipeline.e2e.ts` | Lazy routers (`routes_cam`, `routes_construction_sim`, `routes_constraint2d`) + Rust CAM post (`FANUC_MILL`/`SIEMENS_840D`/`HEIDENHAIN_TNC`/`GENERIC_LASER`) + `verify-gcode` (valid fast-path & OOB Python fallback) |

CI runs all `*.e2e.ts` on every PR in the `deploy` job against the docker compose stack (through the nginx proxy),
with a CLI-created admin, the fake bundle `fixtures/master.json` and `E2E_REQUIRE=1` (a missing
prerequisite fails instead of skipping).

```bash
# API with a non-sample supplier file, otherwise the official PDF is refused (409)
AXCAD_SUPPLIER_FILE=frontend/e2e/fixtures/supplier.json uv run uvicorn backend.api.main:app --port 8000
pnpm --dir frontend dev
# admin account of that environment
E2E_ADMIN_LOGIN=<admin> E2E_ADMIN_PASSWORD_FILE=<file> pnpm --dir frontend e2e
```

For Antigravity isolated ports (`8200` / `3200`):

```powershell
.\tools\agent-dev.ps1 -Agent antigravity
$env:E2E_BASE_URL = "http://localhost:3200"
pnpm --dir frontend e2e
```
