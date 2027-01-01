/**
 * W: 見張りの配線。
 *
 * サーバーの見張りの表(`runnerWatchers`)と、設定を切り替えたときの「すぐ流す」呼び出しは、
 * どのコールバックも `() => void` なので、取り違えても型検査を通る。
 * 取り出した表の小さなテストでは、取り違えを見つけられないので、本物のサーバーの、偽の gh への問い合わせで確かめる。
 * - 起動の直後: PR の取り込み、マージ後の見張り、再発防止、指示の見直しの回が、間隔(60秒、24時間、1時間)を待たずに動く
 * - 設定の切り替えの直後: Issue の取り込み、PR のレビュー、マージした PR の監査が、それぞれの回を、間隔(5分、1時間)を待たずに流す
 * - 監査が不具合を見つけた直後: 直すタスクが足され、人が選ばなくても始まる
 * - タスクの一覧の上の帯の「同期」の直後: Issue の取り込みと PR のレビューが、どちらの回も、間隔(5分)を待たずに流す
 * どの行も、その行だけが出す問い合わせか、記録で確かめる。別の行の問い合わせが、まぎれ込んでも通らない。
 */

import type { IsolatedServer } from "@e2e/isolated-server";
import { FAKE_DEFECT_TITLE } from "@tools/fakes/fake-claude";
import { callLogPath } from "@tools/fakes/fake-gh";
import { CHECKS_REPEAT } from "@tools/fakes/stop-fixtures";
import { z } from "zod";

import { expect, pipelineTest, signInPage } from "./fixtures";
import {
  addWorkItem,
  listItems,
  patchSettings,
  readItem,
  readRecords,
  registerProduct,
} from "./support";

const test = pipelineTest({ showcase: false, startsWork: true });

test.describe.configure({ timeout: 240_000 });

// 準備の段が揃うまで待つ時間。
const STEP_MS = 60_000;

// 間隔(60秒以上)を待たずに動くことを確かめる時間。回が間隔で動いたと見まがわないよう、間隔よりずっと短くする。
const SOON_MS = 10_000;

// 自動進行を入れた直後に、最初の着手が始まるまで待つ時間。
const START_MS = 5_000;

const callSchema = z.object({ call: z.string() });

// 偽の gh が受けた呼び出しの名前を、受けた順に読む。
async function calls(server: IsolatedServer): Promise<string[]> {
  const records = await readRecords(callLogPath(server.fakes.ghState));
  return records.map((record) => callSchema.parse(record).call);
}

// 問い合わせの記録が、増えなくなるのを待つ。回が終わる前に、「この問い合わせは来ない」と決めないため。
async function waitForQuiet(server: IsolatedServer): Promise<void> {
  let last = -1;
  await expect
    .poll(
      async () => {
        const count = (await calls(server)).length;
        const quiet = count === last;
        last = count;
        return quiet;
      },
      { timeout: SOON_MS, intervals: [700] },
    )
    .toBe(true);
}

// タスクを、追加元ごとに数える。
async function countBySource(url: string, source: string): Promise<number> {
  return (await listItems(url)).filter((item) => item.source === source).length;
}

// 追加元が `improvement` のタスクのうち、題がこの文で始まるものを数える。再発防止と指示の見直しは、追加元が同じなので、題で見分ける。
async function countImprovements(url: string, title: string): Promise<number> {
  return (await listItems(url)).filter(
    (item) => item.source === "improvement" && item.title.startsWith(title),
  ).length;
}

