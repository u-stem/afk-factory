/**
 * 要件と設計の確認の承認と、確認待ちの PR への修正依頼を、画面から通す。
 *
 * ファクトリーがパターンを選ぶ GitHub の Issue のタスクを、大きいと判断させて、要件と設計をまとめた門で止める。
 * 画面で両方の文書を読んで承認すると、実行が進んで PR の確認待ちになる。
 * 続けて、画面の「修正依頼・質問」から依頼し、修正の実行が終わって、確認待ちに戻る。
 * 状態を変えるので、このファイルだけ自分のサーバーを起こす(docs/development/e2e.md)。
 */

import {
  listItems,
  patchSettings,
  readItem,
  readRuns,
  registerProduct,
} from "@e2e/pipeline/support";
import { LARGE_CHANGE_TITLE } from "@tools/fakes/fake-claude";
import { issuesPath, labelRecord, labelsPath } from "@tools/fakes/fake-gh";

import {
  DEFAULT_ISSUE_LABEL_PREFIX,
  issueLabelName,
} from "@/server/domain/issue-label";

import { expect, flowTest } from "./fixtures";

const test = flowTest({ showcase: false, startsWork: true });
test.describe.configure({ timeout: 240_000 });

// 実行がひとつ進むまで待つ時間。画面は、自分で読み直すので、画面の待ちにも使う。
const RUN_MS = 60_000;

const REPOSITORY = "acme/store-web";
const CHANGE_REQUEST = "在庫が0のときは「在庫なし」と出してください。";

test("the documents are approved on screen, and a change request starts a fix that returns to review", async ({
  factory,
  page,
}) => {
  const { ghState } = factory.fakes;
  let id = "";

  await test.step("an Issue that the factory judges large stops at the gate of both documents", async () => {
    await registerProduct(factory.url, "Gate", [REPOSITORY]);
    // ラベルは、ファクトリーが作る前から置く。最初の読み込みで、Issue が足されるようにするため。
    await Bun.write(
      labelsPath(ghState),
      labelRecord(REPOSITORY, issueLabelName(DEFAULT_ISSUE_LABEL_PREFIX)),
    );
    await Bun.write(
      issuesPath(ghState, REPOSITORY),
      JSON.stringify({
        issues: [
          {
            id: "I_store_web_1",
            number: 21,
            title: LARGE_CHANGE_TITLE,
            body: "店ごとの在庫を、一覧で分けて見たい。",
            labeledAt: new Date().toISOString(),
          },
        ],
      }),
    );
    await patchSettings(factory.url, { autoRun: true, issueIntake: true });
    await expect
      .poll(
        async () => {
          const [found] = await listItems(factory.url);
          id = found?.id ?? "";
          return found?.status;
        },
        { timeout: RUN_MS },
      )
      .toBe("paused");
  });

  await test.step("approve both documents on the screen, and the run goes on", async () => {
    await page.goto(`${factory.url}items/${id}/runs`);
    const gate = page.getByRole("region", { name: "要件と設計の確認" });
    // 偽の claude が描いた図解が、両方の文書の代わりに出る。問いには、勧めと違う答えを選ぶ。
    await expect(
      gate.getByRole("heading", { name: "偽の claude が描いた流れ" }),
    ).toBeVisible();
    await expect(
      gate.getByRole("button", { name: "要件と設計の全文" }),
    ).toBeVisible();

    await gate.getByRole("button", { name: /行を隠しますか/ }).click();
    await gate.getByRole("radio", { name: "隠す", exact: true }).click();
    await gate.getByRole("button", { name: "この設計で進める" }).click();

    await expect(gate).toBeHidden();
    // 確認待ちになると、修正依頼のボタンが、画面の読み直しで現れる。
    await expect(
      page.getByRole("button", { name: "修正依頼・質問" }),
    ).toBeVisible({ timeout: RUN_MS });
    const [run] = await readRuns(factory.url, id);
    expect([
      run?.requirements?.approvedAt,
      run?.design?.approvedAt,
      run?.design?.answers,
      (await readItem(factory.url, id)).status,
    ]).toEqual([
      expect.any(String),
      expect.any(String),
      [{ question: "在庫が0のときは、行を隠しますか？", answer: "隠す" }],
      "in_review",
    ]);
  });

  await test.step("request a change from the dialog, and the item returns to review", async () => {
    // 前の実行の直後の「修正依頼・質問」は、入れ替わって現れたボタンなので、キーボードで押す。
    await page.getByRole("button", { name: "修正依頼・質問" }).press("Enter");
    const dialog = page.getByRole("dialog", { name: "修正依頼・質問" });
    await dialog
      .getByRole("textbox", { name: "依頼の内容" })
      .fill(CHANGE_REQUEST);
    await dialog.getByRole("button", { name: "依頼する" }).click();
    await expect(dialog).toBeHidden();

    // 偽の claude の答えは、修正の実行の回に出る。
    await expect(
      page.getByText("ご依頼の内容を直して、コミットしました。"),
    ).toBeVisible({ timeout: RUN_MS });
    // 答えは、実行が終わる前に画面に出るので、確認待ちに戻るまで、サーバーを読み直す。
    await expect
      .poll(
        async () => {
          const runs = await readRuns(factory.url, id);
          return [
            runs.length,
            runs[0]?.changeRequest?.entries.map((entry) => entry.body),
            (await readItem(factory.url, id)).status,
          ];
        },
        { timeout: RUN_MS },
      )
      .toEqual([2, [CHANGE_REQUEST], "in_review"]);
    // 画面も、確認待ちの操作に戻る。消えていく間の古いボタン(aria-disabled)は、数えない。
    await expect(
      page.getByRole("button", { name: "修正依頼・質問", disabled: false }),
    ).toBeVisible({ timeout: RUN_MS });
  });
});
