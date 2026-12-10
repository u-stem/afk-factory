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

/** 足す中身。`reply` を省くと、`answer` と `Reply to <ID>` を持つ。`null` なら、まだ答えていない。 */
export type SeededEntry = {
  readonly id: string;
  readonly kind?: ChangeRequestEntryKind;
  readonly body?: string;
  readonly reply?: {
    readonly kind: "fix" | "answer" | "decline";
    readonly body: string;
  } | null;
};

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
  if (options.deleted === true) items.markDeleted(item, FINISHED_AT);
  return {
    item,
    request,
    origin: `origin-of-${item}`,
    run: `revision-of-${item}`,
  };
}
