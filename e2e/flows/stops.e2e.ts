/**
 * 止まったタスクを、画面から進める操作を通す。
 *
 * 入力待ちのタスクに、問いの答えと補足を渡して続け、続きの実行が確認待ちまで進む。
 * 失敗したタスクは、「やり直す」で着手待ちに戻る。
 * どちらの止まり方も、origin のリポジトリの設定を書き換えて作る。
 * 状態を変えるので、このファイルだけ自分のサーバーを起こす(docs/development/e2e.md)。
 */

import {
  addWorkItem,
  patchSettings,
  readItem,
  readRuns,
  registerProduct,
} from "@e2e/pipeline/support";
import { commitToOrigin } from "@tools/fakes/origins";

import { MAX_FIXES } from "@/server/application/run-work-item-verify";

import { expect, flowTest } from "./fixtures";

const test = flowTest({ showcase: false, startsWork: true });
test.describe.configure({ timeout: 240_000 });

// 実行がひとつ進むまで待つ時間。画面は、自分で読み直すので、画面の待ちにも使う。
const RUN_MS = 60_000;

// 偽の claude は、起動のたびに `fake-changes/<n>.md` を足してコミットする。
// 最初の実行は、実装と直しの上限までの回数だけ起動する。検証が次の番号のファイルを求めれば、最初の実行は入力待ちになり、続きの実行で通る。
const CHECK_PASSING_FILE = `fake-changes/${MAX_FIXES + 2}.md`;

const NOTE = "検証は、もう1回直せば通ります。";

test("a waiting item goes on with the note, and a failed item is queued again with retry", async ({
  factory,
  page,
}) => {
  let waiting = "";
  let failed = "";

  await test.step("one item stops to wait for input and another fails", async () => {
    await commitToOrigin(factory.fakes, "acme/store-web", {
      ".afktory/config.json": JSON.stringify({
        checks: [{ name: "test", run: `test -f ${CHECK_PASSING_FILE}` }],
      }),
    });
    await commitToOrigin(factory.fakes, "acme/blog-web", {
      ".afktory/config.json": JSON.stringify({
        setup: ["false"],
        checks: [{ name: "test", run: "true" }],
      }),
    });
    const productId = await registerProduct(factory.url, "Stops", [
      "acme/store-web",
      "acme/blog-web",
    ]);
    waiting = await addWorkItem(factory.url, {
      title: "Show the stock count",
      kind: "feature",
      description: "Show the stock count next to each product.",
      productId,
      repository: "acme/store-web",
    });
    failed = await addWorkItem(factory.url, {
      title: "Show the publish date",
      kind: "feature",
      description: "Show the date of each post.",
      productId,
      repository: "acme/blog-web",
    });
    await patchSettings(factory.url, { autoRun: true });
    await expect
      .poll(
        async () => [
          (await readItem(factory.url, waiting)).status,
          (await readItem(factory.url, failed)).status,
        ],
        { timeout: RUN_MS },
      )
      .toEqual(["awaiting_input", "failed"]);
  });

  await test.step("answer with a note on the screen, and the run goes on to review", async () => {
    await page.goto(`${factory.url}items/${waiting}/runs`);
    const card = page.getByRole("region", { name: "入力待ち" });
    // 偽の claude がまとめた要点が、最後の文の代わりに出る。勧めと違う答えを選ぶ。
    await card.getByRole("button", { name: /もう1回直しますか/ }).click();
    await card.getByRole("radio", { name: "直さない" }).click();
    await card.getByRole("textbox", { name: /^補足/ }).fill(NOTE);
    await card.getByRole("button", { name: "続ける" }).click();

    await expect(card).toBeHidden({ timeout: RUN_MS });
    await expect(
      page.getByRole("button", { name: "修正依頼・質問" }),
    ).toBeVisible({ timeout: RUN_MS });
    const [latest] = await readRuns(factory.url, waiting);
    expect([
      latest?.continuesInputRequest?.note,
      (await readItem(factory.url, waiting)).status,
    ]).toEqual([
      `「もう1回直しますか？」には「直さない」\n\n${NOTE}`,
      "in_review",
    ]);
  });

  await test.step("retry the failed item on the screen, and it is queued again", async () => {
    // やり直したタスクに着手しないよう、先に自動進行を切る。
    await patchSettings(factory.url, { autoRun: false });
    await page.goto(`${factory.url}items/${failed}/runs`);

    await page.getByRole("button", { name: "やり直す" }).click();

    // 着手待ちのタスクの操作は、「保留」だけである。
    await expect(page.getByRole("button", { name: "保留" })).toBeVisible();
    expect((await readItem(factory.url, failed)).status).toBe("todo");
  });
});
