import { sql } from "drizzle-orm";

import type {
  PostTarget,
  ReplyPostStore,
} from "@/server/application/ports/reply-post-store";
import type { RunChanges } from "@/server/application/ports/run-repository";
import type { ChangeRequestEntryKind } from "@/server/domain/change-request";
import { isGithubEntryKind } from "@/server/domain/change-request";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import {
  changeRequestEntries,
  changeRequests,
} from "@/server/infrastructure/db/schema";
import { createSqliteRunRepository } from "@/server/infrastructure/db/sqlite-run-repository";
import { createSqliteWorkItemRepository } from "@/server/infrastructure/db/sqlite-work-item-repository";

// 返信の投稿のテストが、作業項目、PR を作った実行、修正の実行、依頼、中身を、本物の SQLite に足すための補助。

const CREATED_AT = new Date("2026-12-01T00:00:00.000Z");
export const FINISHED_AT = new Date("2026-12-02T00:00:00.000Z");
export const PUSHED_SHA = "0123456789abcdef0123456789abcdef01234567";

/**
 * 1つの対象だけの、投稿を始める印を書く。複数の対象をまとめる `beginAll` を、1つの対象で呼ぶ。
 *
 * @param store 返信の投稿の記録の保存先。
 * @param target 投稿の対象。
 * @param id 行を足すときの ID。
 * @param at 今の時刻。
 * @returns 権利を取れたら true。
 */
export function beginOne(
  store: Pick<ReplyPostStore, "beginAll">,
  target: PostTarget,
  id: string,
  at: Date,
): boolean {
  return store.beginAll([{ target, id }], at);
}

/**
 * レビューの指摘の中身(`review_finding`)が指す、レビューの投稿の状態。
 *
 * - `mapped`: 行のコメントを書いて、読み戻し、この指摘に結んだ(既定)
 * - `unmapped`: 行のコメントを読み戻したが、この指摘に結べなかった
 * - `old`: 控え(`inline_findings`)を持たない前のレビューで、行のコメントは指摘に結べていない
 * - `unread`: レビューを送ったが、行のコメントを、まだ読み戻し終えていない
 * - `body_only`: 控えがあり、この指摘は、行のコメントにせず、本文に書いた
 * - `not_posted`: レビューを送っていない(止めた)
 * - `draft`: レビューを未送信の下書きとして書いた
 * - `no_post`: レビューの投稿の記録がない
 * - `run_gone`: レビューの項目を完全に消して、実行を指せない
 */
export type FindingThreadState =
  | "mapped"
  | "unmapped"
  | "old"
  | "unread"
  | "body_only"
  | "not_posted"
  | "draft"
  | "no_post"
  | "run_gone";

/** 足す中身。`reply` を省くと、`answer` と `Reply to <ID>` を持つ。`null` なら、まだ答えていない。 */
export type SeededEntry = {
  readonly id: string;
  readonly kind?: ChangeRequestEntryKind;
  readonly body?: string;
  readonly reply?: {
    readonly kind: "fix" | "answer" | "decline";
    readonly body: string;
  } | null;
  /** レビューの指摘の出どころ。種別が `review_finding` のときだけ使う。 */
  readonly finding?: {
    /** 指摘するファイル。既定は `src/a.ts`。null なら、PR 全体への指摘。 */
    readonly path?: string | null;
    readonly line?: number | null;
    /** レビュー報告の中での位置。既定は 0。 */
    readonly index?: number;
    readonly thread?: FindingThreadState;
    /** 指摘を書いたレビューを、人が「GitHub に投稿する」と頼んで書いたか。既定は偽。 */
    readonly requested?: boolean;
    /**
     * 指摘を書いたレビューの名前。同じ名前の指摘は、同じレビューに書かれる。既定は、中身の ID(指摘ごとに別のレビュー)。
     * レビューの投稿の状態と控えは、その名前で最初に足した指摘のものになる。
     */
    readonly review?: string;
    /**
     * すでにある、レビューの実行。指定すると、レビューの投稿は足さず、指摘の出どころだけを、その実行に結ぶ。
     * 本物のレビューの投稿(`post-pull-request-reviews`)が書いた記録に、結ぶために使う。
     */
    readonly existingReviewRun?: string;
    /** 指摘の印。既定は `must`。 */
    readonly label?: string;
    /** 指摘の題。既定は `Title`。 */
    readonly title?: string;
    /** 書いたレビューの整数の ID。既定は 9001。null なら、記録にない。 */
    readonly reviewDatabaseId?: number | null;
  };
};

/** `finding.thread` が `mapped` のとき、行のコメントの ID。 */
export function findingCommentId(entryId: string): string {
  return `COMMENT_${entryId}`;
}

