/**
 * 統計の画面の推移の見本。見本が足した、今日だけの数字に、過去の PR とレビューを足す。
 *
 * 見本が先に足した活動は、すべて今日の区切りに入る。そのままでは、折れ線も、大きな数字の下の小さな推移も、描けない。
 * 今から1日から26日前の、終わった PR と、始めた実行と、レビューを、見本の DB に直に書く。数字を読む表と列は、
 * 統計の読み出し(`sqlite-metrics-source.ts`)が読むものと同じである。
 * - 終わった PR: 実装のタスクと、その実行と、状態の履歴(確認待ちへ、マージか閉じるへ)。費用は実行に、確認待ちの時間は履歴の間に書く
 * - 止まった実行: 失敗した実行を持つタスク
 * - レビュー: レビューのタスクと、報告を残した実行
 * - モデルの呼び出し: マージした PR の実行の起動と、その呼び出しの記録。effort の違う行と、effort の記録がない行と、記録が届かない起動を持つ
 * - 渡した指摘: レビューの指摘を、マージした PR に渡した依頼と、直した実行
 *
 * 足す日には、わざと空きを作る。値のない区切りを、線がまたぎ、0 にならないことを見せるため。
 * 直近の7日は、6、4、3、1日前に PR を足し、5日前と2日前を空ける。
 * 足したタスクは、削除の印を付けて、一覧と履歴には並べない。数字は、削除したタスクも数える。
 * 変更の要約は、1件を除くすべての PR と、レビューに持たせる。「品質」のタブの表が、変更の大きさごとに分かれて見える。
 * 後からの不具合は、大きい変更の2件だけに結ぶ。大きさによる偏りを、表の棒で見せるため。
 */

import { eq, sql } from "drizzle-orm";

import type { ChangeSummary } from "@/server/domain/change-summary";
import type {
  FindingLabel,
  ReviewReport,
} from "@/server/domain/pull-request-review";
import type { ReviewFlagKind } from "@/server/domain/review-flags";
import type { CloseReason } from "@/server/domain/run";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import {
  changeRequestEntries,
  changeRequests,
  reviewFindingHandoffs,
  runApiCalls,
  runLaunches,
  runs,
  workItemStatusChanges,
} from "@/server/infrastructure/db/schema";
import { createSqliteRunRepository } from "@/server/infrastructure/db/sqlite-run-repository";
import { createSqliteWorkItemRepository } from "@/server/infrastructure/db/sqlite-work-item-repository";
import { jstDayOf, jstDayStart } from "@/shared/calendar-day";

const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

const REPOSITORY = "acme/store-web";

/** 足す終わった PR 1件。`daysAgo` は、終わった日の、今から遡る日数。 */
type SeededPullRequest = {
  readonly daysAgo: number;
  readonly outcome: "merged" | "closed";
  /** 確認待ちの時間(分)。 */
  readonly reviewMinutes: number;
  /** 実行の費用(米ドル)。マージ1件あたりの費用は、マージしたタスクの実行の合計を、マージの数で割る。 */
  readonly costUsd: number;
  /** 人が足したコミットの数。0 なら、人の手を入れずにマージした数に入る。 */
  readonly humanCommits: number;
  /** 閉じた理由。閉じた PR だけが持つ。持たない閉じた PR は、「まだ選んでいない」に数える。 */
  readonly closeReason?: CloseReason;
  /** 足した行と消した行の合計。変更の大きさになる。持たない PR は、変更の要約の記録がない。 */
  readonly lines?: number;
  /** 注意が必要な変更の種類。なければ、注意が必要な変更ではない。 */
  readonly cautions?: readonly ReviewFlagKind[];
  /** 後から不具合が見つかったか。 */
  readonly defect?: true;
  /** マージ後の CI が失敗したか。 */
  readonly ciFailed?: true;
};

