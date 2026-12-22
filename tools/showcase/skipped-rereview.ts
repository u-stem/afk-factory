/**
 * 再レビューを省いて完了にしたレビューの見本。
 *
 * ファクトリーが作った PR のレビューが、細かい指摘(`nits`)だけを書き、元の項目の修正の実行が、すべて直して push した後の形で足す。
 * 指摘を渡す、修正を始める、省いて完了にする、の3つは、サーバーと同じ保存先を通す。詳細の「もう一度レビューする」が、本物と同じ記録から出るようにするため。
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

/** レビューの項目の題。 */
export const SKIPPED_REREVIEW_TITLE = "acme/store-web#78 のレビュー";

const REVIEWED_SHA = SHA("7");

const FINDINGS = [
  {
    path: "src/orders/order-list.tsx",
    line: 24,
    label: "nits",
    title: "変数の名前が、中身と合っていない",
    body: "`items` には注文が入る。`orders` にすると、後の行と揃う。",
    checked: [],
  },
  {
    path: "src/orders/order-list.tsx",
    line: 41,
    label: "nits",
    title: "コメントが、前の並べ替えの順を言っている",
    body: "新しい順に変えたので、「古い順」と書いたコメントが合わない。",
    checked: [],
  },
] as const satisfies ReviewReport["findings"];

const REPORT: ReviewReport = {
  outcome: "reviewed",
  stopReason: null,
  summary: "注文の一覧を、新しい順に並べる変更。動きに問題はない。",
  findings: FINDINGS,
  unverified: [],
  checked: ["注文が同じ時刻に並ぶときの順"],
  ciFailed: false,
  headSha: REVIEWED_SHA,
  mode: "executing",
  executed: true,
  ranPrCode: null,
  previous: null,
  unstructured: false,
  truncated: false,
};

/**
 * 元の項目と、再レビューを省いて完了にしたレビューの項目を足す。
 *
 * @param context 見本を書く道具。
 */
export function seedSkippedRereview(context: ShowcaseContext): void {
  const { addItem, addRun, move, ago, db } = context;
  const pullRequest = SKIPPED_REREVIEW_PULL_REQUEST;
  const url = `https://github.com/${pullRequest.repository}/pull/${pullRequest.number}`;

  addItem(ORIGIN_KEY, {
    title: "注文の一覧を、新しい順に並べる",
    kind: "feature",
    description: "注文の一覧が、古い順に並ぶ。新しい順に変える。",
    product: "store",
    repository: pullRequest.repository,
    createdAgoMinutes: 400,
  });
  const originRunKey = `${ORIGIN_KEY}-1`;
  const originChanges = prRunChanges({
    repository: pullRequest.repository,
    number: pullRequest.number,
    seed: "7",
  });
  addRun(ORIGIN_KEY, originRunKey, {
    repository: pullRequest.repository,
    startedAgoMinutes: 390,
    durationMinutes: 14,
    result: "succeeded",
    costUsd: 1.1,
    changes: originChanges,
  });
  move(ORIGIN_KEY, "todo", "running", {
    reason: "start",
    agoMinutes: 390,
    runKey: originRunKey,
  });
  move(ORIGIN_KEY, "running", "in_review", {
    reason: "pr_created",
    agoMinutes: 376,
    runKey: originRunKey,
  });

  // レビューの項目は、サーバーが足すときと同じく、PR のリポジトリからプロダクトを決めた形にする。
  const item = context.newItem(REVIEW_KEY, {
    title: SKIPPED_REREVIEW_TITLE,
    kind: "review",
    product: "store",
    repository: pullRequest.repository,
    source: "github_pull_request",
    createdAgoMinutes: 370,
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
    headSha: REVIEWED_SHA,
    at: item.createdAt,
  });
  if (added !== "added") throw new Error(`Could not add review ${REVIEW_KEY}`);
  context.register(REVIEW_KEY, item.id);
  const reviewRunKey = `${REVIEW_KEY}-1`;
  const reviewRunId = addRun(REVIEW_KEY, reviewRunKey, {
    repository: pullRequest.repository,
    branch: `review/${pullRequest.number}`,
    startedAgoMinutes: 365,
    durationMinutes: 6,
    result: "succeeded",
    phase: "reporting",
    costUsd: 0.6,
    changes: {
      reviewReport: REPORT,
      prNumber: pullRequest.number,
      prUrl: url,
    },
  });
  move(REVIEW_KEY, "todo", "running", {
    reason: "start",
    agoMinutes: 365,
    runKey: reviewRunKey,
  });
  move(REVIEW_KEY, "running", "reported", {
    reason: "reported",
    agoMinutes: 359,
    runKey: reviewRunKey,
  });
  const reviews = createSqlitePullRequestReviewStore(db);
  reviews.record({
    id: stableId("review", REVIEW_KEY),
    pullRequestId: pullRequest.id,
    runId: reviewRunId,
    headSha: REVIEWED_SHA,
    viewerLogin: "kumo-labs",
    configSha: SHA("2"),
    mode: "executing",
    trigger: "label",
    draftPolicy: "others",
    createdAt: ago(365),
  });
  reviews.settle(reviewRunId, { executed: true, stopReason: null });

  fixFindings(context, { originRunKey, reviewRunId, originChanges });
}

