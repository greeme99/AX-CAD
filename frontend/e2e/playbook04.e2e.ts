// E2E: Playbook-04 on the real screens. T-1/T-2: the plan image goes under a blank drawing through the
// toolbar's '밑그림 부착' and is scaled in the underlay panel; T-4/T-5: the WALL tool draws a wall run
// from its centre line and the ROOM tool closes a room and writes its name and area; then the drawing
// is saved and read back from the server. T-7~T-9: the 1:100 office PDF goes in at scale 100, Fit shows the
// whole page, its vectors become objects (PDFIMPORT) and a room is traced on ROOM.
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { ADMIN, ADMIN_PW, apiCall, apiToken, need, uiLogin, watchCsp } from "./helpers";

const run = Date.now().toString(36);
const IMAGE = join(__dirname, "..", "..", "docs", "samples", "AXCAD_Sample_House_Plan_Image.jpg");
const OFFICE_PDF = join(__dirname, "..", "..", "docs", "samples", "AXCAD_Sample_Office_Plan.pdf");

type Ent = { type: string; layer: string; text?: { value: string }; underlay?: { scale: number; name?: string } };

test("Playbook-04: plan image as an underlay, scaled, then walls and a room traced over it", async ({ browser, request, baseURL }) => {
  test.setTimeout(240_000);
  need(!!ADMIN_PW, "set E2E_ADMIN_PASSWORD or E2E_ADMIN_PASSWORD_FILE");
  const admin = await apiToken(request, ADMIN, ADMIN_PW);
  const pw = `E2e-${randomUUID()}`;
  const loginId = `des-trace-${run}`;
  const designer = await apiCall(request, admin, "POST", "/api/users", { login_id: loginId, user_name: `설계-trace-${run}`, password: pw, roles: ["DESIGNER"] });
  const project = await apiCall(request, admin, "POST", "/api/projects", { project_code: `E2E-TRACE-${run}`, project_name: `Playbook-04 ${run}`, customer_name: "E2E 고객(주)" });
  await apiCall(request, admin, "POST", `/api/projects/${project.project_id}/members`, { user_id: designer.user_id });
  const doc = await apiCall(request, admin, "POST", `/api/projects/${project.project_id}/documents`, { doc_no: `PB4-${run}`, doc_type: "DRAWING", title: "E2E 단층 주택 따라 그리기" });
  const docId = doc.document_id as number;
  const blank = await apiCall(request, admin, "POST", `/api/documents/${docId}/blank`, { sheet: "A3", portrait: false, template: "BLANK_KS" });
  const revisions = async () => (await apiCall(request, admin, "GET", `/api/documents/${docId}/revisions`)).items.length as number;

  const ctx = await browser.newContext({ baseURL, viewport: { width: 1440, height: 1000 } });
  const page = await ctx.newPage();
  const blocked = watchCsp(page);
  await uiLogin(page, loginId, pw);
  await page.goto(`/viewer/${blank.revision_id}?doc=${docId}`);
  const cmd = page.getByLabel("명령 입력");
  await expect(cmd).toBeVisible();

  // T-1: attach the image from the toolbar, without the automatic outline trace
  await page.getByRole("button", { name: "밑그림 부착" }).click();
  const dlg = page.getByRole("dialog", { name: "PDF / DWFx / 이미지 부착 (PDFATTACH · IMAGEATTACH)" });
  await expect(dlg).toBeVisible();
  await dlg.getByLabel("새 파일 올리기").setInputFiles(IMAGE);
  const auto = dlg.getByLabel("부착 직후 자동으로 외곽선 따라그리기 실행");
  await expect(auto).toBeChecked({ timeout: 30_000 }); // an image turns it on
  await auto.uncheck();
  await dlg.getByRole("button", { name: "부착", exact: true }).click();
  await expect(dlg).toBeHidden();

  // T-2: the inferred scale (25 mm per pixel at 150 dpi) in the underlay panel
  const panel = page.getByRole("complementary", { name: "언더레이 속성" });
  await expect(panel).toBeVisible();
  const scale = panel.getByLabel("축척", { exact: true });
  await scale.fill("147.6");
  await scale.press("Enter");
  await expect(scale).toHaveValue("147.6");
  await page.keyboard.press("Escape");

  // T-4: a 200 mm wall run from its centre line; T-5: a room from its inner faces, then its name
  const enter = async (...lines: string[]) => {
    for (const s of lines) {
      await cmd.fill(s);
      await cmd.press("Enter");
    }
  };
  await enter("WA", "200", "0,0", "3900,0", "3900,2900", "");
  await enter("RM", "100,100", "3800,100", "3800,2800", "100,2800", "C");
  await expect(page.getByText("실 이름 입력 후 Enter")).toBeVisible();
  await enter("방1");

  await page.getByRole("button", { name: "저장 (Ctrl+S)" }).click();
  await expect.poll(revisions, { timeout: 30_000 }).toBe(2);
  const cur = (await apiCall(request, admin, "GET", `/api/documents/${docId}`)).current_revision_id as string;
  const ents = (await apiCall(request, admin, "GET", `/api/revisions/${cur}/render`)).entities as Ent[];
  const texts = ents.filter((e) => e.type === "TEXT").map((e) => e.text?.value);
  expect(texts).toEqual(expect.arrayContaining(["방1", "A = 9.99 m²"]));
  const ul = ents.find((e) => e.type === "UNDERLAY");
  expect(ul?.underlay?.scale).toBeCloseTo(147.6, 3);
  expect(ents.filter((e) => e.type === "LWPOLYLINE").length).toBeGreaterThanOrEqual(2); // wall outline + room outline

  expect(blocked, "CSP violations").toEqual([]);
  await ctx.close();
});

