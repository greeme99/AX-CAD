// E2E (12/28 디자인 v2): the home page's quick start cards and the Ctrl K jump box.
import { expect, test } from "@playwright/test";
import { ADMIN, ADMIN_PW, need, uiLogin } from "./helpers";

test("Home: grouped menu, sheet preview, 이어서 하기, Ctrl K jumps to a menu", async ({ page }) => {
  need(!!ADMIN_PW, "set E2E_ADMIN_PASSWORD or E2E_ADMIN_PASSWORD_FILE");
  await page.setViewportSize({ width: 1440, height: 900 });
  await uiLogin(page, ADMIN, ADMIN_PW);
  await page.goto("/");

  const menu = page.getByRole("navigation", { name: "주 메뉴" });
  await expect(menu.getByRole("link", { name: "홈" })).toHaveAttribute("aria-current", "page");
  await expect(menu.getByText("견적·관리")).toBeVisible();

  // the sheet buttons drive the preview's size label
  await page.getByRole("radiogroup", { name: "용지" }).getByRole("radio", { name: "A4" }).click();
  await page.getByRole("radiogroup", { name: "방향" }).getByRole("radio", { name: "세로" }).click();
  await expect(page.getByText("210 × 297")).toBeVisible();
  await expect(page.getByRole("button", { name: "작도 시작" })).toBeDisabled(); // 도면 종류 not picked yet

  await expect(page.getByRole("link", { name: /이어서 하기|플레이북 보기/ })).toBeVisible();

  await page.keyboard.press("Control+k");
  const box = page.getByRole("combobox", { name: "메뉴·프로젝트 이름" });
  await expect(box).toBeFocused();
  await box.fill("기준");
  await box.press("Enter");
  await expect(page).toHaveURL(/\/admin\/master-data/);
});
