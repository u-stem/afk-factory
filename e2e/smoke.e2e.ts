import { expect, test } from "./fixtures";

test("the root page shows a heading and raises no errors", async ({ page }) => {
  await page.goto("/");

  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
});
