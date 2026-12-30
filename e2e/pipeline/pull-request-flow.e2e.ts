/**
 * S1: 着手から、PR、レビューの投稿、GitHub のコメント、再レビュー、マージ、完了までを、1本で通す。
 *
 * 本物のサーバーのプロセスを、偽の claude、gh、caffeinate と、git の包みで動かし、origin は本物の bare リポジトリにする。
 * 各段は、下の層のテスト(`*.medium.test.ts`)が単独で確かめている。
 * ここで守るのは、前の段の本物の出力を、次の段が受け取って動くことと、プロセスとしての配線である。
 * - 着手: 本物の worktree で動き、本物の push が origin に届き、偽の `gh pr create` が PR を作る
 * - レビュー: ファクトリー自身の PR がレビューのタスクになり、CI が終わるまで待ち、その後、レビューが GitHub に送られる
 * - コメント: 手元のパスを含む返信は止まり(書き込みが0件)、ほかの返信は印と末尾の1行を付けて書かれる
 * - 再レビュー: 送ったレビューへの返信が、2回目のレビューを始め、それも送られる
 * - マージ: マージを取り込み、マージのコミットの CI が通って、タスクが完了になる
 * 終わりに、外への通信がなく、眠る偽物が残らないことも確かめる。
 *
 * 指摘を元のタスクの修正に渡す段(`reviewFindingFix`)は通さない。渡すと、指摘のスレッドが解決され、返信が再レビューを始めなくなる。
 * その段は、つながりの medium テストが確かめる。
 */

import { userInfo } from "node:os";
import { join } from "node:path";

import type { IsolatedServer } from "@e2e/isolated-server";
import {
  isAlive,
  sleepingCaffeinatePids,
  sleepingClaudePids,
} from "@tools/e2e-support/sleepers";
import {
  commentsPath,
  type FakeCommentsFile,
  pullRequestsPath,
  repliesPath,
} from "@tools/fakes/fake-gh";
import { readPullRequestRef } from "@tools/fakes/origins";
import { z } from "zod";

import { FACTORY_POST_MARKER } from "@/server/domain/github-comment";
import { REPLY_FOOTER } from "@/server/domain/github-reply";
import { workListOf } from "@/shared/work-rows";

import { expect, pipelineTest } from "./fixtures";
import {
  addWorkItem,
  listItems,
  patchSettings,
  readItem,
  readRecords,
  readRuns,
  registerProduct,
} from "./support";

const test = pipelineTest({ showcase: false, startsWork: true });

// 全体に許す時間。着手、レビュー、コメントへの答え、再レビュー、起こし直しを含む。
test.describe.configure({ timeout: 240_000 });

// ひとつの段が揃うまで待つ時間。見張りの回を待たない段は、数秒で揃う。
const STEP_MS = 60_000;

const REPOSITORY = "acme/store-web";

// PR に届く GitHub のコメント。ID と `databaseId` は、偽の gh が答える値である。
// どちらも末尾が「?」なので、偽の claude は、コミットせずに答える。
// 2件めは「6桁」を含むので、答えが手元のメモのパスを案内する(`asksForLocalPath`)。
const PLAIN_COMMENT: FakeCommentsFile["comments"][number] = {
  kind: "issue_comment",
  id: "IC_revised_1",
  databaseId: 5101,
  body: "件名の長さに、上限はありますか?",
};
const LOCAL_PATH_COMMENT: FakeCommentsFile["comments"][number] = {
  kind: "issue_comment",
  id: "IC_revised_2",
  databaseId: 5102,
  body: "注文番号が6桁を超えたときは、どうなりますか?",
};
// 偽の gh は、PR の番号を作った順に振る。最初の PR である。
const PR_NUMBER = 1;

const bodySchema = z.object({ body: z.string() });
const subjectSchema = z.object({ subject: z.string() });

// 偽の gh が受けた書き込みの本文を、受けた順に読む。
async function postedBodies(server: IsolatedServer): Promise<string[]> {
  const records = await readRecords(join(server.fakes.ghState, "posted.jsonl"));
  return records.flatMap(
    (record) => bodySchema.safeParse(record).data?.body ?? [],
  );
}

// 偽の gh が受けた、目のリアクションの宛先を読む。
async function reactedSubjects(server: IsolatedServer): Promise<string[]> {
  const records = await readRecords(
    join(server.fakes.ghState, "reactions.jsonl"),
  );
  return records.flatMap(
    (record) => subjectSchema.safeParse(record).data?.subject ?? [],
  );
}