/**
 * 作業項目の PR に、修正の実行をもう1つ足す。`seedReplyRequest` の修正の実行より後に始める。
 *
 * @param db 開いた接続。
 * @param options `item` は、`seedReplyRequest` で足した作業項目。`pushedSha` は、この実行が push したコミット。push しなければ null。
 */
export function seedLaterRun(
  db: AppDatabase,
  options: { readonly item: string; readonly pushedSha: string | null },
): string {
  const runs = createSqliteRunRepository(db);
  const id = `later-run-of-${options.item}`;
  const startedAt = new Date(FINISHED_AT.getTime() + 3_600_000);
  runs.add({
    id,
    workItemId: options.item,
    attempt: 3,
    repository: "acme/web",
    extensionRepository: null,
    extensionSha: null,
    branch: "feature/afk-1",
    startedAt,
  });
  runs.update(id, {
    originRunId: `origin-of-${options.item}`,
    result: "succeeded",
    finishedAt: new Date(startedAt.getTime() + 60_000),
    prNumber: 7,
    pushedSha: options.pushedSha,
  });
  return id;
}

export type SeededRequest = {
  readonly item: string;
  readonly request: string;
  readonly origin: string;
  readonly run: string;
};

/**
 * 作業項目と、PR を作った実行と、修正の実行と、その依頼と、中身を足す。
 *
 * 修正の実行は、`finishedAt` に終わり、PR の番号と push したコミットを持つ。
 * GitHub の種別の中身は、GitHub の ID を持つ。
 *
 * @param db 開いた接続。
 * @param options 足すものの違い。
 */
export function seedReplyRequest(
  db: AppDatabase,
  options: {
    readonly item: string;
    readonly status?: "in_review" | "running";
    readonly result?: "succeeded" | "failed" | "canceled" | "running";
    readonly finishedAt?: Date | null;
    readonly prNumber?: number | null;
    readonly pushedSha?: string | null;
    readonly entries?: readonly SeededEntry[];
    readonly deleted?: boolean;
    /** PR を作った実行が push したコミット。 */
    readonly originPushedSha?: string | null;
  },
): SeededRequest {
  const { item } = options;
  const items = createSqliteWorkItemRepository(db);
  const runs = createSqliteRunRepository(db);
  items.add({
    id: item,
    source: "ui",
    title: `Title of ${item}`,
    kind: "feature",
    description: "",
    productId: null,
    repository: null,
    status: options.status ?? "in_review",
    createdAt: CREATED_AT,
    updatedAt: CREATED_AT,
  });
  runs.add({
    id: `origin-of-${item}`,
    workItemId: item,
    attempt: 1,
    repository: "acme/web",
    extensionRepository: null,
    extensionSha: null,
    branch: "feature/afk-1",
    startedAt: CREATED_AT,
  });
  runs.update(`origin-of-${item}`, {
    result: "succeeded",
    finishedAt: CREATED_AT,
    prNumber: 7,
    pushedSha:
      options.originPushedSha === undefined
        ? PUSHED_SHA
        : options.originPushedSha,
  });
  runs.add({
    id: `revision-of-${item}`,
    workItemId: item,
    attempt: 2,
    repository: "acme/web",
    extensionRepository: null,
    extensionSha: null,
    branch: "feature/afk-1",
    startedAt: FINISHED_AT,
  });
  const changes: RunChanges = {
    originRunId: `origin-of-${item}`,
    result: options.result ?? "succeeded",
    finishedAt:
      options.finishedAt === undefined ? FINISHED_AT : options.finishedAt,
    prNumber: options.prNumber === undefined ? 7 : options.prNumber,
    pushedSha: options.pushedSha === undefined ? PUSHED_SHA : options.pushedSha,
  };
  runs.update(`revision-of-${item}`, changes);
  const request = `request-of-${item}`;
  db.insert(changeRequests)
    .values({
      id: request,
      workItemId: item,
      originRunId: `origin-of-${item}`,
      requestedAt: CREATED_AT,
      runId: `revision-of-${item}`,
      withdrawnAt: null,
    })
    .run();
  (options.entries ?? [{ id: `entry-a-of-${item}` }]).forEach(
    (entry, position) => {
      const kind: ChangeRequestEntryKind = entry.kind ?? "issue_comment";
      const reply =
        entry.reply === undefined
          ? { kind: "answer" as const, body: `Reply to ${entry.id}` }
          : entry.reply;
      db.insert(changeRequestEntries)
        .values({
          id: entry.id,
          changeRequestId: request,
          position,
          kind,
          body: entry.body ?? `Body of ${entry.id}`,
          githubNodeId: isGithubEntryKind(kind) ? `NODE_${entry.id}` : null,
          githubDatabaseId: isGithubEntryKind(kind) ? position + 100 : null,
          threadNodeId: kind === "review_comment" ? `THREAD_${entry.id}` : null,
          commentedAt: isGithubEntryKind(kind) ? CREATED_AT : null,
          replyKind: reply === null ? null : reply.kind,
          replyBody: reply === null ? null : reply.body,
          repliedAt: reply === null ? null : FINISHED_AT,
        })
        .run();
    },
  );
  const seededReviews = new Set<string>();
  for (const entry of options.entries ?? []) {
    if (entry.finding !== undefined) {
      seedFinding(db, entry, entry.finding, seededReviews);
    }
  }
  if (options.deleted === true) items.markDeleted(item, FINISHED_AT);
  return {
    item,
    request,
    origin: `origin-of-${item}`,
    run: `revision-of-${item}`,
  };
}

