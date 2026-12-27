import { expect, test } from "./fixtures";

test("the root page is the work items screen", async ({ page }) => {
  await page.goto("/");

  await expect(
    page.getByRole("heading", { level: 1, name: "作業項目" }),
  ).toBeVisible();
  // ほかのパスへ移さない。前にタブだったパスが、ここへ転送されるため。
  await expect(page).toHaveURL(/:\d+\/$/);
});
