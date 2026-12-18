import { expect, test } from "./fixtures";

test("the root page lands on the work items screen", async ({ page }) => {
  await page.goto("/");

  // `/` は、人の出番があれば要対応へ、なければ自動へ移る。見本の中身に左右されないよう、どちらでもよい。
  await expect(page).toHaveURL(/\/(attention|auto)$/);
  await expect(
    page.getByRole("heading", { level: 1, name: "作業項目" }),
  ).toBeVisible();
});