// 直近の7日は、6、4、3、1日前。5日前と2日前は空ける。閉じた PR は、22、16、11、9日前に足す。
// 閉じた理由は、方針違い、大きすぎる、不具合と、選んでいないものの4通りにする。閉じた理由ごとの棒を、長さを変えて見せるため。
const PULL_REQUESTS: readonly SeededPullRequest[] = [
  {
    daysAgo: 26,
    outcome: "merged",
    reviewMinutes: 300,
    costUsd: 3.9,
    humanCommits: 0,
  },
  {
    daysAgo: 20,
    outcome: "merged",
    reviewMinutes: 95,
    costUsd: 2.6,
    humanCommits: 1,
    lines: 640,
    cautions: ["migrations"],
    defect: true,
  },
  {
    daysAgo: 20,
    outcome: "merged",
    reviewMinutes: 140,
    costUsd: 3.1,
    humanCommits: 0,
    lines: 120,
  },
  {
    daysAgo: 14,
    outcome: "merged",
    reviewMinutes: 40,
    costUsd: 1.8,
    humanCommits: 0,
    lines: 32,
  },
  {
    daysAgo: 13,
    outcome: "merged",
    reviewMinutes: 210,
    costUsd: 2.2,
    humanCommits: 0,
    lines: 180,
    cautions: ["agent_instructions"],
  },
  {
    daysAgo: 9,
    outcome: "merged",
    reviewMinutes: 120,
    costUsd: 3.4,
    humanCommits: 0,
    lines: 410,
  },
  {
    daysAgo: 9,
    outcome: "closed",
    reviewMinutes: 60,
    costUsd: 1.1,
    humanCommits: 0,
    closeReason: "approach",
    lines: 260,
  },
  {
    daysAgo: 22,
    outcome: "closed",
    reviewMinutes: 45,
    costUsd: 2.8,
    humanCommits: 0,
    closeReason: "too_big",
    lines: 1480,
  },
  {
    daysAgo: 16,
    outcome: "closed",
    reviewMinutes: 80,
    costUsd: 1.6,
    humanCommits: 0,
    closeReason: "defect",
    lines: 90,
  },
  {
    daysAgo: 11,
    outcome: "closed",
    reviewMinutes: 30,
    costUsd: 0.9,
    humanCommits: 0,
    lines: 40,
  },
  {
    daysAgo: 6,
    outcome: "merged",
    reviewMinutes: 25,
    costUsd: 1.4,
    humanCommits: 0,
    lines: 28,
  },
  {
    daysAgo: 4,
    outcome: "merged",
    reviewMinutes: 70,
    costUsd: 2.0,
    humanCommits: 0,
    lines: 340,
    cautions: ["dependencies"],
  },
  {
    daysAgo: 3,
    outcome: "merged",
    reviewMinutes: 180,
    costUsd: 3.1,
    humanCommits: 2,
    lines: 910,
    cautions: ["dependencies", "migrations"],
    defect: true,
    ciFailed: true,
  },
  {
    daysAgo: 3,
    outcome: "merged",
    reviewMinutes: 90,
    costUsd: 2.4,
    humanCommits: 0,
    lines: 560,
  },
  {
    daysAgo: 1,
    outcome: "merged",
    reviewMinutes: 35,
    costUsd: 1.2,
    humanCommits: 0,
    lines: 75,
  },
];

// 失敗した実行を足す日。止まった割合の、分子になる。PR を作らずに終わった実行なので、終わった PR には数えない。
const FAILED_RUN_DAYS: readonly number[] = [20, 9, 9, 3];

/** 足すレビュー1件。`daysAgo` は、始めた日の、今から遡る日数。 */
type SeededReview = {
  readonly daysAgo: number;
  /** コードを動かしたか。 */
  readonly executed: boolean;
  readonly costUsd: number;
  /** 指摘の印。空なら、指摘のないレビュー。 */
  readonly findings: readonly FindingLabel[];
  /** 読んだ変更の、足した行と消した行の合計。 */
  readonly lines: number;
};

