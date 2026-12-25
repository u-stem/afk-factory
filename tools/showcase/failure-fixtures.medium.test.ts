import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { createWatchInternalErrorSurge } from "@/server/application/watch-internal-error-surge";
import {
  computeFailureCounts,
  groupInternalErrors,
} from "@/server/domain/metrics-failures";
import { serverStartReason } from "@/server/domain/server-start";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import { createSqliteInternalErrorStore } from "@/server/infrastructure/db/sqlite-internal-error-store";
import { createSqliteInternalErrorSurgeStore } from "@/server/infrastructure/db/sqlite-internal-error-surge-store";
import { createSqliteMetricsSource } from "@/server/infrastructure/db/sqlite-metrics-source";
import { createSqliteServerStartStore } from "@/server/infrastructure/db/sqlite-server-start-store";
import { openTestDatabase } from "@/server/infrastructure/db/test-database.test-support";

import { seedFailures } from "./failure-fixtures";

const NOW = new Date("2026-12-25T09:00:00.000Z");
const DAY_MS = 24 * 60 * 60 * 1000;

let db: AppDatabase;

beforeEach(() => {
  db = openTestDatabase();
  seedFailures(db, NOW);
});

afterEach(() => {
  db.$client.close();
});

function failuresOf(daysAgo: number, untilDaysAgo = 0) {
  return createSqliteMetricsSource(db).read(
    {
      since: new Date(NOW.getTime() - daysAgo * DAY_MS),
      until: new Date(NOW.getTime() - untilDaysAgo * DAY_MS),
    },
    "series",
  ).failures;
}

describe("seedFailures", () => {
  test.each([
    ["four weeks", 28, 0, "partial"],
    ["a week", 7, 0, "full"],
    ["the days before the record", 28, 20, "none"],
  ] as const)("shows a record for %s", (_case, since, until, recording) => {
    const counts = computeFailureCounts(failuresOf(since, until));

    expect([
      counts.internalErrors.recording,
      counts.unexpectedStops.recording,
    ]).toEqual([recording, recording]);
  });

  test("adds errors of different places and kinds", () => {
    const { rows } = groupInternalErrors(failuresOf(28).internalErrors.counts);

    expect(rows.map(({ source, count }) => [source, count])).toEqual([
      ["github", 31],
      ["npm", 3],
      ["pull_request_sync", 2],
      ["api", 1],
    ]);
  });

  test("adds a surge that the watcher of the server keeps", () => {
    const surges = createSqliteInternalErrorSurgeStore(db);
    const before = surges.open();

    createWatchInternalErrorSurge({
      errors: createSqliteInternalErrorStore(db),
      surges,
      clock: { now: () => NOW },
    })();

    expect(before).not.toBeNull();
    expect(surges.open()).toEqual(before);
  });

  test("adds two starts after an unexpected stop", () => {
    expect(failuresOf(28).unexpectedStops.count).toBe(2);
  });

  test("does not make the real start look like one after an unexpected stop", () => {
    expect(
      serverStartReason(createSqliteServerStartStore(db).latest(), []),
    ).toBe("manual");
  });
});
