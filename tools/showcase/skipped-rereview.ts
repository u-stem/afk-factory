/**
 * 再レビューを省いて完了にしたレビューの見本。
 *
 * ファクトリーが作った PR のレビューが、決まりに反する指摘(`nits`)だけを書き、元のタスクの修正の実行が、文書とテストだけを変えて、すべて直して push した後の形で足す。
 * 指摘を渡す、修正を始める、省いて完了にする、の3つは、サーバーと同じ保存先を通す。詳細の「もう一度レビューする」が、本物と同じ記録から出るようにするため。
 *
 * 指摘を渡して修正を始めるまでの書き方は、修正を待つレビューの見本(`finding-fix-wait.ts`)も使う。
 *
 * ボタンは、「PR のレビュー」を入れると出る。見本の設定は切なので、開いただけでは出ない(`docs/development/preview.md`)。
 */

import { fakeNodeId } from "@tools/fakes/fake-gh";

import {
  FINDING_FIX_LIMIT,
  type ReviewReport,
} from "@/server/domain/pull-request-review";
import { createSqliteChangeRequestRepository } from "@/server/infrastructure/db/sqlite-change-request-repository";
import { createSqliteFixRereviewStore } from "@/server/infrastructure/db/sqlite-fix-rereview-store";
import { createSqlitePullRequestIntakeStore } from "@/server/infrastructure/db/sqlite-pull-request-intake-store";
import { createSqlitePullRequestReviewStore } from "@/server/infrastructure/db/sqlite-pull-request-review-store";
import { createSqliteReplyPostStore } from "@/server/infrastructure/db/sqlite-reply-post-store";
import { createSqliteReviewHandoffStore } from "@/server/infrastructure/db/sqlite-review-handoff-store";

import { type ShowcaseContext, stableId } from "./context";
import { prRunChanges } from "./implementation";

const SHA = (seed: string) => seed.repeat(40).slice(0, 40);

const ORIGIN_KEY = "nits-fixed";
const REVIEW_KEY = "review-nits-fixed";

/**
 * 見本の PR。`headSha` は、修正の実行が push したコミットである。
 *
 * 操作のテスト(`e2e/interactions/rereview-request.e2e.ts`)が、同じ PR を、偽の gh の置き場に書く。
 */
export const SKIPPED_REREVIEW_PULL_REQUEST = {
  id: "PR_store_web_78",
  repository: "acme/store-web",
  number: 78,
  labeledAt: "2026-12-02T11:30:00.000Z",
  headSha: SHA("d"),
} as const;

/** レビューのタスクの題。 */
export const SKIPPED_REREVIEW_TITLE = "acme/store-web#78 のレビュー";

// 元のタスクの実行が push した、レビューを受けたコミットの種。
const REVIEWED_SEED = "7";

const FINDINGS = [
  {
    path: "docs/orders.md",
    line: 24,
    label: "nits",
    depth: null,
    aspect: null,
    title: "文書が、前の並べ替えの順を言っている",
    body: "新しい順に変えたので、「古い順に並ぶ」と書いた行が合わない。",
    checked: [],
  },
  {
    path: "src/orders/order-list.test.tsx",
    line: 41,
    label: "nits",
    depth: null,
    aspect: null,
    title: "同じ時刻の注文の順を、確かめるテストがない",
    body: "テストの決まりは、並べ替えに、同じ値の場合のテストを求めている。",
    checked: [],
  },
] as const satisfies ReviewReport["findings"];

// 修正の実行が、指摘ごとに返した答え。並びは、`FINDINGS` と同じ。
const REPLIES = [
  "`docs/orders.md` に書いてあった「古い順に並ぶ」を、「新しい順に並ぶ」に直しました。\n\n同じ文書の、前後の行も読みました。ほかに、前の順を言う行はありません。",
  "同じ時刻の注文が2件あるときの順を確かめるテストを、`src/orders/order-list.test.tsx` に足しました。\n\n- 時刻が同じなら、注文の番号の大きい順に並ぶ\n- 並べ替えを外すと、このテストは落ちる",
] as const;

/** ファクトリーが作った PR と、そのレビューの見本の値。 */
type ReviewedPullRequestSpec = {
  /** 元のタスクの鍵。実行の鍵は、`<鍵>-1`(PR を作った実行)と `<鍵>-revision-1`(修正の実行)にする。 */
  readonly originKey: string;
  readonly originTitle: string;
  readonly originDescription: string;
  /** レビューのタスクの鍵。 */
  readonly reviewKey: string;
  readonly reviewTitle: string;
  readonly pullRequest: {
    readonly id: string;
    readonly repository: string;
    readonly number: number;
    readonly labeledAt: string;
  };
  /** レビューを受けたコミットの種。40回並べて、コミットの SHA にする。 */
  readonly reviewedSeed: string;
  readonly report: Pick<ReviewReport, "summary" | "findings" | "checked">;
  /** 元のタスクを登録したのは、今から何分前か。修正の実行は、その45分後に始まる。 */
  readonly createdAgoMinutes: number;
};