// 20、9、3日前に足す。直近の7日は、6、4、3日前。5日前と2日前と1日前は空ける。
const REVIEWS: readonly SeededReview[] = [
  { daysAgo: 25, executed: false, costUsd: 0.31, findings: [], lines: 45 },
  {
    daysAgo: 20,
    executed: true,
    costUsd: 0.62,
    findings: ["must", "nits"],
    lines: 640,
  },
  {
    daysAgo: 20,
    executed: false,
    costUsd: 0.28,
    findings: ["nits"],
    lines: 120,
  },
  { daysAgo: 12, executed: true, costUsd: 0.55, findings: ["imo"], lines: 410 },
  { daysAgo: 9, executed: false, costUsd: 0.35, findings: [], lines: 90 },
  { daysAgo: 9, executed: true, costUsd: 0.71, findings: ["must"], lines: 720 },
  { daysAgo: 6, executed: false, costUsd: 0.26, findings: ["q"], lines: 28 },
  { daysAgo: 4, executed: true, costUsd: 0.58, findings: [], lines: 340 },
  {
    daysAgo: 3,
    executed: false,
    costUsd: 0.33,
    findings: ["nits", "nits"],
    lines: 260,
  },
  { daysAgo: 3, executed: true, costUsd: 0.64, findings: [], lines: 75 },
  { daysAgo: 3, executed: false, costUsd: 0.3, findings: ["must"], lines: 910 },
];

/** 元のタスクに渡す指摘1件と、その結果。`review` は `REVIEWS` の、`finding` はそのレビューの指摘の、番号。 */
type SeededHandoff = {
  readonly review: number;
  readonly finding: number;
  readonly outcome: "fixed" | "declined" | "answered" | "failed";
};

// 指摘の結果を、4通りに分ける。修正中の指摘は足さない。足したタスクは削除の印を持ち、削除したタスクの依頼は「修正中」に数えない。
// 指摘の結果の棒を、長さを変えて見せるため。渡した指摘は8件で、修正済み4件、見送り2件、回答済み1件、失敗1件になる。
const HANDOFFS: readonly SeededHandoff[] = [
  { review: 1, finding: 0, outcome: "fixed" },
  { review: 1, finding: 1, outcome: "fixed" },
  { review: 2, finding: 0, outcome: "declined" },
  { review: 3, finding: 0, outcome: "fixed" },
  { review: 5, finding: 0, outcome: "fixed" },
  { review: 6, finding: 0, outcome: "answered" },
  { review: 8, finding: 0, outcome: "declined" },
  { review: 8, finding: 1, outcome: "failed" },
];

// 結果ごとの、修正の実行の終わり方と、答えの種別。
// 失敗は、実行を中止した形にする。失敗した実行にすると、止まった実行の割合の数字が動く。
const HANDOFF_FIX = {
  fixed: { result: "succeeded", reply: "fix" },
  declined: { result: "succeeded", reply: "decline" },
  answered: { result: "succeeded", reply: "answer" },
  failed: { result: "canceled", reply: null },
} as const;

// 起動1回の、モデルの呼び出し。費用は米ドルの100万分の1。
type SeededCall = {
  readonly model: string;
  readonly effort: string | null;
  readonly kind: "request" | "error";
  readonly costUsdMicros: number | null;
};

function request(
  model: string,
  effort: string | null,
  costUsdMicros: number,
): SeededCall {
  return { model, effort, kind: "request", costUsdMicros };
}

// マージした PR の実行の起動が、順に使う呼び出し。同じモデルが、effort の違う行と、「記録なし」の行に分かれて見えるようにする。
// effort のない依頼は、effort を残す前の版の記録の形である。空の並びは、記録が届かなかった起動である。
const LAUNCH_CALLS: readonly (readonly SeededCall[])[] = [
  [
    request("claude-opus-4-8", null, 620_000),
    request("claude-haiku-4-5-20251001", null, 60_000),
  ],
  [
    request("claude-opus-4-8", "high", 1_900_000),
    request("claude-opus-4-8", "high", 1_300_000),
    request("claude-sonnet-4-6", "medium", 540_000),
  ],
  [
    request("claude-opus-4-8", "medium", 980_000),
    request("claude-sonnet-4-6", "medium", 420_000),
    {
      model: "claude-opus-4-8",
      effort: null,
      kind: "error",
      costUsdMicros: null,
    },
  ],
  [],
];

/**
 * 起動と、その呼び出しの記録を足す。
 *
 * @param db 見本の DB の接続。
 * @param launches 起動ごとの、実行の ID と、始めた時刻。
 */