test("Playbook-04: a 1:100 vector PDF at scale 100, imported as objects, a room traced on ROOM", async ({ browser, request, baseURL }) => {
  test.setTimeout(240_000);
  need(!!ADMIN_PW, "set E2E_ADMIN_PASSWORD or E2E_ADMIN_PASSWORD_FILE");
  const admin = await apiToken(request, ADMIN, ADMIN_PW);
  const pw = `E2e-${randomUUID()}`;
  const loginId = `des-tpdf-${run}`;
  const designer = await apiCall(request, admin, "POST", "/api/users", { login_id: loginId, user_name: `설계-tpdf-${run}`, password: pw, roles: ["DESIGNER"] });
  const project = await apiCall(request, admin, "POST", "/api/projects", { project_code: `E2E-TPDF-${run}`, project_name: `Playbook-04 PDF ${run}`, customer_name: "E2E 고객(주)" });
  await apiCall(request, admin, "POST", `/api/projects/${project.project_id}/members`, { user_id: designer.user_id });
  const doc = await apiCall(request, admin, "POST", `/api/projects/${project.project_id}/documents`, { doc_no: `PB4P-${run}`, doc_type: "DRAWING", title: "E2E 사무실 PDF 따라 그리기" });
  const docId = doc.document_id as number;
  const blank = await apiCall(request, admin, "POST", `/api/documents/${docId}/blank`, { sheet: "A3", portrait: false, template: "BLANK_KS" });
  const revisions = async () => (await apiCall(request, admin, "GET", `/api/documents/${docId}/revisions`)).items.length as number;

  const ctx = await browser.newContext({ baseURL, viewport: { width: 1440, height: 1000 } });
  const page = await ctx.newPage();
  const blocked = watchCsp(page);
  await uiLogin(page, loginId, pw);
  await page.goto(`/viewer/${blank.revision_id}?doc=${docId}`);
  const cmd = page.getByLabel("명령 입력");
  await expect(cmd).toBeVisible();

  // T-7: attach with the plan's origin on 0,0, then scale 100
  await page.getByRole("button", { name: "밑그림 부착" }).click();
  const dlg = page.getByRole("dialog", { name: "PDF / DWFx / 이미지 부착 (PDFATTACH · IMAGEATTACH)" });
  await dlg.getByLabel("새 파일 올리기").setInputFiles(OFFICE_PDF);
  await expect(dlg.getByRole("button", { name: "부착", exact: true })).toBeEnabled({ timeout: 30_000 });
  await dlg.getByLabel("삽입 X", { exact: true }).fill("-9500");
  await dlg.getByLabel("삽입 Y", { exact: true }).fill("-7500");
  await dlg.getByRole("button", { name: "부착", exact: true }).click();
  await expect(dlg).toBeHidden();
  const panel = page.getByRole("complementary", { name: "언더레이 속성" });
  await expect(panel.getByText("297.0 × 210.0 mm")).toBeVisible();
  await expect(panel.getByText("선 65 · 원/호 5 · 문자 9")).toBeVisible({ timeout: 30_000 });
  const scale = panel.getByLabel("축척", { exact: true });
  await scale.fill("100");
  await scale.press("Enter");
  await expect(scale).toHaveValue("100");

  // Fit covers the attached page, not just the empty A3 sheet (zoom drops to a few per cent)
  await page.getByRole("button", { name: "Fit (F)" }).click();
  const zoom = async () => Number((await page.getByText(/^줌 \d+%$/).textContent())!.replace(/\D/g, ""));
  await expect.poll(zoom).toBeLessThan(20);

  // T-8: PDFIMPORT
  await panel.getByRole("button", { name: "객체로 가져오기…" }).click();
  const imp = page.getByRole("dialog", { name: "객체로 가져오기 (PDFIMPORT)" });
  await expect(imp.getByText("객체 79개를 만듭니다")).toBeVisible();
  await expect(imp.getByText(/선 41 · 폴리라인 24 .* 호 5 · 문자 9/)).toBeVisible();
  await imp.getByRole("button", { name: "가져오기", exact: true }).click();
  await expect(page.getByText("객체 79개를 PDF-IMPORT 레이어로 가져왔습니다")).toBeVisible();

  // T-9: a ROOM layer, then 회의실 from its inner faces
  await page.getByLabel("새 레이어 이름").fill("ROOM");
  await page.getByRole("complementary", { name: "레이어" }).getByRole("button", { name: "추가" }).click();
  await page.getByLabel("작도 레이어").selectOption("ROOM");
  const enter = async (...lines: string[]) => {
    for (const s of lines) {
      await cmd.fill(s);
      await cmd.press("Enter");
    }
  };
  await enter("RM", "100,100", "3550,100", "3550,3550", "100,3550", "C");
  await expect(page.getByText("실 이름 입력 후 Enter")).toBeVisible();
  await enter("회의실");

  await page.getByRole("button", { name: "저장 (Ctrl+S)" }).click();
  await expect.poll(revisions, { timeout: 30_000 }).toBe(2);
  const cur = (await apiCall(request, admin, "GET", `/api/documents/${docId}`)).current_revision_id as string;
  const ents = (await apiCall(request, admin, "GET", `/api/revisions/${cur}/render`)).entities as Ent[];
  expect(ents.filter((e) => e.layer === "PDF-IMPORT").length).toBe(79);
  const room = ents.filter((e) => e.layer === "ROOM" && e.type === "TEXT").map((e) => e.text?.value);
  expect(room).toEqual(expect.arrayContaining(["회의실", "A = 11.90 m²"]));
  expect(ents.find((e) => e.type === "UNDERLAY")?.underlay?.scale).toBeCloseTo(100, 6);

  expect(blocked, "CSP violations").toEqual([]);
  await ctx.close();
});
