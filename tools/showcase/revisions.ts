/**
 * 修正の依頼の見本。確認待ちのタスクに、人が出した依頼と、その修正の実行を、終わった形で足す。
 *
 * 依頼は、すべて実行を始めた後の形にする。並んでいる依頼(実行を始めていない依頼)は足さない。
 * 人の頼んだ作業は、自動実行が切でも着手されるので、並んだ依頼を持つ見本は、サーバーが作業を始めてしまう。
 * 並んだ依頼を持つ画面は、パイプラインの通しのテストで確かめる。
 */

import { REVISION_REQUESTS, STORE_WORK_ITEMS } from "@tools/showcase/seed";

import type { ChangeRequestReplyKind } from "@/server/domain/change-request";
import type { FailureKind } from "@/server/domain/run";
import { createSqliteChangeRequestRepository } from "@/server/infrastructure/db/sqlite-change-request-repository";

import { type ShowcaseContext, stableId } from "./context";
import { addLaunches, REVISED_LAUNCHES } from "./launches";
import { type LaunchSpec, runLogLines } from "./logs";

const STORE_WEB = "acme/store-web";
const SHA = (seed: string) => seed.repeat(40).slice(0, 40);

/** マージした `answered` の PR のマージのコミット。監査が写す。 */
export const ANSWERED_MERGE_COMMIT = SHA("c");

/** 1つの依頼とその修正の実行の見本の値。 */
type Revision = {
  /** 依頼を出したタスクの鍵。 */
  readonly itemKey: string;
  /** 依頼を出した時刻(今から遡る分)。 */
  readonly agoMinutes: number;
  /** 依頼の中身。画面で打った文。 */
  readonly bodies: readonly string[];
  /** 修正の実行が、中身に返した答えの種別と文。失敗した実行は答えない。 */
  readonly replies?: readonly {
    readonly kind: ChangeRequestReplyKind;
    readonly body: string;
  }[];
  /** 修正の実行の終わり方。 */
  readonly outcome: "pushed" | "answered" | "declined" | FailureKind;
  /** 既定のブランチとの衝突の解消も載せた実行が持つ、マージする前の PR の先頭。省くと、載せていない。 */
  readonly merged?: { readonly conflictHeadSha: string } | undefined;
};

/** PR を作った成功の実行を持つタスクを足す。確認待ちで終える。 */
function addPullRequestItem(
  context: ShowcaseContext,
  input: {
    readonly key: string;
    readonly title: string;
    readonly kind: "feature" | "bug" | "chore";
    readonly description: string;
    readonly number: number;
    readonly agoMinutes: number;
  },
): void {
  const { addItem, addRun, move } = context;
  addItem(input.key, {
    title: input.title,
    kind: input.kind,
    description: input.description,
    product: "store",
    repository: STORE_WEB,
    createdAgoMinutes: input.agoMinutes + 40,
  });
  const runKey = `${input.key}-1`;
  addRun(input.key, runKey, {
    repository: STORE_WEB,
    startedAgoMinutes: input.agoMinutes + 30,
    durationMinutes: 14,
    result: "succeeded",
    costUsd: 1.6,
    changes: {
      sessionId: `showcase-session-${input.number}`,
      prNumber: input.number,
      prUrl: `https://github.com/${STORE_WEB}/pull/${input.number}`,
      startSha: SHA("a"),
      defaultBranch: "main",
      pushedSha: SHA("b"),
      humanCommitCount: 0,
    },
  });
  move(input.key, "todo", "running", {
    reason: "start",
    agoMinutes: input.agoMinutes + 30,
    runKey,
  });
  move(input.key, "running", "in_review", {
    reason: "pr_created",
    agoMinutes: input.agoMinutes + 16,
    runKey,
  });
}

