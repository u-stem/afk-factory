import { and, eq, isNotNull, sql } from "drizzle-orm";

import {
  asksOnlyToResolveConflict,
  type ChangeRequestEntryKind,
  isChangeRequestEntryKind,
} from "@/server/domain/change-request";
import type { ConflictResolution } from "@/server/domain/conflict-resolution-chain";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import {
  changeRequestEntries,
  changeRequests,
  runs,
} from "@/server/infrastructure/db/schema";

/**
 * 衝突の解消だけを頼まれて push した修正の実行の記録を読む(`RunRepository.listConflictResolutions`)。
 *
 * 実行の保存先と、修正の後の再レビューの保存先が、同じ決まりで読むために、ここに1つだけ置く。
 * 依頼を引けない実行と、知らない種別の中身を持つ依頼の実行は、解消だけとは言えないので、除く。
 *
 * @param source 読む接続。
 * @param repository リポジトリの表記(`owner/name`)。大文字と小文字を区別しない。
 * @param prNumber PR の番号。
 * @returns 記録の並び。順は決めない。
 */
export function readConflictResolutions(
  source: Pick<AppDatabase, "select">,
  repository: string,
  prNumber: number,
): readonly ConflictResolution[] {
  const rows = source
    .select({
      runId: runs.id,
      // NULL の行は、下の条件が除く。
      headSha: sql<string>`${runs.conflictHeadSha}`,
      pushedSha: sql<string>`${runs.pushedSha}`,
      kind: changeRequestEntries.kind,
    })
    .from(runs)
    .innerJoin(changeRequests, eq(changeRequests.runId, runs.id))
    .innerJoin(
      changeRequestEntries,
      eq(changeRequestEntries.changeRequestId, changeRequests.id),
    )
    .where(
      and(
        isNotNull(runs.originRunId),
        isNotNull(runs.conflictHeadSha),
        isNotNull(runs.pushedSha),
        // リポジトリと番号の絞り方は、`listPullRequestCreations` と同じである。
        eq(runs.prNumber, prNumber),
        eq(sql<string>`lower(${runs.repository})`, repository.toLowerCase()),
      ),
    )
    .all();
  const found = new Map<
    string,
    {
      readonly resolution: ConflictResolution;
      readonly entries: { readonly kind: ChangeRequestEntryKind }[];
      known: boolean;
    }
  >();
  for (const { runId, headSha, pushedSha, kind } of rows) {
    const run = found.get(runId) ?? {
      resolution: { headSha, pushedSha },
      entries: [],
      known: true,
    };
    found.set(runId, run);
    if (isChangeRequestEntryKind(kind)) run.entries.push({ kind });
    else run.known = false;
  }
  return [...found.values()]
    .filter(({ known, entries }) => known && asksOnlyToResolveConflict(entries))
    .map(({ resolution }) => resolution);
}