// 指摘を元の項目に渡し、修正の実行がすべて直して push し、再レビューを省いて完了にする。
function fixFindings(
  context: ShowcaseContext,
  input: {
    readonly originRunKey: string;
    readonly reviewRunId: string;
    readonly originChanges: ReturnType<typeof prRunChanges>;
  },
): void {
  const { items, runs, move, ago, db } = context;
  const { reviewRunId, originChanges } = input;
  const originId = context.itemId(ORIGIN_KEY);
  const originRunId = context.runId(input.originRunKey);
  const requestId = stableId("change-request", ORIGIN_KEY);
  const handed = createSqliteReviewHandoffStore(db).handOff({
    runId: reviewRunId,
    pullRequestId: SKIPPED_REREVIEW_PULL_REQUEST.id,
    workItemId: originId,
    originRunId,
    reviewedHeadSha: REVIEWED_SHA,
    entries: FINDINGS.map((finding, index) => ({
      id: stableId("change-request-entry", `${ORIGIN_KEY}:${index}`),
      kind: "review_finding" as const,
      body: `${finding.title}\n\n${finding.body}`,
      github: null,
      finding: {
        reviewRunId,
        index,
        reviewedHeadSha: REVIEWED_SHA,
        label: finding.label,
        path: finding.path,
        line: finding.line,
        title: finding.title,
      },
    })),
    carried: [],
    newRequestId: requestId,
    maxEntries: 50,
    roundLimit: FINDING_FIX_LIMIT,
    at: ago(357),
  });
  if (handed.kind !== "created") {
    throw new Error(`Could not hand off the findings of ${REVIEW_KEY}`);
  }

  const fixRunKey = `${ORIGIN_KEY}-revision-1`;
  const fixRunId = stableId("run", fixRunKey);
  context.ids.runs[fixRunKey] = fixRunId;
  const started = items.startRevision({
    requestId,
    run: {
      id: fixRunId,
      workItemId: originId,
      attempt: 2,
      repository: SKIPPED_REREVIEW_PULL_REQUEST.repository,
      branch: `showcase/${ORIGIN_KEY}`,
      startedAt: ago(355),
      extensionRepository: null,
      extensionSha: null,
      originRunId,
      continuesRunId: null,
      startSha: REVIEWED_SHA,
      prNumber: originChanges.prNumber,
      prUrl: originChanges.prUrl,
      defaultBranch: originChanges.defaultBranch,
    },
    change: {
      at: ago(355),
      actor: "factory",
      reason: "change_requested",
      runId: fixRunId,
    },
  });
  if (!started) throw new Error(`Could not start a revision: ${fixRunKey}`);
  const fixedAt = ago(349);
  runs.update(fixRunId, {
    result: "succeeded",
    phase: "publishing",
    costUsd: 0.4,
    activeMs: 6 * 60 * 1000,
    finishedAt: fixedAt,
    pushedSha: SKIPPED_REREVIEW_PULL_REQUEST.headSha,
  });
  const requests = createSqliteChangeRequestRepository(db);
  requests.recordReplies(
    (requests.findByRunId(fixRunId)?.entries ?? []).map((entry) => ({
      entryId: entry.id,
      kind: "fix",
      body: "指摘のとおりに直しました。",
    })),
    fixedAt,
  );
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
