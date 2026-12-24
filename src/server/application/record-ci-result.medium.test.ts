import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { eq } from "drizzle-orm";

import {
  createCiRepairsOf,
  createCurrentCiRepair,
} from "@/server/application/current-ci-repair";
import { createPullRequestCi } from "@/server/application/pull-request-ci";
import { createRecordCiResult } from "@/server/application/record-ci-result";
import type { CiProgress } from "@/server/domain/commit-checks";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import { ciRepairs, runs, workItems } from "@/server/infrastructure/db/schema";
import { createSqliteCiRepairStore } from "@/server/infrastructure/db/sqlite-ci-repair-store";
import { createSqliteRunRepository } from "@/server/infrastructure/db/sqlite-run-repository";
import { createSqliteWorkItemRepository } from "@/server/infrastructure/db/sqlite-work-item-repository";
import { openTestDatabase } from "@/server/infrastructure/db/test-database.test-support";

const STARTED_AT = new Date("2026-12-01T00:00:00.000Z");
const HEAD = "a".repeat(40);
const NEXT = "b".repeat(40);
const ORIGIN = { id: "run-1", workItemId: "item-1" };

let db: AppDatabase;

beforeEach(() => {
  db = openTestDatabase();
  createSqliteWorkItemRepository(db).add({
    id: "item-1",
    source: "ui",
    title: "Title",
    kind: "feature",
    description: "",
    productId: null,
    repository: null,
    status: "todo",
    createdAt: STARTED_AT,
    updatedAt: STARTED_AT,
  });
  addRun("run-1", 1, STARTED_AT);
});

afterEach(() => {
  db.$client.close();
});

function addRun(id: string, attempt: number, startedAt: Date) {
  createSqliteRunRepository(db).add({
    extensionRepository: null,
    extensionSha: null,
    id,
    workItemId: "item-1",
    attempt,
    repository: "acme/web",
    branch: "feature/afk-1",
    startedAt,
  });
}

function setup() {
  let now = STARTED_AT.getTime() + 60_000;
  let ids = 0;
  const errors: unknown[] = [];
  const store = createSqliteCiRepairStore(db);
  const ci = createPullRequestCi(() => now);
  const onError = (error: unknown) => {
    errors.push(error);
  };
  const record = createRecordCiResult({
    ciRepairs: store,
    workItems: createSqliteWorkItemRepository(db),
    ci,
    clock: { now: () => new Date(now) },
    idGenerator: { generate: () => `repair-${++ids}` },
    onError,
  });
  const current = createCurrentCiRepair({
    ciRepairsOf: createCiRepairsOf({ ciRepairs: store, onError }),
    runs: createSqliteRunRepository(db),
    ci,
  });
  return {
    errors,
    // PR の取り込みの1回分。1分ごとに流れる。
    sync: (headSha: string, progress?: CiProgress, ciFailed?: true) => {
      now += 60_000;
      ci.set(ORIGIN.id, headSha, progress);
      record(ORIGIN, headSha, {
        ...(progress === undefined ? {} : { ci: progress }),
        ...(ciFailed === undefined ? {} : { ciFailed }),
      });
    },
    states: () =>
      store
        .listByOrigin(ORIGIN.id)
        .map((read) =>
          read.kind === "repair"
            ? `${read.repair.headSha.slice(0, 1)} ${read.repair.state}`
            : "invalid",
        ),
    current: () => current(ORIGIN.id),
    now: () => new Date(now),
  };
}

describe("createRecordCiResult", () => {
  test("records a failure once for a head", () => {
    const { sync, states, current } = setup();

    sync(HEAD, "finished", true);
    sync(HEAD, "finished", true);

    expect(states()).toEqual(["a detected"]);
    expect(current()?.id).toBe("repair-1");
  });

  test("waits until every check finished", () => {
    const { sync, states } = setup();

    sync(HEAD, "running", true);

    expect(states()).toEqual([]);
  });

  test("records nothing for a CI that passed", () => {
    const { sync, states } = setup();

    sync(HEAD, "finished");

    expect(states()).toEqual([]);
  });

  test("records that the CI of the head passed later", () => {
    const { sync, states, current } = setup();
    sync(HEAD, "finished", true);

    sync(HEAD, "running", true);
    expect(states()).toEqual(["a detected"]);
    sync(HEAD, "finished");

    expect(states()).toEqual(["a recovered"]);
    expect(current()).toBeUndefined();
  });

  test("does not take a CI it could not read as passed", () => {
    const { sync, states } = setup();
    sync(HEAD, "finished", true);

    sync(HEAD);

    expect(states()).toEqual(["a detected"]);
  });

  test("ends the failure of the last head before the CI of the new one finishes", () => {
    const { sync, states } = setup();
    sync(HEAD, "finished", true);

    sync(NEXT, "running");
    expect(states()).toEqual(["a superseded"]);
    sync(NEXT, "finished", true);

    expect(states()).toEqual(["b detected", "a superseded"]);
  });

  test("records nothing for an item marked as deleted", () => {
    const { sync, states } = setup();
    db.update(workItems).set({ deletedAt: STARTED_AT }).run();

    sync(HEAD, "finished", true);

    expect(states()).toEqual([]);
  });

  test("reports an error without throwing it", () => {
    const { sync, errors } = setup();
    db.run("drop table ci_repairs");

    sync(HEAD, "finished", true);

    expect(errors).toHaveLength(1);
  });
});

describe("createCurrentCiRepair", () => {
  test("tells whether the CI of the failed head runs", () => {
    const { sync, current } = setup();
    sync(HEAD, "finished", true);
    expect(current()?.ciRunning).toBe(false);

    sync(HEAD, "running", true);
    expect(current()?.ciRunning).toBe(true);
    // 読めなかった回は、前の回のままにする。
    sync(HEAD);
    expect(current()?.ciRunning).toBe(true);
    sync(HEAD, "finished", true);

    expect(current()?.ciRunning).toBe(false);
  });

  test("leaves out a failure that a later run pushed over", () => {
    const { sync, current, now } = setup();
    sync(HEAD, "finished", true);
    addRun("run-2", 2, new Date(now().getTime() + 1));
    db.update(runs)
      .set({ originRunId: "run-1", pushedSha: NEXT })
      .where(eq(runs.id, "run-2"))
      .run();

    expect(current()).toBeUndefined();
  });

  test("leaves out a row with a wrong value and reports it", () => {
    const { sync, current, errors } = setup();
    sync(HEAD, "finished", true);
    db.update(ciRepairs).set({ state: "other" }).run();

    expect(current()).toBeUndefined();
    expect(errors).toHaveLength(1);
  });
});