test("the rounds of the watchers run right after boot and right after their setting is switched on", async ({
  factory,
  page,
}) => {
  const { fakes } = factory;
  const pullRequestFile = (number: number) => `${fakes.ghState}/pr-${number}`;
  let productId = "";

  await test.step("two pull requests go into review, one is merged and its checks pass", async () => {
    await patchSettings(factory.url, { autoRun: true, reviewBacklogLimit: 20 });
    productId = await registerProduct(factory.url, "Watched", [
      "acme/store-web",
      "acme/store-api",
    ]);
    const ids: string[] = [];
    for (const title of [
      "Add a stock count",
      "Add a price filter",
      "Add a sort order",
    ]) {
      ids.push(
        await addWorkItem(factory.url, {
          title,
          kind: "feature",
          description: "A change that reaches review.",
          productId,
          repository: "acme/store-web",
        }),
      );
    }
    await expect
      .poll(
        async () =>
          (await Promise.all(ids.map((id) => readItem(factory.url, id)))).map(
            (item) => item.status,
          ),
        { timeout: STEP_MS },
      )
      .toEqual(["in_review", "in_review", "in_review"]);
    // 1つめは、チェックが通ったマージ、2つめは、チェックが終わらないマージにする。3つめは、確認待ちのままにする。
    await Bun.write(pullRequestFile(1), "MERGED");
    await Bun.write(pullRequestFile(2), "MERGED_PENDING");
    await patchSettings(factory.url, { autoRun: false });
    // 取り込みと、マージのコミットの確かめは、起動の直後の回で行う。取り込みが先なので、2回起こす。
    await factory.restart();
    await expect
      .poll(
        async () =>
          (await Promise.all(ids.map((id) => readItem(factory.url, id)))).map(
            (item) => item.status,
          ),
        { timeout: STEP_MS },
      )
      .toEqual(["merge_checking", "merge_checking", "in_review"]);
    await factory.restart();
    await expect
      .poll(
        async () =>
          (await Promise.all(ids.map((id) => readItem(factory.url, id)))).map(
            (item) => item.status,
          ),
        { timeout: STEP_MS },
      )
      .toEqual(["done", "merge_checking", "in_review"]);
  });

  await test.step("three items fail in the same way", async () => {
    // 同じ失敗が3回繰り返されると、提案の回が、保留のタスクを足す。足すのは、次の起動の直後の回である。
    await patchSettings(factory.url, { autoRun: true });
    const ids: string[] = [];
    for (const description of ["The first.", "The second.", "The third."]) {
      ids.push(
        await addWorkItem(factory.url, {
          // この題のタスクは、偽の claude が、直しを始める前に、検証が通らない失敗で止まる。
          title: CHECKS_REPEAT.title,
          kind: "feature",
          description,
          productId,
          repository: "acme/store-api",
        }),
      );
    }
    // 自動進行を入れた直後の頼みは、着手の回が動いている間でも、捨てられない。着手は、15秒ごとの回を待たない。
    await expect
      .poll(
        async () =>
          (await Promise.all(ids.map((id) => readItem(factory.url, id)))).map(
            (item) => item.status,
          ),
        { timeout: START_MS },
      )
      .not.toEqual(["todo", "todo", "todo"]);
    await expect
      .poll(
        async () =>
          (await Promise.all(ids.map((id) => readItem(factory.url, id)))).map(
            (item) => item.status,
          ),
        { timeout: STEP_MS },
      )
      .toEqual(["awaiting_input", "awaiting_input", "awaiting_input"]);
    await patchSettings(factory.url, { autoRun: false });
    expect(await countBySource(factory.url, "improvement")).toBe(0);
  });

  await test.step("boot runs the rounds of the pull requests, the merged pull requests, the improvements and the instruction reviews", async () => {
    // 偽の claude が動いたモデルは、もう起動の記録にある。行き先を選んでも、足すのは、次の起動の直後の回である。
    await patchSettings(factory.url, {
      auditItemDestination: { productId, repository: "acme/store-web" },
    });
    const before = (await calls(factory)).length;
    await factory.restart();
    await expect
      .poll(async () => (await calls(factory)).slice(before), {
        timeout: SOON_MS,
      })
      .toEqual(
        expect.arrayContaining([
          "isPullRequestStateBatchQuery",
          "isMergeChecksQuery",
        ]),
      );
    await expect
      .poll(() => countImprovements(factory.url, "繰り返す失敗を直す"), {
        timeout: SOON_MS,
      })
      .toBe(1);
    await expect
      .poll(
        () =>
          countImprovements(factory.url, "新しいモデルに合わせて指示を見直す"),
        { timeout: SOON_MS },
      )
      .toBe(1);
    // 設定が切れている回は、回が流れても、GitHub に問い合わせる前に戻る。ここで確かめるのは、その決まりだけである。
    // 切れている回が、起動の回にまぎれ込んだことは、確かめられない。配線の取り違えは、次の2つの段が確かめる。
    const asked = (await calls(factory)).slice(before);
    expect(asked).not.toContain("isIssuesQuery");
    expect(asked).not.toContain("isPullRequestsQuery");
  });

  await test.step("switching on the pull request review runs its round at once", async () => {
    const before = (await calls(factory)).length;
    await patchSettings(factory.url, { pullRequestReview: true });
    await expect
      .poll(async () => (await calls(factory)).slice(before), {
        timeout: SOON_MS,
      })
      .toContain("isPullRequestsQuery");
    await waitForQuiet(factory);
  });

  await test.step("switching on the Issue intake runs its round at once and not the review round", async () => {
    // PR のレビューが入っているので、PR のレビューの回が余分に流れれば、問い合わせとして記録に残る。
    const before = (await calls(factory)).length;
    await patchSettings(factory.url, { issueIntake: true });
    await expect
      .poll(async () => (await calls(factory)).slice(before), {
        timeout: SOON_MS,
      })
      .toContain("isIssuesQuery");
    await waitForQuiet(factory);
    expect((await calls(factory)).slice(before)).not.toContain(
      "isPullRequestsQuery",
    );
  });

  await test.step("switching the pull request review on again runs its round at once and not the Issue round", async () => {
    // Issue の取り込みが入っているので、Issue の回が余分に流れれば、問い合わせとして記録に残る。
    await patchSettings(factory.url, { pullRequestReview: false });
    await waitForQuiet(factory);
    const before = (await calls(factory)).length;
    await patchSettings(factory.url, { pullRequestReview: true });
    await expect
      .poll(async () => (await calls(factory)).slice(before), {
        timeout: SOON_MS,
      })
      .toContain("isPullRequestsQuery");
    await waitForQuiet(factory);
    expect((await calls(factory)).slice(before)).not.toContain("isIssuesQuery");
  });

  await test.step("pressing sync on the band of the work items runs both rounds at once", async () => {
    await waitForQuiet(factory);
    const before = (await calls(factory)).length;
    // 起こし直したので、ポートと鍵が替わっている。
    await signInPage(page, factory);
    await page.goto(factory.url);
    const sync = page.getByRole("button", { name: "同期", exact: true });
    await sync.click();
    await expect(sync).toHaveAttribute("aria-disabled", "true");
    await expect
      .poll(async () => (await calls(factory)).slice(before), {
        timeout: SOON_MS,
      })
      .toEqual(
        expect.arrayContaining(["isIssuesQuery", "isPullRequestsQuery"]),
      );
    // 読み終えると、また押せるようになり、ツールチップが最後の同期を出す。
    await expect(sync).not.toHaveAttribute("aria-disabled", {
      timeout: SOON_MS,
    });
    // 押すとツールチップは閉じ、マウスが一度出るまで開き直らないので、外へ動かしてから乗せる。
    await page.mouse.move(0, 0);
    await sync.hover();
    await expect(page.getByRole("tooltip")).toContainText("最後の同期:");
  });

  await test.step("switching on the audit of merged pull requests adds an audit item at once", async () => {
    expect(await countBySource(factory.url, "audit")).toBe(0);
    await patchSettings(factory.url, { mergedAudit: true });
    await expect
      .poll(() => countBySource(factory.url, "audit"), { timeout: SOON_MS })
      .toBe(1);
  });

  await test.step("the audit adds a task for the defect that it found, and the task starts by itself", async () => {
    expect(await countBySource(factory.url, "audit_defect")).toBe(0);
    await patchSettings(factory.url, { autoRun: true });
    const fixes = async () =>
      (await listItems(factory.url)).filter(
        (item) => item.source === "audit_defect",
      );
    await expect
      .poll(async () => (await fixes()).map((item) => item.title), {
        timeout: STEP_MS,
      })
      .toEqual([FAKE_DEFECT_TITLE]);
    await expect
      .poll(async () => (await fixes()).map((item) => item.status), {
        timeout: STEP_MS,
      })
      .toEqual(["in_review"]);
  });
});
