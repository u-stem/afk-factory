/**
 * 状況のタブの、開いた回の中身の並びと、作業ログの見出しに出るモデルを確かめる。
 */

import { expect, test } from "@e2e/fixtures";
import { showcasePath } from "@e2e/server-handoff";

import { openScreen } from "./screen";

test("a revision that failed opens with its stages, then the reason, then what was asked for", async ({
  page,
}) => {
  await openScreen(
    page,
    showcasePath("/items/:failed-revision/runs"),
    "商品ページの価格の表示を、税込にそろえる",
  );
  const attempt = page
    .getByRole("list", { name: "実行の回" })
    .getByRole("listitem")
    .first();
  const toggle = attempt.getByRole("button", { name: /^2回目.*失敗/ });
  const request = attempt.getByText("依頼の内容");
  await toggle.press("Space");
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await expect(request).toBeHidden();

  await toggle.press("Enter");
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  await expect(attempt).toContainText(
    /準備.*検証.*PR のブランチが作業を始めたコミットを含まなくなった.*依頼の内容/s,
  );
});

test("each launch of the work log names the model that it used and its cost", async ({
  page,
}) => {
  await openScreen(
    page,
    showcasePath("/items/:revised/log"),
    "注文の確認メールの件名に、注文番号を入れる",
  );
  await expect(
    page.getByRole("button", {
      name: /^実装 .* claude-opus-5-6 ほか · effort high 費用 \$0\.39$/,
    }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", {
      name: /^回答 .* claude-sonnet-5-6 · effort high 費用 \$0\.10$/,
    }),
  ).toBeVisible();
  await expect(page.getByText(/^Claude Code \d/)).toHaveCount(1);
});