function addLaunchCalls(
  db: AppDatabase,
  launches: readonly { readonly runId: string; readonly startedAt: Date }[],
): void {
  for (const [index, { runId, startedAt }] of launches.entries()) {
    const launchKey = `stats-history-launch-${index}`;
    db.insert(runLaunches)
      .values({
        runId,
        label: "implementing",
        claudeCodeVersion: null,
        initializedAt: startedAt,
        telemetryKey: launchKey,
      })
      .run();
    const calls = LAUNCH_CALLS[index % LAUNCH_CALLS.length] ?? [];
    for (const [sequence, call] of calls.entries()) {
      db.insert(runApiCalls)
        .values({ runId, launchKey, sequence, occurredAt: startedAt, ...call })
        .run();
    }
  }
}

// 今から `daysAgo` 日前の、JST の暦の日の、その時刻(JST)。日の真ん中より前に収め、日をまたがせない。
function at(now: Date, daysAgo: number, hour: number, minute = 0): Date {
  const day = jstDayOf(now.getTime() - daysAgo * DAY_MS);
  return new Date(
    jstDayStart(day).getTime() + hour * HOUR_MS + minute * MINUTE_MS,
  );
}

function summaryOf(
  lines: number,
  cautions: readonly ReviewFlagKind[] = [],
): ChangeSummary {
  const deletedLines = Math.floor(lines / 5);
  return {
    fileCount: Math.ceil(lines / 60),
    addedLines: lines - deletedLines,
    deletedLines,
    binaryFileCount: 0,
    productionLines: Math.round(lines * 0.6),
    flags: cautions.map((kind) => ({ kind, count: 1 })),
  };
}

function reportOf(review: SeededReview): ReviewReport {
  return {
    outcome: "reviewed",
    stopReason: null,
    summary: "見本のレビュー",
    findings: review.findings.map((label) => ({
      path: null,
      line: null,
      label,
      depth:
        label !== "must" ? null : review.executed ? "reproduced" : "guessed",
      aspect: null,
      title: "見本の指摘",
      body: "見本の指摘の本文",
      checked: [],
    })),
    unverified: [],
    checked: [],
    ciFailed: false,
    aspects: null,
    headSha: "c".repeat(40),
    mode: review.executed ? "executing" : "read_only",
    executed: review.executed,
    ranPrCode: null,
    previous: null,
    unstructured: false,
    truncated: false,
  };
}

// 見本が先に足したタスクの、確認待ちの時間(分)。
const PINNED_REVIEW_WAIT_MS = 3 * MINUTE_MS;

/**
 * 見本が先に足したタスクの、確認待ちの時間を、決まった長さに書き換える。
 *
 * 確認待ちの時間の中央値は、日ごとの小さな推移に、今日の点として描かれる。
 * タスクを足してから今までの時間は、見本を作るたびに少し変わるので、点の高さが動く。
 * 確認待ちに入った時刻は残し、そこから出た時刻を、決まった長さだけ後にする。
 * 確認待ちに入った時刻を動かすと、登録から PR までの時間が動いてしまうため。
 * 足す履歴の項目(`stats-history-item-`)は、元から決まった長さなので、触らない。
 * 書き換えた時刻は、今と、同じタスクの次の移り変わりの時刻を、越えない。越えると、未来の時刻や、順の入れ替わりを作るため。
 * 確認待ちに入ってから3分たっていないときは、決まった長さにならない。
 *
 * @param db 見本の DB の接続。
 * @param now 今の時刻。
 */
export function pinReviewWaits(db: AppDatabase, now: Date): void {
  // 確認待ちから出る行ごとに、直前の確認待ちに入った行の時刻を探す。入った行がなければ動かさない。
  const entered = sql`(
    SELECT p.changed_at FROM work_item_status_changes AS p
    WHERE p.work_item_id = work_item_status_changes.work_item_id
      AND p.to_status = 'in_review'
      AND p.id < work_item_status_changes.id
    ORDER BY p.id DESC LIMIT 1
  )`;
  // 同じタスクの次の移り変わり。なければ、今で代える。
  const next = sql`COALESCE((
    SELECT n.changed_at FROM work_item_status_changes AS n
    WHERE n.work_item_id = work_item_status_changes.work_item_id
      AND n.id > work_item_status_changes.id
    ORDER BY n.id LIMIT 1
  ), ${now.getTime()})`;
  db.run(sql`
    UPDATE work_item_status_changes
    SET changed_at = min(
      ${entered} + ${PINNED_REVIEW_WAIT_MS}, ${now.getTime()}, ${next}
    )
    WHERE from_status = 'in_review'
      AND work_item_id NOT LIKE 'stats-history-item-%'
      AND ${entered} IS NOT NULL
  `);
}