// 偽の gh の PR の置き場に、ファクトリーが作った PR を、ラベルを付けた PR として書く。
// 指摘の行が差分に出るので、レビューの指摘は、差分の行のコメントとして書かれる。
// `checks` は、先頭のコミットの CI の様子である。レビューは、CI が終わるまで着手しない。
async function labelPullRequest(
  server: IsolatedServer,
  labeledAt: string,
  state: "OPEN" | "MERGED",
  checks: "pending" | "success",
): Promise<void> {
  await Bun.write(
    pullRequestsPath(server.fakes.ghState, REPOSITORY),
    `${JSON.stringify({
      pullRequests: [
        {
          id: "PR_store_web_1",
          number: PR_NUMBER,
          labeledAt,
          headSha: await readPullRequestRef(
            server.fakes,
            REPOSITORY,
            PR_NUMBER,
          ),
          state,
          checks,
          files: [
            "src/search/filter-products-by-category-and-stock.ts",
            "src/search/search-box.tsx",
          ],
        },
      ],
    })}\n`,
  );
}

// 元のタスクの状態と、修正の実行の数と、いちばん新しい修正の実行の結果と、実行ごとの返信の投稿の状態を並べる。
async function originSummary(url: string, id: string): Promise<string> {
  const revisions = (await readRuns(url, id)).filter(
    (run) => run.originRunId !== null,
  );
  const posts = revisions.toReversed().map((run) =>
    (run.changeRequest?.entries ?? [])
      .map((entry) => {
        const post = entry.reply?.post;
        if (post === undefined || post === null) return "none";
        return post.reason === null
          ? post.state
          : `${post.state}:${post.reason}`;
      })
      .join(";"),
  );
  return [
    (await readItem(url, id)).status,
    revisions.length,
    revisions[0]?.result ?? "none",
    ...posts,
  ].join(",");
}

