/**
 * 状況のタブの、開いた回の中身の並びと、レビューの指摘の開閉と、作業ログのファイルの行と、見出しに出るモデルを確かめる。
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

test("a finding that a revision fixed opens its reply, and the thread left open is told while it is closed", async ({
  page,
}) => {
  await openScreen(
    page,
    showcasePath("/items/:nits-fixed/runs"),
    "注文の一覧を、新しい順に並べる",
  );
  // 実行が2回あるので、並びの見出しに、費用の合計が出る。
  await expect(
    page.getByRole("heading", { name: "実行", exact: true }),
  ).toBeVisible();
  const findings = page.getByRole("group", {
    name: "レビューの指摘2件 すべて修正済み",
  });
  const row = findings.getByRole("button", {
    name: /^同じ時刻の注文の順を、確かめるテストがない.*NITS.*修正済み/s,
  });
  const reply = findings.getByText("並べ替えを外すと、このテストは落ちる");
  await expect(row).toContainText(
    "スレッドを解決していません（ほかの人の返信があるため）",
  );
  await expect(reply).toBeHidden();

  await row.press("Enter");
  await expect(row).toHaveAttribute("aria-expanded", "true");
  await expect(reply).toBeVisible();
  await expect(
    findings.getByRole("link", { name: "コメントを開く" }),
  ).toBeVisible();

  await row.press("Space");
  await expect(reply).toBeHidden();
});

test("a file row of the work log names the file from the repository, and opens to the path as the agent gave it", async ({
  page,
}) => {
  await openScreen(
    page,
    showcasePath("/items/:merged/log"),
    "カートの合計が、送料を足す前の額になる",
  );
  const row = page.getByRole("button", {
    name: "Read src/components/product-row.tsx",
    exact: true,
  });
  // 名前だけの要素に分かれているので、幅が足りないときも、フォルダの側だけが縮む。
  await expect(row.getByText("product-row.tsx", { exact: true })).toBeVisible();

  await row.press("Enter");
  await expect(
    page.getByText(
      /^file_path: \/.+\/worktree\/src\/components\/product-row\.tsx$/,
    ),
  ).toBeVisible();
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