/** 依頼を足し、実行を始め、終わらせて、タスクを確認待ちへ戻す。 */
function reviseOnce(
  context: ShowcaseContext,
  revision: Revision,
  sequence: number,
): string {
  const { items, runs, ago } = context;
  const requests = createSqliteChangeRequestRepository(context.db);
  const origin = runs.findById(context.runId(`${revision.itemKey}-1`));
  if (
    origin === undefined ||
    origin.prNumber === null ||
    origin.prUrl === null
  ) {
    throw new Error(`No pull request run for ${revision.itemKey}`);
  }
  const requestId = stableId(
    "change-request",
    `${revision.itemKey}:${sequence}`,
  );
  const requestedAt = ago(revision.agoMinutes);
  requests.add({
    id: requestId,
    workItemId: context.itemId(revision.itemKey),
    originRunId: origin.id,
    requestedAt,
    entries: revision.bodies.map((body, index) => ({
      id: stableId("change-request-entry", `${requestId}:${index}`),
      kind: "screen" as const,
      body,
      github: null,
    })),
  });
  const runKey = `${revision.itemKey}-revision-${sequence}`;
  const runId = stableId("run", runKey);
  context.ids.runs[runKey] = runId;
  const started = items.startRevision({
    requestId,
    run: {
      id: runId,
      workItemId: context.itemId(revision.itemKey),
      attempt: sequence + 1,
      repository: origin.repository,
      branch: origin.branch,
      startedAt: requestedAt,
      extensionRepository: null,
      extensionSha: null,
      originRunId: origin.id,
      continuesRunId: null,
      startSha: origin.pushedSha ?? SHA("b"),
      prNumber: origin.prNumber,
      prUrl: origin.prUrl,
      defaultBranch: "main",
    },
    change: {
      at: requestedAt,
      actor: "human",
      reason: "change_requested",
      runId,
    },
  });
  if (!started) throw new Error(`Could not start a revision: ${runKey}`);
  const finishedAt = new Date(requestedAt.getTime() + 9 * 60 * 1000);
  const { outcome } = revision;
  const succeeded =
    outcome === "pushed" || outcome === "answered" || outcome === "declined";
  runs.update(runId, {
    result: succeeded ? "succeeded" : "failed",
    phase: "publishing",
    costUsd: 0.7,
    activeMs: 9 * 60 * 1000,
    finishedAt,
    ...(outcome === "pushed" ? { pushedSha: SHA("d") } : {}),
    ...revision.merged,
    ...(succeeded
      ? {}
      : {
          failureKind: outcome,
          failureDetail: "The pull request branch moved",
        }),
  });
  const replies = revision.replies ?? [];
  const entries = requests.findByRunId(runId)?.entries ?? [];
  requests.recordReplies(
    entries.flatMap((entry, index) => {
      const reply = replies[index];
      return reply === undefined
        ? []
        : [{ entryId: entry.id, kind: reply.kind, body: reply.body }];
    }),
    finishedAt,
  );
  context.move(revision.itemKey, "running", "in_review", {
    agoMinutes: revision.agoMinutes - 9,
    runKey,
    reason:
      outcome === "pushed"
        ? "pr_updated"
        : outcome === "answered"
          ? "request_answered"
          : outcome === "declined"
            ? "request_declined"
            : outcome,
  });
  return runKey;
}

// 作業ごとに違うモデルで動いた起動の、作業ログの行。答えを書く起動と本文を確かめる起動は、文だけを書く。
function revisedLaunchSpec({
  label,
  key,
}: (typeof REVISED_LAUNCHES)[number]): LaunchSpec {
  const marker = { label, key };
  switch (label) {
    case "implementing":
      return { marker, flavor: "revision", question: null };
    case "replying":
      return { marker, flavor: null, question: "依頼のとおりに直しました。" };
    case "claim_checking":
      return {
        marker,
        flavor: null,
        question: "本文の主張は、どれも記録と合っています。",
      };
  }
}

/**
 * 修正の依頼を持つタスクを足す。
 *
 * @param context 見本を書く道具。
 */
