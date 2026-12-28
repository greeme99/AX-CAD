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