/** 足した、マージした PR。指摘を渡す先になる。 */
type MergedPullRequest = {
  readonly itemId: string;
  readonly runId: string;
  readonly startedAt: Date;
};

/**
 * 指摘を、マージした PR に渡す。1件ずつ、依頼と、その依頼の中身と、直した実行を足す。
 *
 * @param db 見本の DB の接続。
 * @param now 今の時刻。
 * @param mergedPullRequests 指摘を渡す先。
 * @param reviewRunIds 指摘を渡す元の、レビューの実行。`REVIEWS` と同じ並び。
 */
function addHandoffs(
  db: AppDatabase,
  now: Date,
  mergedPullRequests: readonly MergedPullRequest[],
  reviewRunIds: readonly string[],
): void {
  const runRepository = createSqliteRunRepository(db);
  for (const [index, handoff] of HANDOFFS.entries()) {
    const review = REVIEWS[handoff.review];
    const reviewRunId = reviewRunIds[handoff.review];
    const origin = mergedPullRequests[index % mergedPullRequests.length];
    const label = review?.findings[handoff.finding];
    if (
      review === undefined ||
      reviewRunId === undefined ||
      origin === undefined ||
      label === undefined
    ) {
      throw new Error(`Invalid seeded handoff: ${index}`);
    }
    const fix = HANDOFF_FIX[handoff.outcome];
    const requestedAt = at(now, review.daysAgo, 15);
    const fixRunId = `stats-history-fix-run-${index}`;
    const requestId = `stats-history-request-${index}`;
    const entryId = `stats-history-entry-${index}`;
    runRepository.add({
      extensionRepository: null,
      extensionSha: null,
      id: fixRunId,
      workItemId: origin.itemId,
      attempt: 2,
      repository: REPOSITORY,
      branch: `feature/stats-history-fix-${index}`,
      startedAt: requestedAt,
    });
    runRepository.update(fixRunId, {
      result: fix.result,
      pushedSha: handoff.outcome === "fixed" ? "d".repeat(40) : null,
      finishedAt: new Date(requestedAt.getTime() + 10 * MINUTE_MS),
    });
    db.insert(changeRequests)
      .values({
        id: requestId,
        workItemId: origin.itemId,
        originRunId: origin.runId,
        requestedAt,
        runId: fixRunId,
      })
      .run();
    db.insert(changeRequestEntries)
      .values({
        id: entryId,
        changeRequestId: requestId,
        position: 0,
        kind: "review_finding",
        body: "見本の指摘の本文",
        replyKind: fix.reply,
        replyBody: fix.reply === null ? null : "見本の答え",
      })
      .run();
    db.insert(reviewFindingHandoffs)
      .values({
        entryId,
        reviewRunId,
        findingIndex: handoff.finding,
        reviewedHeadSha: "c".repeat(40),
        label,
        depth: null,
        title: "見本の指摘",
      })
      .run();
  }
}

/**
 * 見本の DB に、過去の PR と、止まった実行と、レビューを足す。
 *
 * @param db 見本の DB の接続。
 * @param now 今の時刻。足した日は、ここから遡る。
 */
