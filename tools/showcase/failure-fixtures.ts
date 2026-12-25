/**
 * 統計の「失敗」のタブの見本。内部エラーの件数と、続いている急増と、サーバーの起動の記録を足す。
 *
 * 急増は、今の件数と一緒に足す。件数がないと、見本のサーバーの見張りが、最初の回で終わらせるため。
 * 記録は、15日前に始めた形にする。4週間の期間では「記録が期間の一部だけ」になり、直近の7日では、すべて揃う。
 * 作業の失敗か停止は、ほかの見本が足した実行から数えるので、ここでは足さない。
 * 画面と API から来る値は、すべて、サーバーが本物の記録に使う保存先(store)を通して書く。
 */

import type { InternalErrorSource } from "@/server/domain/internal-error";
import type { ServerStartReason } from "@/server/domain/server-start";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import { createSqliteInternalErrorStore } from "@/server/infrastructure/db/sqlite-internal-error-store";
import { createSqliteInternalErrorSurgeStore } from "@/server/infrastructure/db/sqlite-internal-error-surge-store";
import { createSqliteServerStartStore } from "@/server/infrastructure/db/sqlite-server-start-store";
import { jstDayOf, jstDayStart } from "@/shared/calendar-day";

const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

// 記録を始めた日。今から遡る日数。
const RECORDED_DAYS_AGO = 15;

/** 足す内部エラーの組。`daysAgo` は、起きた日の、今から遡る日数で、1つが1件である。 */
type SeededErrors = {
  readonly source: InternalErrorSource;
  readonly kind: string;
  readonly daysAgo: readonly number[];
};

// 5日前と2日前は空ける。記録があって0件の日を、記録のない日と見比べられるようにするため。
const ERRORS: readonly SeededErrors[] = [
  {
    source: "github",
    kind: "gh_network",
    daysAgo: [13, 9, 9, 6, 3, 3, 3],
  },
  { source: "npm", kind: "npm_timeout", daysAgo: [11, 6, 1] },
  { source: "pull_request_sync", kind: "TypeError", daysAgo: [8, 4] },
  // 長い種類の名前。折り返しを見せるため。
  {
    source: "api",
    kind: "DrizzleQueryError, caused by SQLiteError SQLITE_BUSY",
    daysAgo: [3],
  },
];

// 急増にする件数と、起きた時と、急増と決めた時(今から遡る分)。
const SURGE = { count: 24, happenedMinutesAgo: 30, startedMinutesAgo: 25 };

/** 足す起動。`daysAgo` は、起動した日の、今から遡る日数。古い順。 */
const STARTS: readonly {
  readonly daysAgo: number;
  readonly reason: ServerStartReason;
}[] = [
  { daysAgo: RECORDED_DAYS_AGO, reason: "unknown" },
  { daysAgo: 10, reason: "unexpected" },
  { daysAgo: 7, reason: "update" },
  { daysAgo: 4, reason: "unexpected" },
  { daysAgo: 1, reason: "manual" },
];

/**
 * 見本の DB に、内部エラーの件数と、続いている急増と、サーバーの起動の記録を足す。
 *
 * @param db 見本の DB の接続。
 * @param now 今の時刻。足した日は、ここから遡る。
 */
export function seedFailures(db: AppDatabase, now: Date): void {
  // 今から `daysAgo` 日前の、JST の暦の日の、その時刻(JST)。
  const at = (daysAgo: number, hour: number) =>
    new Date(
      jstDayStart(jstDayOf(now.getTime() - daysAgo * DAY_MS)).getTime() +
        hour * HOUR_MS,
    );

  const errors = createSqliteInternalErrorStore(db);
  errors.beginRecording(at(RECORDED_DAYS_AGO, 9));
  for (const { source, kind, daysAgo } of ERRORS) {
    for (const days of daysAgo) errors.add({ at: at(days, 14), source, kind });
  }

  const minutesAgo = (minutes: number) =>
    new Date(now.getTime() - minutes * MINUTE_MS);
  for (let turn = 0; turn < SURGE.count; turn++) {
    errors.add({
      at: minutesAgo(SURGE.happenedMinutesAgo),
      source: "github",
      kind: "gh_network",
    });
  }
  createSqliteInternalErrorSurgeStore(db).start({
    startedAt: minutesAgo(SURGE.startedMinutesAgo),
    // ふだんが少ないときの、始まりの境。
    threshold: 20,
  });

  const starts = createSqliteServerStartStore(db);
  for (const [index, { daysAgo, reason }] of STARTS.entries()) {
    const id = starts.add({
      startedAt: at(daysAgo, 9),
      pid: index + 1,
      reason,
    });
    // 終わりを書かないと、見本を開いたサーバーの起動が、予期しない停止の後に数えられる。
    if (index === STARTS.length - 1) {
      starts.end(id, { at: at(daysAgo, 18), by: "SIGINT" });
    }
  }
}
