// E2E: the drawing -> quote flow does not lose or skip unsaved work (I2, I3), a failed first sheet
// keeps the dialog open (I5), codes are checked in the form (I6), quotes are confirmed / recalculated (S3, S4).
import { expect, test, type Page } from "@playwright/test";
import { ADMIN, ADMIN_PW, apiCall, apiToken, need, uiLogin } from "./helpers";

const run = Date.now().toString(36);

async function drawLine(page: Page) {
  const cmd = page.getByLabel("명령 입력");
  for (const s of ["LINE", "0,0", "100,0", ""]) {
    await cmd.fill(s);
    await cmd.press("Enter");
  }
}

test("new drawing, unsaved edits and quote chain", async ({ page, request }) => {
  need(!!ADMIN_PW, "set E2E_ADMIN_PASSWORD or E2E_ADMIN_PASSWORD_FILE");
  const admin = await apiToken(request, ADMIN, ADMIN_PW);
  const project = await apiCall(request, admin, "POST", "/api/projects", { project_code: `E2E-FL-${run}`, project_name: `Flow ${run}` });
  await uiLogin(page, ADMIN, ADMIN_PW);
  await page.goto(`/projects/${project.project_id}`);

  // I6: a code the server refuses is stopped in the form
  await page.getByRole("button", { name: "새 도면", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "새 도면" });
  const no = dialog.locator("input[name=doc_no]");
  await no.fill("도면 1");
  expect(await no.evaluate((el: HTMLInputElement) => el.validity.patternMismatch)).toBe(true);

  // I5: the sheet fails once -> the reason stays on screen, and a retry goes on with the same document
  const docNo = `FL-${run}`;
  await no.fill(docNo);
  await dialog.locator("input[name=title]").fill("흐름 점검");
  await page.route("**/api/documents/*/blank", (r) => r.fulfill({ status: 503, json: { success: false, data: null, error: { code: "SERVER_BUSY", message: "busy" } } }), { times: 1 });
  await dialog.getByRole("button", { name: "생성" }).click();
  await expect(dialog.getByRole("alert")).toContainText(docNo);
  await dialog.getByRole("button", { name: "생성" }).click();
  await page.waitForURL(/\/viewer\/[0-9a-f]{32}\?doc=\d+/);
  const docId = new URL(page.url()).searchParams.get("doc");
  const revisions = async () => (await apiCall(request, admin, "GET", `/api/documents/${docId}/revisions`)).items.length as number;

  // I2: leaving with an unsaved line asks first
  await expect(page.getByLabel("명령 입력")).toBeVisible();
  await drawLine(page);
  const back = page.getByRole("link", { name: "← 도면 상세" });
  const ask = page.getByRole("dialog", { name: "저장하지 않은 편집이 있습니다" });
  await back.click();
  await ask.getByRole("button", { name: "취소" }).click();
  await expect(page).toHaveURL(/\/viewer\//);
  await back.click();
  await ask.getByRole("button", { name: "저장 후 이동" }).click();
  await page.waitForURL(`**/documents/${docId}`);
  expect(await revisions()).toBe(2);

  // I3: a quote needs the edits saved; the dialog then opens on the new revision
  const doc = await apiCall(request, admin, "GET", `/api/documents/${docId}`);
  await page.goto(`/viewer/${doc.current_revision_id}?doc=${docId}`);
  await expect(page.getByLabel("명령 입력")).toBeVisible();
  await drawLine(page);
  await page.getByRole("button", { name: "견적 메트릭" }).click();
  await ask.getByRole("button", { name: "저장 후 견적" }).click();
  const metrics = page.getByRole("dialog", { name: "견적 메트릭" });
  await expect(metrics).toBeVisible({ timeout: 30_000 }); // the save parses the drawing again
  expect(await revisions()).toBe(3);
  expect(page.url()).not.toContain(doc.current_revision_id);
  await metrics.getByLabel("수량").fill("2");
  await metrics.getByLabel("재질").fill("SS400");
  await metrics.getByLabel("두께(mm)").fill("2");
  await metrics.getByRole("button", { name: "견적 생성" }).click();
  await page.waitForURL(/\/quotes\/\d+/);

  // S4: 재산출 makes the next quote of the chain; the old one points to it
  const first = page.url();
  await page.getByRole("button", { name: "재산출" }).click();
  await page.waitForURL((u) => /\/quotes\/\d+/.test(u.pathname) && u.href !== first);
  await expect(page.getByRole("link", { name: "이전 견적" })).toBeVisible();
  await page.goto(first);
  await expect(page.getByRole("link", { name: /최신 견적 열기/ })).toBeVisible();

  // S3: a confirmed quote offers no more adjustment
  await page.getByRole("button", { name: "확정", exact: true }).click();
  await page.getByRole("dialog", { name: "견적 확정" }).getByRole("button", { name: "확정" }).click();
  await expect(page.getByRole("dialog", { name: "견적 확정" })).toHaveCount(0, { timeout: 30_000 });
  await expect(page.getByRole("button", { name: "확정", exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "SS400 소재" }).click();
  await expect(page.getByRole("form", { name: "수동 조정" })).toHaveCount(0);
});