// レビューの指摘の出どころと、指摘を書いたレビューの投稿を足す。レビューは、PR を作った項目とは別の、レビューの項目の実行である。
function seedFinding(
  db: AppDatabase,
  entry: SeededEntry,
  finding: NonNullable<SeededEntry["finding"]>,
  seeded: Set<string>,
): void {
  const thread = finding.thread ?? "mapped";
  const index = finding.index ?? 0;
  const key = finding.review ?? entry.id;
  const reviewItem = `review-item-of-${key}`;
  const reviewRun = finding.existingReviewRun ?? `review-run-of-${key}`;
  const at = CREATED_AT.getTime();
  db.run(
    sql`INSERT OR IGNORE INTO github_pull_requests (github_node_id, repository_full_name, repository_github_id, number, url, trigger, disposition, decided_at) VALUES ('PR_node', 'acme/web', 'R_1', 7, 'https://github.com/acme/web/pull/7', 'label', 'added', ${at})`,
  );
  if (finding.existingReviewRun === undefined && !seeded.has(key)) {
    seeded.add(key);
    createSqliteWorkItemRepository(db).add({
      id: reviewItem,
      source: "github_pull_request",
      title: `Review of ${key}`,
      kind: "review",
      description: "",
      productId: null,
      repository: null,
      status: "reported",
      createdAt: CREATED_AT,
      updatedAt: CREATED_AT,
    });
    createSqliteRunRepository(db).add({
      id: reviewRun,
      workItemId: reviewItem,
      attempt: 1,
      repository: "acme/web",
      extensionRepository: null,
      extensionSha: null,
      branch: `review/${reviewRun}`,
      startedAt: CREATED_AT,
    });
    db.run(
      sql`INSERT INTO pull_request_reviews (id, run_id, github_node_id, head_sha, viewer_login, config_sha, mode, trigger, draft_policy, executed, created_at, post_requested_at) VALUES (${`review-of-${key}`}, ${reviewRun}, 'PR_node', ${PUSHED_SHA}, 'me', ${PUSHED_SHA}, 'executing', 'label', 'others', 0, ${at}, ${finding.requested === true ? at : null})`,
    );
    if (thread !== "no_post") {
      const postState =
        thread === "not_posted"
          ? "held"
          : thread === "draft"
            ? "posted_draft"
            : "posted";
      const reviewDatabaseId =
        finding.reviewDatabaseId === undefined
          ? 9001
          : finding.reviewDatabaseId;
      const plan =
        thread === "old"
          ? null
          : JSON.stringify(
              thread === "body_only" || finding.path === null
                ? []
                : [{ index, path: finding.path ?? "src/a.ts", line: 3 }],
            );
      db.run(
        sql`INSERT INTO pull_request_review_posts (id, review_id, state, attempts, draft, github_review_id, comments_read, inline_findings, updated_at) VALUES (${`post-of-${key}`}, ${`review-of-${key}`}, ${postState}, 1, 0, ${reviewDatabaseId}, ${thread === "unread" ? 0 : 1}, ${plan}, ${at})`,
      );
      db.run(
        sql`INSERT INTO pull_request_review_comments (github_node_id, post_id, finding_index) VALUES (${findingCommentId(entry.id)}, ${`post-of-${key}`}, ${thread === "mapped" ? index : null})`,
      );
    }
  }
  db.run(
    sql`INSERT INTO review_finding_handoffs (entry_id, review_run_id, finding_index, reviewed_head_sha, label, path, line, title) VALUES (${entry.id}, ${thread === "run_gone" ? null : reviewRun}, ${index}, ${PUSHED_SHA}, ${finding.label ?? "must"}, ${finding.path === undefined ? "src/a.ts" : finding.path}, ${finding.line === undefined ? 3 : finding.line}, ${finding.title ?? "Title"})`,
  );
}
