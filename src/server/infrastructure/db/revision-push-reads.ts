import { and, eq, isNotNull, sql } from "drizzle-orm";

import {
  type ChangeRequestEntryKind,
  isChangeRequestEntryKind,
} from "@/server/domain/change-request";
import type { RevisionPush } from "@/server/domain/finding-fix-rereview";
import { isReviewMode } from "@/server/domain/pull-request-review";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import {
  changeRequestEntries,
  changeRequests,
  pullRequestReviews,
  reviewFindingHandoffs,
  runs,
} from "@/server/infrastructure/db/schema";
import { ALLOWED_MODE } from "@/server/infrastructure/db/sqlite-pull-request-review-store";

/**
 * push した修正の実行の記録を、運んだ中身と一緒に読む(`RunRepository.listRevisionPushes`)。
 *
 * 知らない種別の中身と、出どころを引けない指摘は、落とさずに null で返す。落とすと、残りの中身だけで、同意を延ばしてよいと決めてしまうため。
 *
 * @param source 読む接続。
 * @param repository リポジトリの表記(`owner/name`)。大文字と小文字を区別しない。
 * @param prNumber PR の番号。
 * @returns 記録の並び。順は決めない。
 */
export function readRevisionPushes(
  source: Pick<AppDatabase, "select">,
  repository: string,
  prNumber: number,
): readonly RevisionPush[] {
  // マージして始めた修正の実行の `base_sha` は、マージのコミットである。準備のときの PR の先頭は、`conflict_head_sha` に持つ。
  const preparedHeadSha = sql<string>`coalesce(${runs.conflictHeadSha}, ${runs.baseSha})`;
  const rows = source
    .select({
      runId: runs.id,
      // NULL の行は、下の条件が除く。
      headSha: preparedHeadSha,
      pushedSha: sql<string>`${runs.pushedSha}`,
      kind: changeRequestEntries.kind,
      reviewedHeadSha: reviewFindingHandoffs.reviewedHeadSha,
      reviewMode: sql<string | null>`${ALLOWED_MODE}`,
    })
    .from(runs)
    .innerJoin(changeRequests, eq(changeRequests.runId, runs.id))
    .innerJoin(
      changeRequestEntries,
      eq(changeRequestEntries.changeRequestId, changeRequests.id),
    )
    .leftJoin(
      reviewFindingHandoffs,
      eq(reviewFindingHandoffs.entryId, changeRequestEntries.id),
    )
    .leftJoin(
      pullRequestReviews,
      eq(pullRequestReviews.runId, reviewFindingHandoffs.reviewRunId),
    )
    .where(
      and(
        isNotNull(runs.originRunId),
        isNotNull(preparedHeadSha),
        isNotNull(runs.pushedSha),
        // リポジトリと番号の絞り方は、`readConflictResolutions` と同じである。
        eq(runs.prNumber, prNumber),
        eq(sql<string>`lower(${runs.repository})`, repository.toLowerCase()),
      ),
    )
    .all();
  const found = new Map<
    string,
    RevisionPush & { readonly entries: RevisionPush["entries"][number][] }
  >();
  for (const row of rows) {
    const push = found.get(row.runId) ?? {
      headSha: row.headSha,
      pushedSha: row.pushedSha,
      entries: [],
    };
    found.set(row.runId, push);
    push.entries.push({ kind: kindOf(row.kind), finding: findingOf(row) });
  }
  return [...found.values()];
}

function kindOf(kind: string): ChangeRequestEntryKind | null {
  return isChangeRequestEntryKind(kind) ? kind : null;
}

function findingOf(row: {
  readonly reviewedHeadSha: string | null;
  readonly reviewMode: string | null;
}): RevisionPush["entries"][number]["finding"] {
  const { reviewedHeadSha, reviewMode } = row;
  if (reviewedHeadSha === null) return null;
  return {
    reviewMode:
      reviewMode !== null && isReviewMode(reviewMode) ? reviewMode : null,
    reviewedHeadSha,
  };
}
