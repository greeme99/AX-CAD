// E2E: Playbook-03 on the real screens (12/23 follow-up "실제 화면 E2E 점검").
// D-1/D-3: two-storey house plan -> layer-by-layer batch extrude with door/window cuts -> drawing as
// the next revision. G-1/G-2/E: spur gear with its mating gear -> natural frequencies -> mode shape view.
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type APIRequestContext } from "@playwright/test";
import { ADMIN, ADMIN_PW, apiCall, apiToken, need, uiLogin, watchCsp } from "./helpers";

const run = Date.now().toString(36);
const SAMPLES = join(__dirname, "..", "..", "docs", "samples");

type Feat = { feature_id: number; feature_type: string; params: Record<string, unknown>; status: string; visible: boolean; metrics: Record<string, unknown> | null };

async function setup(request: APIRequestContext, tag: string, title: string) {
  need(!!ADMIN_PW, "set E2E_ADMIN_PASSWORD or E2E_ADMIN_PASSWORD_FILE");
  const admin = await apiToken(request, ADMIN, ADMIN_PW);
  const pw = `E2e-${randomUUID()}`;
  const loginId = `des-${tag}-${run}`;
  const designer = await apiCall(request, admin, "POST", "/api/users", { login_id: loginId, user_name: `설계-${tag}-${run}`, password: pw, roles: ["DESIGNER"] });
  const project = await apiCall(request, admin, "POST", "/api/projects", { project_code: `E2E-${tag.toUpperCase()}-${run}`, project_name: `Playbook-03 ${tag} ${run}`, customer_name: "E2E 고객(주)" });
  await apiCall(request, admin, "POST", `/api/projects/${project.project_id}/members`, { user_id: designer.user_id });
  const doc = await apiCall(request, admin, "POST", `/api/projects/${project.project_id}/documents`, { doc_no: `PB3-${tag}-${run}`, doc_type: "DRAWING", title });
  return { admin, loginId, pw, docId: doc.document_id as number };
}

const features = async (request: APIRequestContext, tok: string, docId: number) => (await apiCall(request, tok, "GET", `/api/documents/${docId}/features`)).items as Feat[];

