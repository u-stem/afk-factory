// 内部エラーの件数から、通知までを通しで確かめる。
// 見張りと保存先と人の出番はサーバーに、通知の計画は画面にあり、どちらの層のテストからも、もう一方を読めないので、ここに置く。

import { describe, expect, test } from "bun:test";

import { planNotifications } from "@/client/lib/notification-plan";
import { listAttention } from "@/server/application/attention";
import { createWatchInternalErrorSurge } from "@/server/application/watch-internal-error-surge";
import { createSqliteInternalErrorStore } from "@/server/infrastructure/db/sqlite-internal-error-store";
import { createSqliteInternalErrorSurgeStore } from "@/server/infrastructure/db/sqlite-internal-error-surge-store";
import { openTestDatabase } from "@/server/infrastructure/db/test-database.test-support";

const HOUR_MS = 60 * 60 * 1000;
const START = Date.parse("2026-12-20T00:00:00.000Z");

/**
 * 1時間ごとの件数を順に起こし、見張りと画面の読み直しを、20分ごとに流す。
 *
 * @param counts 1時間ごとの件数。
 * @param recordedHours 始まりより前に、0件の記録がある時間。省くと、急増を決めるのに足りる長さ。
 * @returns `shown` は、通知を出した時(始まりからの時間)。`listed` は、時ごとの、その時の終わりに人の出番があったか。
 */
function play(counts: readonly number[], recordedHours = 26) {
  const db = openTestDatabase();
  const errors = createSqliteInternalErrorStore(db);
  const surges = createSqliteInternalErrorSurgeStore(db);
  const clock = { at: START };
  const now = () => new Date(clock.at);
  errors.beginRecording(new Date(START - recordedHours * HOUR_MS));
  const watch = createWatchInternalErrorSurge({
    errors,
    surges,
    clock: { now },
  });
  const shown: number[] = [];
  const listed: boolean[] = [];
  let handled: readonly string[] = [];
  for (const [hour, count] of counts.entries()) {
    for (const third of [0, 1, 2]) {
      clock.at = START + (hour + third / 3) * HOUR_MS;
      // 3回に分けて起こす。端数は、最初の回に足す。
      const part = Math.floor(count / 3) + (third === 0 ? count % 3 : 0);
      for (let turn = 0; turn < part; turn++) {
        errors.add({ at: now(), source: "github", kind: "gh_network" });
      }
      watch();
      const entries = listAttention({
        idleReason: null,
        inReviewCount: 0,
        awaitingInputCount: 0,
        gateReviewCount: 0,
        inputRequests: [],
        pausedRuns: [],
        stopResumes: new Map(),
        recentlyFinished: [],
        failedRevisions: [],
        answeredRevisions: [],
        pausedIntakes: [],
        heldReplies: [],
        conflictingPullRequests: [],
        failedCis: [],
        reportedRuns: [],
        issueChanges: [],
        scheduledChecks: [],
        mergeProblems: [],
        surge: surges.open(),
        newPhones: [],
        stops: { findByRunId: () => undefined },
        workItems: {
          findById: () => undefined,
          lastStatusChange: () => undefined,
        },
      });
      const plan = planNotifications({
        entries,
        handled,
        shown: [],
        looking: false,
      });
      handled = plan.handled;
      shown.push(...plan.show.map(() => hour));
      if (third === 2) listed.push(entries.length > 0);
    }
  }
  db.$client.close();
  return { shown, listed };
}

const QUIET = Array.from({ length: 10 }, () => 0);

describe("a surge of internal errors", () => {
  test("notifies once, and stays among what needs a person", () => {
    const { shown, listed } = play([0, 0, 60, 60, 60]);

    expect([shown, listed]).toEqual([[2], [false, false, true, true, true]]);
  });

  test("does not notify again while the number goes back and forth over the limit", () => {
    const { shown } = play([0, 30, 3, 9, 25, 2, 8, 19, 4, 21, 6, 30]);

    expect(shown).toEqual([1]);
  });

  test("does not notify a small number that goes up and down", () => {
    const { shown } = play([0, 5, 9, 1, 8, 9, 0, 9, 9, 3, 7, 0, 9]);

    expect(shown).toEqual([]);
  });

  test("goes away when it calms down, and notifies the next one", () => {
    const { shown, listed } = play([0, 40, ...QUIET, 40]);

    expect([shown, listed[8], listed.at(-1)]).toEqual([[1, 12], false, true]);
  });

  test("notifies a smaller one after a long one", () => {
    const long = Array.from({ length: 9 * 24 }, () => 30);
    const { shown } = play([0, ...long, ...QUIET, 25]);

    expect(shown).toEqual([1, 1 + long.length + QUIET.length]);
  });

  test("goes away at the usual number where errors are common, even after a long one", () => {
    const usual = (length: number) => Array.from({ length }, () => 10);
    const before = [...usual(48), ...Array.from({ length: 9 * 24 }, () => 100)];
    // 長い急増の直後と、1日を過ぎた後のどちらでも、いつもの件数では始まらない。
    const { shown, listed } = play([...before, ...usual(40), 300], 0);

    expect([shown, listed[before.length + 8], listed.at(-2)]).toEqual([
      [48, before.length + 40],
      false,
      false,
    ]);
  });

  test("does not take the usual number as a surge when the record has just begun", () => {
    const usual = Array.from({ length: 30 }, () => 10);
    const { shown } = play([...usual, 200], 0);

    expect(shown).toEqual([30]);
  });

  test("reads the errors of the whole seven days before", () => {
    // 始まりの500件は、記録が短いので急増にしない。7日の端の、この件数だけで、境が30件になる。
    const quiet = Array.from({ length: 168 }, () => 0);
    const { shown } = play([500, ...quiet, 25], 0);

    expect(shown).toEqual([]);
  });
});