/** 指摘を渡して始めた修正の実行。 */
type StartedFix = {
  readonly reviewRunId: string;
  readonly fixRunId: string;
  readonly fixRunKey: string;
};

/**
 * 元のタスクが作った PR を、レビューのタスクがレビューし、指摘を元のタスクに渡して、修正の実行を始めた形を足す。
 *
 * 修正の実行は、進行中のまま返す。見本に進行中の実行は残せないので、呼ぶ側が、終わらせるか一時停止にする。
 *
 * @param context 見本を書く道具。
 * @param spec PR とレビューの値。
 * @returns 始めた修正の実行と、レビューの実行。
 */
export function seedFindingFixStart(
  context: ShowcaseContext,
  spec: ReviewedPullRequestSpec,
): StartedFix {
  const { addItem, addRun, move, ago, db } = context;
  const { originKey, reviewKey, pullRequest } = spec;
  const created = spec.createdAgoMinutes;
  const reviewedSha = SHA(spec.reviewedSeed);
  const url = `https://github.com/${pullRequest.repository}/pull/${pullRequest.number}`;

  addItem(originKey, {
    title: spec.originTitle,
    kind: "feature",
    description: spec.originDescription,
    product: "store",
    repository: pullRequest.repository,
    createdAgoMinutes: created,
  });
  const originRunKey = `${originKey}-1`;
  const originChanges = prRunChanges({
    repository: pullRequest.repository,
    number: pullRequest.number,
    seed: spec.reviewedSeed,
  });
  const originRunId = addRun(originKey, originRunKey, {
    repository: pullRequest.repository,
    startedAgoMinutes: created - 10,
    durationMinutes: 14,
    result: "succeeded",
    costUsd: 1.1,
    changes: originChanges,
  });
  move(originKey, "todo", "running", {
    reason: "start",
    agoMinutes: created - 10,
    runKey: originRunKey,
  });
  move(originKey, "running", "in_review", {
    reason: "pr_created",
    agoMinutes: created - 24,
    runKey: originRunKey,
  });

  // レビューのタスクは、サーバーが足すときと同じく、PR のリポジトリからプロダクトを決めた形にする。
  const item = context.newItem(reviewKey, {
    title: spec.reviewTitle,
    kind: "review",
    product: "store",
    repository: pullRequest.repository,
    source: "github_pull_request",
    createdAgoMinutes: created - 30,
  });
  const added = createSqlitePullRequestIntakeStore(db).addItem({
    item,
    pullRequest: {
      id: pullRequest.id,
      repository: pullRequest.repository,
      repositoryId: fakeNodeId(pullRequest.repository),
      number: pullRequest.number,
      url,
    },
    triggeredAt: new Date(pullRequest.labeledAt),
    headSha: reviewedSha,
    at: item.createdAt,
  });
  if (added !== "added") throw new Error(`Could not add review ${reviewKey}`);
  context.register(reviewKey, item.id);
  const reviewRunKey = `${reviewKey}-1`;
  const report: ReviewReport = {
    outcome: "reviewed",
    stopReason: null,
    ...spec.report,
    unverified: [],
    ciFailed: false,
    aspects: null,
    headSha: reviewedSha,
    mode: "executing",
    executed: true,
    ranPrCode: null,
    previous: null,
    unstructured: false,
    truncated: false,
  };
  const reviewRunId = addRun(reviewKey, reviewRunKey, {
    repository: pullRequest.repository,
    branch: `review/${pullRequest.number}`,
    startedAgoMinutes: created - 35,
    durationMinutes: 6,
    result: "succeeded",
    phase: "reporting",
    costUsd: 0.6,
    changes: { reviewReport: report },
  });
  move(reviewKey, "todo", "running", {
    reason: "start",
    agoMinutes: created - 35,
    runKey: reviewRunKey,
  });
  move(reviewKey, "running", "reported", {
    reason: "reported",
    agoMinutes: created - 41,
    runKey: reviewRunKey,
  });
  const reviews = createSqlitePullRequestReviewStore(db);
  reviews.record({
    id: stableId("review", reviewKey),
    pullRequestId: pullRequest.id,
    runId: reviewRunId,
    headSha: reviewedSha,
    viewerLogin: "kumo-labs",
    configSha: SHA("2"),
    mode: "executing",
    allowedMode: "executing",
    trigger: "label",
    draftPolicy: "others",
    createdAt: ago(created - 35),
  });
  reviews.settle(reviewRunId, { executed: true, stopReason: null });

  const originId = context.itemId(originKey);
  const requestId = stableId("change-request", originKey);
  const handed = createSqliteReviewHandoffStore(db).handOff({
    runId: reviewRunId,
    pullRequestId: pullRequest.id,
    workItemId: originId,
    originRunId,
    reviewedHeadSha: reviewedSha,
    entries: spec.report.findings.map((finding, index) => ({
      id: stableId("change-request-entry", `${originKey}:${index}`),
      kind: "review_finding" as const,
      body: `${finding.title}\n\n${finding.body}`,
      github: null,
      finding: {
        reviewRunId,
        index,
        reviewedHeadSha: reviewedSha,
        label: finding.label,
        depth: null,
        aspect: null,
        path: finding.path,
        line: finding.line,
        title: finding.title,
      },
    })),
    carried: [],
    newRequestId: requestId,
    maxEntries: 50,
    roundLimit: FINDING_FIX_LIMIT,
    at: ago(created - 43),
  });
  if (handed.kind !== "created") {
    throw new Error(`Could not hand off the findings of ${reviewKey}`);
  }

  const fixRunKey = `${originKey}-revision-1`;
  const fixRunId = stableId("run", fixRunKey);
  context.ids.runs[fixRunKey] = fixRunId;
  const started = context.items.startRevision({
    requestId,
    run: {
      id: fixRunId,
      workItemId: originId,
      attempt: 2,
      repository: pullRequest.repository,
      branch: `showcase/${originKey}`,
      startedAt: ago(created - 45),
      extensionRepository: null,
      extensionSha: null,
      originRunId,
      continuesRunId: null,
      startSha: reviewedSha,
      prNumber: originChanges.prNumber,
      prUrl: originChanges.prUrl,
      defaultBranch: originChanges.defaultBranch,
    },
    change: {
      at: ago(created - 45),
      actor: "factory",
      reason: "change_requested",
      runId: fixRunId,
    },
  });
  if (!started) throw new Error(`Could not start a revision: ${fixRunKey}`);
  return { reviewRunId, fixRunId, fixRunKey };
}

