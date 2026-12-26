/**
 * 説明を持たない、レビューと監査の項目が持つタブと、項目の URL を開いたときに着くタブを確かめる。
 *
 * 決まりの SSOT は docs/ui/detail.md の「詳細の実行の情報」と「レビュー結果のタブ」にある。
 */

import { expect, test } from "@e2e/fixtures";
import { showcasePath } from "@e2e/server-handoff";

import { openScreen } from "./screen";

test("the URL of a review whose result can be read opens the result, and there is no description", async ({
  page,
}) => {
  const path = showcasePath("/items/:review-result");
  await openScreen(page, path, /のレビュー$/);

  await expect(page).toHaveURL(new RegExp(`${path}/result$`));
  await expect(
    page.getByRole("navigation", { name: "作業項目" }).getByRole("link"),
  ).toHaveText(["レビュー結果", "状況", "作業ログ"]);
});

test("the URL of a review without a result opens the runs", async ({
  page,
}) => {
  const path = showcasePath("/items/:review-pending");
  await openScreen(page, path, /のレビュー$/);

  await expect(page).toHaveURL(new RegExp(`${path}/runs$`));
});

test("the URL of an audit opens the result, and the pull request it looks at is beside it", async ({
  page,
}) => {
  const path = showcasePath("/items/:audit");
  await openScreen(page, path, "マージ済みの PR の監査: acme/store-web#105");

  await expect(page).toHaveURL(new RegExp(`${path}/result$`));
  await expect(
    page.getByRole("navigation", { name: "作業項目" }).getByRole("link"),
  ).toHaveText(["調査結果", "状況", "作業ログ"]);
  await expect(page.getByRole("link", { name: /^#105/ })).toHaveAttribute(
    "href",
    "https://github.com/acme/store-web/pull/105",
  );
});

test("a review opened from the list goes back to the list", async ({
  page,
}) => {
  await openScreen(page, "/auto", "作業項目");
  // 結果がまだないレビュー(見本の `:review-pending`)。
  const name = "acme/store-web#76 のレビュー";
  const row = page.getByRole("link", { name: new RegExp(name) });
  await row.press("Enter");
  await expect(page.getByRole("heading", { level: 1, name })).toBeFocused();
  await expect(page).toHaveURL(/\/runs$/);

  await page.goBack();
  await expect(page).toHaveURL(/\/auto$/);
  await expect(row).toBeFocused();
});

test("the URL of a review does not stay in the history", async ({ page }) => {
  await openScreen(page, "/auto", "作業項目");
  await openScreen(page, showcasePath("/items/:review-result"), /のレビュー$/);
  await expect(page).toHaveURL(/\/result$/);

  await page.goBack();

  await expect(page).toHaveURL(/\/auto$/);
});

for (const [tab, template] of [
  ["runs", "/items/:review-pending"],
  ["result", "/items/:review-result"],
] as const) {
  test(`deleting a review from its ${tab} goes to the list`, async ({
    page,
  }) => {
    // 見本は、ほかのテストと共有しているので、消す要求には、ここで答える。
    await page.route(/\/api\/work-items\/[^/]+$/, (route) =>
      route.request().method() === "DELETE"
        ? route.fulfill({ status: 204 })
        : route.fallback(),
    );
    await openScreen(page, showcasePath(template), /のレビュー$/);
    await expect(page).toHaveURL(new RegExp(`/${tab}$`));

    await page.getByRole("button", { name: "その他の操作" }).click();
    await page.getByRole("menuitem", { name: "削除" }).click();

    await expect(
      page.getByRole("heading", { level: 1, name: "作業項目" }),
    ).toBeVisible();
    await expect(page).not.toHaveURL(/\/items\//);
  });
}
