import { and, asc, eq, ne } from "drizzle-orm";

import { isAbortedRun } from "@/server/application/aborted-runs";
import type { RepeatedFailureSource } from "@/server/application/ports/repeated-failure-source";
import type { FailedRun } from "@/server/domain/repeated-failures";
import { isFailureKind } from "@/server/domain/run";
import { distinctClaudeCodeVersions } from "@/server/domain/run-launch";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import {
  IMPLEMENTATION_ONLY,
  within,
} from "@/server/infrastructure/db/run-filters";
import {
  runLaunches,
  runs,
  workItems,
} from "@/server/infrastructure/db/schema";

/**
 * SQLite から、繰り返している失敗の報告に使う、失敗した実行を読む `RepeatedFailureSource` を作る。
 *
 * 失敗の詳細(`failure_detail`)は、ファクトリーが打ち切った実行を見分けるためにだけ読み、渡さない。
 * 起動の記録(`run_launches`)は、実行ごとに引かず、同じ条件の問い合わせ1回でまとめて読み、版だけを渡す。
 *
 * @param db `openDatabase` で開いた接続。
 * @returns 失敗した実行を読む ports。
 */
export function createSqliteRepeatedFailureSource(
  db: AppDatabase,
): RepeatedFailureSource {
  return {
    read(period, filter = {}) {
      // 実行の問い合わせと、起動の記録の問い合わせで、同じ実行を指す。
      const failedRuns = and(
        eq(runs.result, "failed"),
        within(runs.startedAt, period),
        IMPLEMENTATION_ONLY,
        // 作業項目を作った入口で除くときは、その項目の実行を、数えない。
        filter.excludeSource === undefined
          ? undefined
          : ne(workItems.source, filter.excludeSource),
      );
      const versionsByRun = new Map<string, (string | null)[]>();
      // 起動した順に読むので、実行ごとの版は、起動した順に並ぶ。
      const launches = db
        .select({
          runId: runLaunches.runId,
          claudeCodeVersion: runLaunches.claudeCodeVersion,
        })
        .from(runLaunches)
        .innerJoin(runs, eq(runs.id, runLaunches.runId))
        .innerJoin(workItems, eq(workItems.id, runs.workItemId))
        .where(failedRuns)
        .orderBy(asc(runLaunches.id))
        .all();
      for (const { runId, claudeCodeVersion } of launches) {
        const versions = versionsByRun.get(runId) ?? [];
        versions.push(claudeCodeVersion);
        versionsByRun.set(runId, versions);
      }
      return db
        .select({
          id: runs.id,
          workItemId: runs.workItemId,
          attempt: runs.attempt,
          repository: runs.repository,
          failureKind: runs.failureKind,
          failureDetail: runs.failureDetail,
          failedCheck: runs.failedCheck,
          startedAt: runs.startedAt,
          finishedAt: runs.finishedAt,
        })
        .from(runs)
        .innerJoin(workItems, eq(workItems.id, runs.workItemId))
        .where(failedRuns)
        .orderBy(asc(runs.startedAt), asc(runs.id))
        .all()
        .flatMap((row): FailedRun[] => {
          const { failureKind } = row;
          // 失敗の種類がなければ、どの失敗かを分けられないので、数えない。
          if (failureKind === null) return [];
          // 失敗の種類は DB では検査しない文字列なので、読み戻すときに確かめる(保存先の `toRun` と同じ)。
          if (!isFailureKind(failureKind)) {
            throw new Error(
              `Invalid run row ${row.id}: failureKind invalid_value`,
            );
          }
          if (
            isAbortedRun({
              result: "failed",
              failureKind,
              failureDetail: row.failureDetail,
            })
          ) {
            return [];
          }
          return [
            {
              runId: row.id,
              workItemId: row.workItemId,
              attempt: row.attempt,
              repository: row.repository,
              failureKind,
              failedCheck: row.failedCheck,
              claudeCodeVersions: distinctClaudeCodeVersions(
                versionsByRun.get(row.id) ?? [],
              ),
              startedAt: row.startedAt,
              failedAt: row.finishedAt ?? row.startedAt,
            },
          ];
        });
    },
  };
}
