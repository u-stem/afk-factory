import { sql } from "drizzle-orm";

import type {
  ReviewMode,
  ReviewReport,
} from "@/server/domain/pull-request-review";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import { createSqliteProductRepository } from "@/server/infrastructure/db/sqlite-product-repository";
import { createSqlitePullRequestIntakeStore } from "@/server/infrastructure/db/sqlite-pull-request-intake-store";
import { createSqlitePullRequestReviewStore } from "@/server/infrastructure/db/sqlite-pull-request-review-store";
import { createSqliteRunRepository } from "@/server/infrastructure/db/sqlite-run-repository";
import { systemClock } from "@/server/infrastructure/system-clock";

// 再レビューが前の指摘のスレッドを解決するテストが、PR、前のレビュー、再レビューを、本物の SQLite に足すための補助。

export const BASE = new Date("2026-12-11T08:00:00.000Z");
const HEAD = "a".repeat(40);

/** 前のレビューが書いた行のコメント。`index` は、結べた指摘の位置で、結べていなければ null。 */
type SeededComment = {
  readonly nodeId: string;
  readonly index: number | null;
};

/** 足す再レビュー。 */
export type SeededRereview = {
  /** 前のレビューが書いた行のコメント。既定は、位置 0、1、2 の `comment-0`、`comment-1`、`comment-2`。 */
  readonly comments?: readonly SeededComment[];
  /** 再レビューの報告のうち、上書きするもの。既定は、前のレビューの結果として、位置 0 を直ったとする。 */
  readonly report?: Partial<ReviewReport>;
  /** 再レビューの投稿の状態。既定は `posted`。null なら、投稿の記録を持たない。 */
  readonly postState?: string | null;
  /** 再レビューを送った時刻(投稿の状態を書いた時刻)。既定は `BASE`。 */
  readonly sentAt?: Date;
  /** あとからの投稿を頼んだ時刻。 */
  readonly requestedAt?: Date;
  readonly mode?: ReviewMode;
};

/** 既定の、前のレビューの行のコメント。 */
const DEFAULT_COMMENTS: readonly SeededComment[] = [
  { nodeId: "comment-0", index: 0 },
  { nodeId: "comment-1", index: 1 },
  { nodeId: "comment-2", index: 2 },
];

/** 再レビューの報告。前のレビュー `review-1` の、位置 0 の指摘が直ったとする。 */
function rereviewReport(overrides: Partial<ReviewReport> = {}): ReviewReport {
  return {
    outcome: "reviewed",
    stopReason: null,
    summary: "The finding was fixed.",
    findings: [],
    unverified: [],
    checked: [],
    ciFailed: false,
    aspects: null,
    headSha: HEAD,
    mode: "read_only",
    executed: false,
    ranPrCode: null,
    previous: {
      reviewId: "review-1",
      verdicts: [{ index: 0, verdict: "fixed" }],
    },
    unstructured: false,
    truncated: false,
    ...overrides,
  };
}

/**
 * 製品と PR のタスク(`item-1`、`PR_1`、`acme/blog#7`)と、前のレビュー(`review-1`、送った状態)と、再レビュー(`review-2`)を足す。
 *
 * @param db `openDatabase` で開いた接続。
 * @param options 足す内容。
 */
export function seedRereview(
  db: AppDatabase,
  options: SeededRereview = {},
): void {
  const products = createSqliteProductRepository(db, {
    clock: systemClock,
    entry: "api",
  });
  products.add({ id: "p1", name: "Blog", createdAt: BASE, updatedAt: BASE });
  products.addRepository({
    id: "r1",
    productId: "p1",
    fullName: "acme/blog",
    githubId: "R_1",
    createdAt: BASE,
  });
  createSqlitePullRequestIntakeStore(db).addItem({
    item: {
      id: "item-1",
      title: "acme/blog#7 のレビュー",
      kind: "review",
      description: "",
      productId: "p1",
      repository: null,
      source: "github_pull_request",
      status: "todo",
      createdAt: BASE,
      updatedAt: BASE,
    },
    pullRequest: {
      id: "PR_1",
      repository: "acme/blog",
      repositoryId: "R_1",
      number: 7,
      url: "https://github.com/acme/blog/pull/7",
    },
    triggeredAt: BASE,
    headSha: HEAD,
    at: BASE,
  });
  const runs = createSqliteRunRepository(db);
  const reviews = createSqlitePullRequestReviewStore(db);
  for (const suffix of ["1", "2"]) {
    const createdAt = new Date(BASE.getTime() + Number(suffix) * 60_000);
    runs.add({
      id: `run-${suffix}`,
      workItemId: "item-1",
      attempt: Number(suffix),
      repository: "acme/blog",
      branch: `chore/afk-${suffix}`,
      startedAt: createdAt,
      extensionRepository: null,
      extensionSha: null,
    });
    runs.update(`run-${suffix}`, {
      result: "succeeded",
      finishedAt: createdAt,
      reviewReport:
        suffix === "1"
          ? rereviewReport({ previous: null })
          : rereviewReport(options.report),
    });
    reviews.record({
      id: `review-${suffix}`,
      pullRequestId: "PR_1",
      runId: `run-${suffix}`,
      headSha: HEAD,
      viewerLogin: "me",
      configSha: "b".repeat(40),
      mode: options.mode ?? "read_only",
      allowedMode: options.mode ?? "read_only",
      trigger: suffix === "1" ? "label" : "reply",
      draftPolicy: "others",
      createdAt,
    });
  }
  db.run(sql`UPDATE work_items SET status = 'reported' WHERE id = 'item-1'`);
  const sent = (options.sentAt ?? BASE).getTime();
  // 前のレビューは、送った状態で、行のコメントを持つ。
  db.run(
    sql`INSERT INTO pull_request_review_posts (id, review_id, state, reason, attempts, draft, comments_read, updated_at) VALUES ('post-1', 'review-1', 'posted', NULL, 1, 0, 1, ${BASE.getTime()})`,
  );
  for (const comment of options.comments ?? DEFAULT_COMMENTS) {
    db.run(
      sql`INSERT INTO pull_request_review_comments (github_node_id, post_id, finding_index) VALUES (${comment.nodeId}, 'post-1', ${comment.index})`,
    );
  }
  if (options.postState !== null) {
    db.run(
      sql`INSERT INTO pull_request_review_posts (id, review_id, state, reason, attempts, draft, comments_read, updated_at) VALUES ('post-2', 'review-2', ${options.postState ?? "posted"}, NULL, 1, 0, 1, ${sent})`,
    );
  }
  if (options.requestedAt !== undefined) {
    db.run(
      sql`UPDATE pull_request_reviews SET post_requested_at = ${options.requestedAt.getTime()} WHERE id = 'review-2'`,
    );
  }
}