export async function seedRevisions(context: ShowcaseContext): Promise<void> {
  const { move, ago } = context;
  // 作業ログを書く、修正の実行。
  const logged: { runKey: string; title: string; agoMinutes: number }[] = [];

  // 3回続けて依頼を出して、そのつど直したタスク。
  addPullRequestItem(context, {
    key: "revised",
    title: STORE_WORK_ITEMS.revised.title,
    kind: "feature",
    description: STORE_WORK_ITEMS.revised.description,
    number: 110,
    agoMinutes: 60 * 12,
  });
  REVISION_REQUESTS.revised.forEach((body, index) => {
    const runKey = reviseOnce(
      context,
      {
        itemKey: "revised",
        agoMinutes: 60 * 11 - index * 90,
        bodies: [body],
        replies: [{ kind: "fix", body: "依頼のとおりに直しました。" }],
        outcome: "pushed",
        // 最後の回だけ、頼まれていない衝突の解消も載せる。
        merged:
          index === REVISION_REQUESTS.revised.length - 1
            ? { conflictHeadSha: SHA("d") }
            : undefined,
      },
      index + 1,
    );
    logged.push({
      runKey,
      title: STORE_WORK_ITEMS.revised.title,
      agoMinutes: 60 * 11 - index * 90,
    });
  });

  // ブランチの履歴が書き換えられて、修正の実行が失敗したタスク。
  addPullRequestItem(context, {
    key: "failed-revision",
    title: STORE_WORK_ITEMS.failedRevision.title,
    kind: "bug",
    description: STORE_WORK_ITEMS.failedRevision.description,
    number: 111,
    agoMinutes: 60 * 10,
  });
  reviseOnce(
    context,
    {
      itemKey: "failed-revision",
      agoMinutes: 60 * 8,
      bodies: [REVISION_REQUESTS.failedRevision],
      outcome: "branch_diverged",
    },
    1,
  );

  // 質問に答えただけで、PR がマージされて完了になったタスク。後から不具合が見つかる。
  addPullRequestItem(context, {
    key: "answered",
    title: "商品の一覧の並べ替えの順を、サーバーで決める",
    kind: "feature",
    description: "並べ替えの順は、検索の条件と一緒に API へ渡す。",
    number: 32,
    agoMinutes: 60 * 60,
  });
  reviseOnce(
    context,
    {
      itemKey: "answered",
      agoMinutes: 60 * 58,
      bodies: [REVISION_REQUESTS.answered],
      replies: [
        {
          kind: "answer",
          body: "合計に送料を足す処理は、`cartTotal()` で行っています。",
        },
      ],
      outcome: "answered",
    },
    1,
  );
  // マージするのは、このタスクだけである。マージしたときに、マージのコミットが決まる。
  context.runs.update(context.runId("answered-1"), {
    mergeCommitSha: ANSWERED_MERGE_COMMIT,
  });
  move("answered", "in_review", "merge_checking", {
    reason: "pr_merged",
    agoMinutes: 60 * 50,
    runKey: "answered-1",
  });
  context.recordPostMergeCi("answered-1", "passed", 60 * 50 - 10);

  // 頼みを見送って、PR が閉じられて中止になったタスク。
  addPullRequestItem(context, {
    key: "declined",
    title: "商品の画像の読み込みを、遅延読み込みにする",
    kind: "chore",
    description: "",
    number: 113,
    agoMinutes: 60 * 70,
  });
  reviseOnce(
    context,
    {
      itemKey: "declined",
      agoMinutes: 60 * 68,
      bodies: [REVISION_REQUESTS.declined],
      replies: [
        {
          kind: "decline",
          body: "この PR の範囲を超える書き直しなので、見送ります。",
        },
      ],
      outcome: "declined",
    },
    1,
  );
  move("declined", "in_review", "canceled", {
    reason: "pr_closed",
    agoMinutes: 60 * 60,
    runKey: "declined-1",
  });

  // 完了したタスクを原因として結んだ、不具合のタスク。保留のまま、着手の順に流れない。
  context.addItem("defect", {
    title: STORE_WORK_ITEMS.defect.title,
    kind: "bug",
    description: STORE_WORK_ITEMS.defect.description,
    product: "store",
    repository: STORE_WEB,
    causedBy: "answered",
    createdAgoMinutes: 60 * 17,
  });
  move("defect", "todo", "on_hold", {
    reason: "hold",
    actor: "human",
    agoMinutes: 60 * 16,
  });

  // 作業ログのタブ。3回の修正の実行を、回を選ぶ欄で切り替える。
  await context.writeRunLog("revised-1", (folder) =>
    runLogLines({
      folder,
      title: STORE_WORK_ITEMS.revised.title,
      startedAt: ago(60 * 12 + 30),
      launches: [{ flavor: "implement", question: null }],
    }),
  );
  for (const { runKey, title, agoMinutes } of logged) {
    // 一番新しい回だけ、作業ごとに違うモデルで動いた起動を並べる。
    const perStage = runKey === logged.at(-1)?.runKey;
    if (perStage) addLaunches(context, runKey, REVISED_LAUNCHES);
    await context.writeRunLog(runKey, (folder) =>
      runLogLines({
        folder,
        title,
        startedAt: ago(agoMinutes),
        launches: perStage
          ? REVISED_LAUNCHES.map(revisedLaunchSpec)
          : [{ flavor: "revision", question: null }],
      }),
    );
  }
}