// 指摘ごとの答えと、GitHub への返信の記録を書く。
// 2件目のスレッドは、ほかの人の返信があるので、解決していない。詳細の「状況」のタブで、行を閉じていても見える知らせの見本にする。
function answerFindings(
  { db, runId }: ShowcaseContext,
  fixRunId: string,
  at: Date,
): void {
  const requests = createSqliteChangeRequestRepository(db);
  const request = requests.findByRunId(fixRunId);
  if (request === undefined) throw new Error(`No request of run ${fixRunId}`);
  requests.recordReplies(
    request.entries.map((entry, index) => ({
      entryId: entry.id,
      kind: "fix",
      body: REPLIES[index] ?? "指摘のとおりに直しました。",
    })),
    at,
  );
  const posts = createSqliteReplyPostStore(db);
  const targets = request.entries.map((entry) => ({
    requestId: request.id,
    entryId: entry.id,
  }));
  posts.beginAll(
    targets.map((target) => ({
      target,
      id: stableId("reply-post", target.entryId),
    })),
    at,
  );
  for (const [index, target] of targets.entries()) {
    posts.complete(
      target,
      {
        nodeId: `PRRC_store_web_78_${index}`,
        url: `https://github.com/${SKIPPED_REREVIEW_PULL_REQUEST.repository}/pull/${SKIPPED_REREVIEW_PULL_REQUEST.number}#discussion_r${7800 + index}`,
        kind: "review_comment",
        originRunId: runId(`${ORIGIN_KEY}-1`),
      },
      at,
    );
    if (index === 0) posts.completeResolve(target.entryId, null, at);
    else posts.skipResolve(target.entryId, "thread_has_replies", at);
  }
}

/**
 * 元のタスクと、再レビューを省いて完了にしたレビューのタスクを足す。
 *
 * @param context 見本を書く道具。
 */
export function seedSkippedRereview(context: ShowcaseContext): void {
  const { runs, move, ago, db } = context;
  const { reviewRunId, fixRunId, fixRunKey } = seedFindingFixStart(context, {
    originKey: ORIGIN_KEY,
    originTitle: "注文の一覧を、新しい順に並べる",
    originDescription: "注文の一覧が、古い順に並ぶ。新しい順に変える。",
    reviewKey: REVIEW_KEY,
    reviewTitle: SKIPPED_REREVIEW_TITLE,
    pullRequest: SKIPPED_REREVIEW_PULL_REQUEST,
    reviewedSeed: REVIEWED_SEED,
    report: {
      summary: "注文の一覧を、新しい順に並べる変更。動きに問題はない。",
      findings: FINDINGS,
      checked: ["注文が同じ時刻に並ぶときの順"],
    },
    createdAgoMinutes: 400,
  });

  // 修正の実行がすべて直して push し、再レビューを省いて完了にする。
  const fixedAt = ago(349);
  runs.update(fixRunId, {
    result: "succeeded",
    phase: "publishing",
    costUsd: 0.4,
    activeMs: 6 * 60 * 1000,
    finishedAt: fixedAt,
    pushedSha: SKIPPED_REREVIEW_PULL_REQUEST.headSha,
  });
  answerFindings(context, fixRunId, fixedAt);
  move(ORIGIN_KEY, "running", "in_review", {
    reason: "pr_updated",
    agoMinutes: 349,
    runKey: fixRunKey,
  });
  const finished = createSqliteFixRereviewStore(db).finishWithoutRereview({
    reviewRunId,
    fixRunId,
    reviewItemId: context.itemId(REVIEW_KEY),
    at: ago(348),
  });
  if (finished !== "finished") {
    throw new Error(`Could not finish ${REVIEW_KEY}: ${finished}`);
  }
}
