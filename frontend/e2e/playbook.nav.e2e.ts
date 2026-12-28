// E2E (12/28): the playbooks page swaps the app menu for its own side menu. Pick a playbook, then one
// of its chapters; the chapter being read is marked; an anchor into another playbook opens that one;
// on a phone the menu folds into a "플레이북 목차" button.
import { expect, test, type Page } from "@playwright/test";
import { ADMIN, ADMIN_PW, need, uiLogin } from "./helpers";

const inView = async (page: Page, id: string) =>
  page.locator(`[id="${id}"]`).evaluate((el) => {
    const r = el.getBoundingClientRect();
    return r.top >= -2 && r.top < window.innerHeight / 2;
  });

test("Playbook side menu: pick 01~04, jump to a chapter, follow the chapter being read", async ({ page }) => {
  need(!!ADMIN_PW, "set E2E_ADMIN_PASSWORD or E2E_ADMIN_PASSWORD_FILE");
  await page.setViewportSize({ width: 1440, height: 900 });
  await uiLogin(page, ADMIN, ADMIN_PW);
  await page.goto("/playbooks");

  const menu = page.getByRole("navigation", { name: "플레이북 메뉴" });
  await expect(menu).toBeVisible();
  await expect(page.getByRole("navigation", { name: "주 메뉴" })).toHaveCount(0);
  await expect(menu.getByRole("link", { name: /Playbook-01/ })).toHaveAttribute("aria-current", "true");
  await expect(menu.getByRole("list", { name: "Playbook-01 목차" }).getByRole("link", { name: "1. 도입 준비: 기준정보와 프로젝트" })).toHaveAttribute("aria-current", "location");

  // a chapter of Playbook-01: scrolled to and marked
  await menu.getByRole("link", { name: "2. 판금·가공 부품 견적" }).click();
  await expect.poll(() => inView(page, "playbook-01-parts")).toBe(true);
  await expect(menu.getByRole("link", { name: "2. 판금·가공 부품 견적" })).toHaveAttribute("aria-current", "location");
  await expect(menu.getByRole("link", { name: "Q-2", exact: true })).toBeVisible(); // the chapter's cases

  // Playbook-02: only that playbook on the page, its own chapter list in the menu
  await menu.getByRole("link", { name: /Playbook-02/ }).click();
  await expect(page.getByRole("heading", { level: 2, name: "사무실·인테리어·공장 설비 공사와 CAD 기능 대응" })).toBeVisible();
  await expect(page.locator('[id="playbook-01"]')).toHaveCount(0);
  const toc2 = menu.getByRole("list", { name: "Playbook-02 목차" });
  await expect(toc2).toBeVisible();
  await expect(menu.getByRole("list", { name: "Playbook-01 목차" })).toHaveCount(0);

  // the menu follows plain scrolling
  await page.evaluate(() => document.getElementById("playbook-02-hvac")!.scrollIntoView());
  await expect(toc2.locator('a[aria-current="location"]')).toHaveAttribute("href", "#playbook-02-hvac");

  // a case anchor in another playbook opens that playbook
  await page.goto("/playbooks#T-4");
  await expect(menu.getByRole("link", { name: /Playbook-04/ })).toHaveAttribute("aria-current", "true");
  await expect.poll(() => inView(page, "T-4")).toBe(true);

  // back to the app menu
  await menu.getByRole("link", { name: "← AX-CAD 메뉴" }).click();
  await expect(page.getByRole("navigation", { name: "주 메뉴" })).toBeVisible();
});

test("Playbook side menu on a phone: folds into a button, closes after a pick", async ({ page }) => {
  need(!!ADMIN_PW, "set E2E_ADMIN_PASSWORD or E2E_ADMIN_PASSWORD_FILE");
  await page.setViewportSize({ width: 390, height: 844 });
  await uiLogin(page, ADMIN, ADMIN_PW);
  await page.goto("/playbooks");
  const menu = page.getByRole("navigation", { name: "플레이북 메뉴" });
  const toggle = menu.getByRole("button", { name: "플레이북 목차" });
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await expect(menu.getByRole("link", { name: /Playbook-03/ })).toBeHidden();
  await toggle.click();
  await menu.getByRole("link", { name: /Playbook-03/ }).click();
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await expect(page.getByRole("heading", { level: 2, name: /2D 도면/ })).toBeVisible();
  await toggle.click();
  // by its title: the chapter being read also lists its case numbers as links
  await menu.getByRole("list", { name: "Playbook-03 목차" }).getByRole("link", { name: /^2\. 소형 전자제품 케이스/ }).click();
  await expect.poll(() => inView(page, "playbook-03-electronics")).toBe(true);
  const box = await menu.boundingBox();
  expect(box!.width).toBeLessThanOrEqual(390); // the menu fits the phone's width
});