export function seedStatsHistory(db: AppDatabase, now: Date): void {
  // 先に書き換える。足す履歴の項目は、決まった長さを持つので、書き換えの対象に入れない。
  pinReviewWaits(db, now);
  const items = createSqliteWorkItemRepository(db);
  const runRepository = createSqliteRunRepository(db);
  let sequence = 0;
  const deletedAt = now;
  // 指摘を渡す先の、マージした PR と、渡す元の、レビューの実行。
  const mergedPullRequests: MergedPullRequest[] = [];
  const reviewRunIds: string[] = [];

  // タスクと、その1回目の実行を足す。タスクは、足した後に削除の印を付ける。
  const addItem = (
    kind: "feature" | "review",
    status: "done" | "canceled" | "failed",
    startedAt: Date,
  ) => {
    sequence += 1;
    const itemId = `stats-history-item-${sequence}`;
    const runId = `stats-history-run-${sequence}`;
    items.add({
      id: itemId,
      title: `推移の見本 ${sequence}`,
      kind,
      description: "",
      productId: null,
      repository: null,
      source: "ui",
      status,
      createdAt: startedAt,
      updatedAt: startedAt,
    });
    runRepository.add({
      extensionRepository: null,
      extensionSha: null,
      id: runId,
      workItemId: itemId,
      attempt: 1,
      repository: REPOSITORY,
      branch: `feature/stats-history-${sequence}`,
      startedAt,
    });
    return { itemId, runId };
  };
  // 後から見つかった不具合のタスクを、原因の PR のタスクに結ぶ。実行は持たせないので、ほかの数字には入らない。
  const addDefect = (causedBy: string, foundAt: Date) => {
    const id = `${causedBy}-defect`;
    items.add({
      id,
      title: "推移の見本の不具合",
      kind: "bug",
      description: "",
      productId: null,
      repository: null,
      source: "ui",
      status: "canceled",
      causedBy,
      createdAt: foundAt,
      updatedAt: foundAt,
    });
    items.markDeleted(id, deletedAt);
  };
  const addChange = (
    workItemId: string,
    runId: string,
    from: string,
    to: string,
    changedAt: Date,
    reason: string,
  ) => {
    db.insert(workItemStatusChanges)
      .values({
        workItemId,
        runId,
        fromStatus: from,
        toStatus: to,
        changedAt,
        reason,
        actor: "factory",
      })
      .run();
  };

  for (const pullRequest of PULL_REQUESTS) {
    const start = at(now, pullRequest.daysAgo, 9);
    const reviewStart = at(now, pullRequest.daysAgo, 10);
    const end = new Date(
      reviewStart.getTime() + pullRequest.reviewMinutes * MINUTE_MS,
    );
    const merged = pullRequest.outcome === "merged";
    const { itemId, runId } = addItem(
      "feature",
      merged ? "done" : "canceled",
      start,
    );
    runRepository.update(runId, {
      result: "succeeded",
      costUsd: pullRequest.costUsd,
      activeMs: 25 * MINUTE_MS,
      fixCount: 0,
      humanCommitCount: merged ? pullRequest.humanCommits : null,
      closeReason: pullRequest.closeReason ?? null,
      ...(pullRequest.lines === undefined
        ? {}
        : {
            changeSummary: summaryOf(pullRequest.lines, pullRequest.cautions),
          }),
      finishedAt: reviewStart,
    });
    addChange(itemId, runId, "running", "in_review", reviewStart, "pr_created");
    addChange(
      itemId,
      runId,
      "in_review",
      merged ? "done" : "canceled",
      end,
      merged ? "pr_merged" : "pr_closed",
    );
    items.markDeleted(itemId, deletedAt);
    if (merged) mergedPullRequests.push({ itemId, runId, startedAt: start });
    if (merged) {
      const postMergeCi = pullRequest.ciFailed === true ? "failed" : "passed";
      db.update(runs).set({ postMergeCi }).where(eq(runs.id, runId)).run();
    }
    if (pullRequest.defect === true) addDefect(itemId, end);
  }
  addLaunchCalls(db, mergedPullRequests);

  for (const daysAgo of FAILED_RUN_DAYS) {
    const start = at(now, daysAgo, 11);
    const { itemId, runId } = addItem("feature", "failed", start);
    runRepository.update(runId, {
      result: "failed",
      failureKind: "checks_failed",
      costUsd: 0.9,
      activeMs: 12 * MINUTE_MS,
      finishedAt: new Date(start.getTime() + 12 * MINUTE_MS),
    });
    items.markDeleted(itemId, deletedAt);
  }

  for (const review of REVIEWS) {
    const start = at(now, review.daysAgo, 13);
    const { itemId, runId } = addItem("review", "done", start);
    runRepository.update(runId, {
      result: "succeeded",
      costUsd: review.costUsd,
      activeMs: 6 * MINUTE_MS,
      finishedAt: new Date(start.getTime() + 6 * MINUTE_MS),
      reviewReport: reportOf(review),
      changeSummary: summaryOf(review.lines),
    });
    items.markDeleted(itemId, deletedAt);
    reviewRunIds.push(runId);
  }

  addHandoffs(db, now, mergedPullRequests, reviewRunIds);
}
