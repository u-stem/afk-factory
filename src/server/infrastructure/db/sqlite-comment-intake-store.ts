import { and, count, eq, inArray, isNull } from "drizzle-orm";

import type {
  CommentIntakeStore,
  ReceiveOutcome,
} from "@/server/application/ports/comment-intake-store";
import type { GithubCommentDisposition } from "@/server/domain/github-comment";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import {
  changeRequestEntries,
  changeRequests,
  commentIntake,
  githubComments,
  workItems,
} from "@/server/infrastructure/db/schema";
import {
  appendEntries,
  insertRequest,
} from "@/server/infrastructure/db/sqlite-change-request-repository";

// 受け取り記録に書く扱い。値は domain が決める。
const INGESTED: GithubCommentDisposition = "ingested";
const SKIPPED: GithubCommentDisposition = "skipped";

// 設定の行の `id`。1行だけを持つので、常にこの値にする。
const INTAKE_ID = 1;

// 1回の問い合わせに渡す ID の数。SQLite の変数の上限に、余裕を持って収める。
const SEEN_CHUNK = 500;

/**
 * SQLite に保存する `CommentIntakeStore` を作る。
 *
 * @param db `openDatabase` で開いた接続。
 * @returns GitHub のコメントの受け取りの保存先。
 */
export function createSqliteCommentIntakeStore(
  db: AppDatabase,
): CommentIntakeStore {
  return {
    enabledAt(now) {
      return db.transaction(
        (tx) => {
          tx.insert(commentIntake)
            .values({ id: INTAKE_ID, enabledAt: now })
            .onConflictDoNothing()
            .run();
          // 行は、いま足したか、前からある。集計は常に値を返すので、行がなければ、足した時刻になる。
          return tx
            .select({ enabledAt: commentIntake.enabledAt })
            .from(commentIntake)
            .where(eq(commentIntake.id, INTAKE_ID))
            .all()
            .reduce((_first, row) => row.enabledAt, now);
        },
        { behavior: "immediate" },
      );
    },

    findSeen(nodeIds) {
      const seen = new Set<string>();
      for (let start = 0; start < nodeIds.length; start += SEEN_CHUNK) {
        const rows = db
          .select({ nodeId: githubComments.githubNodeId })
          .from(githubComments)
          .where(
            inArray(
              githubComments.githubNodeId,
              nodeIds.slice(start, start + SEEN_CHUNK),
            ),
          )
          .all();
        for (const row of rows) seen.add(row.nodeId);
      }
      return seen;
    },

    recordSkipped(comments, originRunId, at) {
      if (comments.length === 0) return;
      db.insert(githubComments)
        .values(
          comments.map((comment) => ({
            kind: comment.kind,
            githubNodeId: comment.nodeId,
            originRunId,
            disposition: SKIPPED,
            seenAt: at,
          })),
        )
        .onConflictDoNothing()
        .run();
    },

    receive(input) {
      return db.transaction(
        (tx): ReceiveOutcome => {
          const queued = tx
            .select({
              id: changeRequests.id,
              originRunId: changeRequests.originRunId,
            })
            .from(changeRequests)
            .where(
              and(
                eq(changeRequests.workItemId, input.workItemId),
                isNull(changeRequests.runId),
                isNull(changeRequests.withdrawnAt),
              ),
            )
            .get();
          if (
            queued !== undefined &&
            queued.originRunId !== input.originRunId
          ) {
            return { kind: "refused" };
          }
          // 依頼を作るのも、足すのも、確認待ちのタスクだけである。タスクは、待っている間に動いたかもしれない。
          // 並んでいる依頼が残ったまま、タスクが確認待ちを離れることがある(PR がマージされたなど)。
          const inReview = tx
            .select({ id: workItems.id })
            .from(workItems)
            .where(
              and(
                eq(workItems.id, input.workItemId),
                eq(workItems.status, "in_review"),
                isNull(workItems.deletedAt),
              ),
            )
            .get();
          if (inReview === undefined) return { kind: "refused" };
          const existing =
            input.carried.length +
            (queued === undefined
              ? 0
              : tx
                  .select({ total: count() })
                  .from(changeRequestEntries)
                  .where(eq(changeRequestEntries.changeRequestId, queued.id))
                  .all()
                  .reduce((sum, row) => sum + row.total, 0));
          const room = Math.max(0, input.maxEntries - existing);
          const taken = input.entries.slice(0, room);
          if (taken.length === 0) return { kind: "none" };
          // 記録に書けたコメントだけを、依頼にする。記録にあるコメントは、二度と依頼にしない。
          const written = new Set(
            tx
              .insert(githubComments)
              .values(
                taken.map((entry) => ({
                  kind: entry.kind,
                  githubNodeId: entry.github.nodeId,
                  originRunId: input.originRunId,
                  disposition: INGESTED,
                  seenAt: input.at,
                })),
              )
              .onConflictDoNothing()
              .returning({ nodeId: githubComments.githubNodeId })
              .all()
              .map((row) => row.nodeId),
          );
          const fresh = taken.filter((entry) =>
            written.has(entry.github.nodeId),
          );
          if (fresh.length === 0) return { kind: "none" };
          if (queued !== undefined) {
            appendEntries(tx, queued.id, [...input.carried, ...fresh]);
            return {
              kind: "appended",
              nodeIds: fresh.map((entry) => entry.github.nodeId),
            };
          }
          insertRequest(tx, {
            id: input.newRequest.id,
            workItemId: input.workItemId,
            originRunId: input.originRunId,
            requestedAt: input.newRequest.requestedAt,
            entries: [...input.carried, ...fresh],
          });
          return {
            kind: "created",
            nodeIds: fresh.map((entry) => entry.github.nodeId),
          };
        },
        { behavior: "immediate" },
      );
    },
  };
}