test("Playbook-03 D-1/D-3: house plan batch extrude with openings, then drawing as the next revision", async ({ browser, request, baseURL }) => {
  test.setTimeout(300_000);
  const { admin, loginId, pw, docId } = await setup(request, "house", "E2E 2층 주택 평면도");
  const up = await request.post(`/api/documents/${docId}/dxf`, {
    headers: { Authorization: `Bearer ${admin}` },
    multipart: { file: { name: "AXCAD_Sample_House_2F.dxf", mimeType: "application/dxf", buffer: readFileSync(join(SAMPLES, "AXCAD_Sample_House_2F.dxf")) } },
  });
  expect(up.ok(), await up.text()).toBeTruthy();
  const revisionId = (await up.json()).data.revision_id as string;

  const ctx = await browser.newContext({ baseURL, viewport: { width: 1440, height: 1000 } });
  const page = await ctx.newPage();
  const blocked = watchCsp(page);
  await uiLogin(page, loginId, pw);
  await page.goto(`/model/${docId}?from_rev=${revisionId}&action=extrude`);

  const dlg = page.getByRole("dialog", { name: "2D 도면 → 3D Model 생성" });
  await expect(dlg).toBeVisible();
  await dlg.getByLabel(/레이어별 일괄 돌출/).check();
  const rows: [string, string, string][] = [
    ["1F-WALL", "3000", "0"],
    ["1F-DOOR", "2100", "0"],
    ["1F-WINDOW", "1200", "900"],
    ["2F-SLAB", "200", "3000"],
    ["BALCONY", "200", "3000"],
    ["2F-WALL", "2800", "3200"],
    ["2F-WINDOW", "1200", "4100"],
    ["ROOF", "200", "6000"],
  ];
  for (const [layer, distance, offset] of rows) {
    await dlg.getByLabel(`${layer} 거리`, { exact: true }).fill(distance);
    await dlg.getByLabel(`${layer} 시작 높이`, { exact: true }).fill(offset);
  }
  await dlg.getByLabel("1F-DOOR 연산", { exact: true }).selectOption("1F-WALL");
  await dlg.getByLabel("1F-WINDOW 연산", { exact: true }).selectOption("1F-WALL");
  await dlg.getByLabel("2F-WINDOW 연산", { exact: true }).selectOption("2F-WALL");
  await dlg.getByRole("button", { name: "생성" }).click();
  await expect(dlg).toBeHidden({ timeout: 180_000 });

  // five bodies; the walls lost the door (1.0 x 0.2 x 2.1 m) and the windows
  const shown = (await features(request, admin, docId)).filter((f) => f.visible && f.metrics);
  expect(shown.every((f) => f.status === "OK")).toBeTruthy();
  const m3 = shown.map((f) => Math.round(Number(f.metrics!.volume_mm3) / 1e6) / 1e3).sort((a, b) => a - b);
  expect(m3).toEqual([1.8, 12.8, 16.992, 19.2, 22.38]);

  // D-3: the plan is a hand-drafted revision, so the 3D drawing goes in as the next revision
  await page.getByRole("button", { name: "도면 만들기", exact: true }).click();
  const draw = page.getByRole("dialog", { name: "도면 만들기" });
  await expect(draw).toBeVisible();
  await draw.getByRole("button", { name: "도면 만들기", exact: true }).click();
  await draw.getByRole("button", { name: "다음 리비전으로 도면 만들기" }).click();
  await page.waitForURL(/\/viewer\//, { timeout: 120_000 });
  const revs = (await apiCall(request, admin, "GET", `/api/documents/${docId}/revisions`)).items as unknown[];
  expect(revs.length).toBe(2);

  expect(blocked, "CSP violations").toEqual([]);
  await ctx.close();
});

test("Playbook-03 G-1/G-2/E: spur gear with its mating gear, natural frequencies and mode shape view", async ({ browser, request, baseURL }) => {
  test.setTimeout(300_000);
  const { admin, loginId, pw, docId } = await setup(request, "gear", "E2E 평기어 m2 z20");

  const ctx = await browser.newContext({ baseURL, viewport: { width: 1440, height: 1000 } });
  const page = await ctx.newPage();
  const blocked = watchCsp(page);
  await uiLogin(page, loginId, pw);
  await page.goto(`/model/${docId}`);
  await expect(page.locator("canvas").first()).toBeVisible();

  await page.getByRole("button", { name: "원시 형상" }).click();
  const panel = page.locator("aside[role='dialog']");
  await expect(panel).toBeVisible();
  // the kind select's accessible name also carries its chosen option ("형상 상자"), so take it by place
  await panel.locator("select").first().selectOption("SPUR_GEAR");
  // defaults m2 z20 b10 bore r5; mate z40 at 1.5 kW, 1,500 rpm
  await expect(panel).toContainText("중심거리 60 mm");
  await expect(panel).toContainText("맞물림 주파수 500 Hz");
  await expect(panel).toContainText("112.32 MPa");
  await panel.getByLabel(/맞물릴 기어도 함께 만들기/).check();
  await panel.getByRole("button", { name: "생성" }).click();
  await expect(panel).toBeHidden({ timeout: 60_000 });

  const gears = (await features(request, admin, docId)).filter((f) => f.feature_type === "PRIMITIVE");
  expect(gears.length).toBe(2);
  expect(gears[1].params).toMatchObject({ kind: "SPUR_GEAR", teeth: 40, origin: [60, 0, 0], angle_deg: 4.5 });
  expect((gears[0].metrics!.gear as Record<string, unknown>).span_mm).toBe(15.321);

  // E: natural frequencies of the selected gear (the first one), then its mode shapes in 3D
  const caeBtn = page.getByRole("button", { name: "구조 해석", exact: true });
  await expect(caeBtn).toBeEnabled({ timeout: 60_000 });
  await caeBtn.click();
  const cae = page.getByRole("dialog", { name: /구조 해석 \(간이\)/ });
  await expect(cae).toBeVisible();
  await cae.getByRole("button", { name: /고유진동수/ }).click();
  await cae.getByRole("button", { name: "해석", exact: true }).click();
  await expect(cae.locator("section[aria-label='해석 결과']")).toContainText("Hz", { timeout: 180_000 });
  await cae.getByRole("button", { name: "3D에 진동 모양 표시" }).click();
  const modes = page.locator("section[aria-label='진동 모양 표시']");
  await expect(modes).toBeVisible();
  await expect(modes.getByRole("button", { name: /^1차 .* Hz$/ })).toBeVisible();
  await modes.getByRole("button", { name: /^2차 / }).click();
  await expect(modes.getByRole("button", { name: /^2차 / })).toHaveAttribute("aria-pressed", "true");

  expect(blocked, "CSP violations").toEqual([]);
  await ctx.close();
});