test("Playbook progress: tick a case's checklist, see it on the flow, the board and the menu, find it in another browser, reset it", async ({ page, browser }) => {
  need(!!ADMIN_PW, "set E2E_ADMIN_PASSWORD or E2E_ADMIN_PASSWORD_FILE");
  await page.setViewportSize({ width: 1440, height: 900 });
  await uiLogin(page, ADMIN, ADMIN_PW);
  await page.goto("/playbooks#T-1");
  const pb = page.locator('[id="playbook-04"]');
  await expect(pb.getByText("진도는 로그인한 계정에 저장됩니다.", { exact: false })).toBeVisible();
  const reset = page.getByRole("button", { name: "진도 초기화" });
  if (await reset.isEnabled()) {
    // a retry starts from what the last try left in the account
    await reset.click();
    await page.getByRole("dialog", { name: "Playbook-04 진도 초기화" }).getByRole("button", { name: "초기화" }).click();
  }
  const t1 = page.locator('[id="T-1"]');
  await expect(t1).toHaveAttribute("data-status", "todo");
  await expect(pb.getByRole("link", { name: "처음부터 시작: T-1 →" })).toBeVisible();

  // one step: 진행 중, on the case and on the chapter's flow
  const list = t1.getByRole("list", { name: "T-1 체크리스트" });
  const boxes = list.getByRole("checkbox");
  const n = await boxes.count(); // the steps and the 확인 기준 check
  await boxes.first().check();
  await expect(t1).toHaveAttribute("data-status", "doing");
  await expect(t1.getByText(`진행 중 1/${n}`)).toBeVisible();
  const flow = pb.getByRole("list", { name: /^1\. 밑그림 준비.* 흐름$/ });
  await expect(flow.getByRole("link", { name: /T-1/ })).toHaveAttribute("data-status", "doing");
  await expect(pb.getByRole("link", { name: "이어서 하기: T-1 →" })).toBeVisible();

  // every item: 완료, and the board moves on to T-2
  await t1.getByRole("button", { name: "모두 체크" }).click();
  await expect(t1).toHaveAttribute("data-status", "done");
  await expect(flow.getByRole("link", { name: /T-1/ })).toHaveAttribute("data-status", "done");
  await expect(pb.getByRole("link", { name: "이어서 하기: T-2 →" })).toBeVisible();
  const menu = page.getByRole("navigation", { name: "플레이북 메뉴" });
  await expect(menu.getByText("1/3 완료")).toBeVisible();

  // kept with the account: a second browser with nothing stored signs in and finds the same ticks
  await page.waitForTimeout(1000); // the ticks go up a moment after the last click
  const other = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page2 = await other.newPage();
  await uiLogin(page2, ADMIN, ADMIN_PW);
  await page2.goto("/playbooks#T-1");
  await expect(page2.locator('[id="T-1"]')).toHaveAttribute("data-status", "done");
  await expect(page2.getByRole("navigation", { name: "플레이북 메뉴" }).getByText("1/3 완료")).toBeVisible();
  await other.close();
  await page.reload();
  await expect(page.locator('[id="T-1"]')).toHaveAttribute("data-status", "done");
  await expect(page.getByRole("progressbar", { name: "Playbook-04 전체 진도" })).not.toHaveAttribute("aria-valuenow", "0");

  // reset this playbook only
  await page.getByRole("button", { name: "진도 초기화" }).click();
  const dlg = page.getByRole("dialog", { name: "Playbook-04 진도 초기화" });
  await dlg.getByRole("button", { name: "초기화" }).click();
  await expect(page.locator('[id="T-1"]')).toHaveAttribute("data-status", "todo");
  await expect(page.getByRole("progressbar", { name: "Playbook-04 전체 진도" })).toHaveAttribute("aria-valuenow", "0");
});