test("a work item goes from its start to a merged pull request, and the pieces pass their output on", async ({
  factory,
}) => {
  const { fakes } = factory;
  const github = (name: string) => join(fakes.ghState, name);
  const labeledAt = new Date().toISOString();
  let item = "";
  let review = "";

  await test.step("register a product from the repository candidates and add an item", async () => {
    // 着手を促すのは、自動進行を入れたときと、リポジトリの登録である。タスクの追加は促さない。
    // 追加がその回に間に合わなければ、15秒ごとの回で着手する。
    await patchSettings(factory.url, { autoRun: true });
    const productId = await registerProduct(factory.url, "Wiring", [
      REPOSITORY,
    ]);
    item = await addWorkItem(factory.url, {
      title: "Show the stock count in the product list",
      kind: "feature",
      description: "Show the stock count next to each product.",
      productId,
      repository: REPOSITORY,
    });
  });

  await test.step("the item runs in a real worktree and reaches review with a pull request", async () => {
    await expect
      .poll(
        async () => {
          const [latest] = await readRuns(factory.url, item);
          return {
            status: (await readItem(factory.url, item)).status,
            prNumber: latest?.prNumber,
          };
        },
        { timeout: STEP_MS },
      )
      .toEqual({ status: "in_review", prNumber: PR_NUMBER });
    // 偽の `gh pr create` は、push されたブランチの先を、PR の参照に書く。本物の push が届いていなければ、PR は作れない。
    expect(await readPullRequestRef(fakes, REPOSITORY, PR_NUMBER)).toMatch(
      /^[0-9a-f]{40}$/,
    );
  });

  await test.step("the review waits while the CI of the pull request is running", async () => {
    await labelPullRequest(factory, labeledAt, "OPEN", "pending");
    await patchSettings(factory.url, {
      pullRequestReview: true,
      pullRequestReviewPosting: true,
      reviewFindingFix: false,
    });
    // タスクは足されるが、CI が終わるまで、着手待ちのまま始まらない。
    await expect
      .poll(
        async () => {
          const found = (await listItems(factory.url)).find(
            (listed) => listed.source === "github_pull_request",
          );
          review = found?.id ?? "";
          return found === undefined
            ? null
            : [found.status, found.startBlocker].join(",");
        },
        { timeout: STEP_MS },
      )
      .toBe("todo,ci_running");
    expect(await readRuns(factory.url, review)).toEqual([]);
    // 待つ間も、自分の行は持たず、画面と `afktory list` では、元のタスクの行に入る。
    const { sections } = workListOf(await listItems(factory.url), Date.now());
    expect(
      sections.flatMap(({ rows }) => rows.map(({ work }) => work.id)),
    ).toEqual([item]);
  });

  await test.step("the pull request of the factory becomes a review item and its review is posted once the CI has finished", async () => {
    await labelPullRequest(factory, labeledAt, "OPEN", "success");
    // 待つ間の読み直しは1分に1回なので、起こし直して、すぐ読ませる。
    await factory.restart();
    await expect
      .poll(
        async () => {
          const found = (await listItems(factory.url)).find(
            (listed) => listed.source === "github_pull_request",
          );
          review = found?.id ?? "";
          if (found === undefined) return null;
          const [latest] = await readRuns(factory.url, found.id);
          return latest?.reviewPostState ?? null;
        },
        { timeout: STEP_MS },
      )
      .toBe("posted");
    const posted = await readRecords(github("reviews.jsonl"));
    expect(posted).toHaveLength(1);
    expect(
      bodySchema.parse(posted[0]).body.startsWith(`${FACTORY_POST_MARKER}\n`),
    ).toBe(true);
  });

  await test.step("GitHub comments arrive: the reply with a local path is held, the other is posted", async () => {
    // 2つめの質問は、答えが手元のメモのパスを案内する(偽の claude が、ユーザー名を含む `/srv/<ユーザー名>/notes/...` を書く)。
    const plain = PLAIN_COMMENT;
    const local = LOCAL_PATH_COMMENT;
    const written = (await postedBodies(factory)).length;
    await Bun.write(
      commentsPath(fakes.ghState, PR_NUMBER),
      `${JSON.stringify({
        since: new Date().toISOString(),
        comments: [plain, local],
      })}\n`,
    );
    // 受け取りは、60秒ごとの回で行う。起動の直後の回に受け取らせ、間隔を待たない。
    await factory.restart();
    await expect
      .poll(() => originSummary(factory.url, item), { timeout: STEP_MS })
      .toBe("in_review,1,succeeded,posted;held:local_path");
    // 書かれたのは、1件だけである。手元のパスの返信は、1件も書かれない。
    const added = (await postedBodies(factory)).slice(written);
    expect(added).toHaveLength(1);
    expect(added[0]?.startsWith(`${FACTORY_POST_MARKER}\n`)).toBe(true);
    expect(added[0]?.endsWith(`\n\n${REPLY_FOOTER}`)).toBe(true);
    const everything = (await postedBodies(factory)).join("\n");
    expect(everything).not.toContain(`/srv/${userInfo().username}/`);
    // 受け取ったコメントには、止めた返信の分も、目のリアクションがつく。
    expect(await reactedSubjects(factory)).toEqual(
      expect.arrayContaining([plain.id, local.id]),
    );
  });

  await test.step("a reply to the posted review starts a second review, and it is posted too", async () => {
    const [first] = await readRuns(factory.url, review);
    const reviewId = /pullrequestreview-(\d+)$/.exec(
      first?.reviewPost?.post?.url ?? "",
    )?.[1];
    expect(reviewId).toBeDefined();
    // 書き込める人(共同作業者)が、送ったレビューの最初の指摘に返信する。
    await Bun.write(
      repliesPath(fakes.ghState, PR_NUMBER),
      `${JSON.stringify({
        rootCreatedAt: "2026-12-01T00:00:00.000Z",
        replies: [
          {
            id: "PRRC_reply_1",
            reviewId: Number(reviewId),
            rootIndex: 0,
            authorId: "U_maintainer",
            authorLogin: "maintainer",
            association: "COLLABORATOR",
            body: "空白だけの語は、呼び出し側で除いています。この指摘は、当たらないと思います。",
            path: "src/search/filter-products-by-category-and-stock.ts",
            line: 24,
            createdAt: new Date().toISOString(),
          },
        ],
      })}\n`,
    );
    // 返信を読む見張りの回を、間隔を待たずに流す。「PR のレビュー」を切って入れ直すと、回が流れる。
    await patchSettings(factory.url, { pullRequestReview: false });
    await patchSettings(factory.url, { pullRequestReview: true });
    await expect
      .poll(
        async () => {
          const runs = await readRuns(factory.url, review);
          const [latest] = runs;
          return [
            runs.length,
            latest?.result,
            latest?.reviewPost?.trigger,
            latest?.reviewPostState,
          ].join(",");
        },
        { timeout: STEP_MS },
      )
      .toBe("2,succeeded,reply,posted");
    expect(await readRecords(github("reviews.jsonl"))).toHaveLength(2);
  });

  await test.step("the pull request is merged and the item is done once the checks of the merge commit pass", async () => {
    await labelPullRequest(factory, labeledAt, "MERGED", "success");
    await Bun.write(github(`pr-${PR_NUMBER}`), "MERGED");
    // マージの取り込みは、起動の直後の回で行う。マージのコミットの確かめは、取り込みが書いた後の、次の起動の直後の回で行う。
    // 起こす前の回は、読むタスクがないので、60秒の間隔を待たずに済ませるため、2回起こす。
    await factory.restart();
    await expect
      .poll(async () => (await readItem(factory.url, item)).status, {
        timeout: STEP_MS,
      })
      .toMatch(/^(merge_checking|done)$/);
    await factory.restart();
    await expect
      .poll(
        async () => [
          (await readItem(factory.url, item)).status,
          (await readItem(factory.url, review)).status,
        ],
        { timeout: STEP_MS },
      )
      .toEqual(["done", "done"]);
    expect((await readItem(factory.url, item)).postMerge).toBe("passed");
  });

  await test.step("nothing went outside and no fake is left running", async () => {
    await factory.stopProcess();
    expect(factory.outsideRequests()).toEqual([]);
    expect(
      [...sleepingClaudePids(fakes), ...sleepingCaffeinatePids(fakes)].filter(
        isAlive,
      ),
    ).toEqual([]);
  });
});
