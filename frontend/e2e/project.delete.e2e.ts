// E2E (12/28): an ADMIN ticks projects on the projects screen and deletes them; they leave the
// list (and their screens), show under 상태 '삭제됨', and come back with 복구.
import { expect, test } from "@playwright/test";
import { ADMIN, ADMIN_PW, apiCall, apiToken, need, uiLogin } from "./helpers";

const run = Date.now().toString(36);

test("Projects: delete the ticked ones, then restore one from 삭제됨", async ({ page, request }) => {
  need(!!ADMIN_PW, "set E2E_ADMIN_PASSWORD or E2E_ADMIN_PASSWORD_FILE");
  const admin = await apiToken(request, ADMIN, ADMIN_PW);
  const codes = [`E2E-DEL-A-${run}`, `E2E-DEL-B-${run}`].map((c) => c.toUpperCase());
  const made = [];
  for (const code of codes) made.push(await apiCall(request, admin, "POST", "/api/projects", { project_code: code, project_name: `삭제 시험 ${code}` }));

  await uiLogin(page, ADMIN, ADMIN_PW);
  await page.goto(`/projects?q=${encodeURIComponent(`E2E-DEL-`)}`);
  const rowOf = (code: string) => page.getByRole("row").filter({ hasText: code });
  for (const code of codes) await expect(rowOf(code)).toBeVisible();

  const del = page.getByRole("button", { name: /^선택 삭제/ });
  await expect(del).toBeDisabled();
  for (const code of codes) await page.getByRole("checkbox", { name: `${code} 선택` }).check();
  await expect(del).toHaveText("선택 삭제 (2)");
  await del.click();
  const dlg = page.getByRole("dialog", { name: "프로젝트 2개 삭제" });
  await expect(dlg).toContainText(codes[0]);
  await expect(dlg).toContainText(codes[1]);
  await dlg.getByRole("button", { name: "삭제", exact: true }).click();
  for (const code of codes) await expect(rowOf(code)).toHaveCount(0);

  // a deleted project's screen is gone too
  const gone = await request.get(`/api/projects/${made[0].project_id}`, { headers: { Authorization: `Bearer ${admin}` } });
  expect(gone.status()).toBe(404);

  // 상태 '삭제됨': both listed; restore the first
  await page.getByLabel("상태").selectOption("DELETED");
  for (const code of codes) await expect(rowOf(code)).toBeVisible();
  await page.getByRole("button", { name: `${codes[0]} 복구` }).click();
  await expect(rowOf(codes[0])).toHaveCount(0);
  await page.getByLabel("상태").selectOption("");
  await expect(rowOf(codes[0])).toBeVisible();
  await expect(rowOf(codes[1])).toHaveCount(0);
});
