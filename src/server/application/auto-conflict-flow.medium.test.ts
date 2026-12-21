import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { sql } from "drizzle-orm";

import type { FoundRepository } from "@/server/application/ports/github-repositories";
import { createPullRequestCi } from "@/server/application/pull-request-ci";
import { createPullRequestConflicts } from "@/server/application/pull-request-conflicts";
import { answerAllWith } from "@/server/application/pull-request-states.test-support";
import { createQueueAutoConflictResolution } from "@/server/application/queue-auto-conflict-resolution";
import { createRepositoryConfigs } from "@/server/application/repository-configs";
import { createRunControl } from "@/server/application/run-control";
import { createStartBlocks } from "@/server/application/start-blocks";
import { createStartNextWorkItem } from "@/server/application/start-next-work-item";
import { createSyncPullRequests } from "@/server/application/sync-pull-requests";
import {
  DEFAULT_FACTORY_SETTINGS,
  type FactorySettings,
} from "@/server/domain/factory-settings";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import { createSqliteChangeRequestRepository } from "@/server/infrastructure/db/sqlite-change-request-repository";
import { createSqliteRunRepository } from "@/server/infrastructure/db/sqlite-run-repository";
import { createSqliteWorkItemRepository } from "@/server/infrastructure/db/sqlite-work-item-repository";
import { createSqliteWorkItemSplitRepository } from "@/server/infrastructure/db/sqlite-work-item-split-repository";
import { openTestDatabase } from "@/server/infrastructure/db/test-database.test-support";

// 本物の保存先(SQLite)で、衝突した PR の自動の解消を、並べるところから、修正の実行を始めるところまで通す。
// PR の取り込みが印を付けて並べ、着手の確かめが、自動進行が入っているときだけ選んで始める。
// 実行の中身(エージェント)は、本物が要るので、始めた実行の ID を記録するだけの偽にする。

const AT = new Date("2026-12-04T09:00:00.000Z");
const NOW = new Date("2026-12-10T09:00:00.000Z");
const START = "a".repeat(40);
const PUSHED = "b".repeat(40);
const PR_URL = "https://github.com/acme/web/pull/7";

let db: AppDatabase;

beforeEach(() => {
  db = openTestDatabase();
});

afterEach(() => {
  db.$client.close();
});

// PR を作った実行 run-1 を持つ、確認待ちの項目 item-a。run-1 が push したコミットは PUSHED である。
function inReview() {
  const items = createSqliteWorkItemRepository(db);
  const runs = createSqliteRunRepository(db);
  items.add({
    id: "item-a",
    source: "ui",
    title: "Title",
    kind: "feature",
    description: "",
    productId: null,
    repository: null,
    status: "in_review",
    createdAt: AT,
    updatedAt: AT,
  });
  runs.add({
    extensionRepository: null,
    extensionSha: null,
    id: "run-1",
    workItemId: "item-a",
    attempt: 1,
    repository: "acme/web",
    branch: "feature/afk-1",
    startedAt: AT,
  });
  runs.update("run-1", {
    result: "succeeded",
    startSha: START,
    prNumber: 7,
    prUrl: PR_URL,
    pushedSha: PUSHED,
    defaultBranch: "main",
  });
}

const FOUND: { ok: true; value: FoundRepository } = {
  ok: true,
  value: {
    viewerLogin: "kumo-labs",
    repository: {
      githubId: "R_1",
      fullName: "acme/web",
      isPrivate: false,
      isArchived: false,
      permission: "WRITE",
      owner: { kind: "organization", login: "acme", viewerIsMember: true },
    },
  },
};

// 実物の保存先に、偽の GitHub と git と実行を足して、PR の取り込みと着手の確かめを組み立てる。
function build(settings: { autoRun: boolean }) {
  const current: FactorySettings = {
    ...DEFAULT_FACTORY_SETTINGS,
    autoRun: settings.autoRun,
  };
  const runs = createSqliteRunRepository(db);
  const items = createSqliteWorkItemRepository(db);
  const changeRequests = createSqliteChangeRequestRepository(db);
  const conflicts = createPullRequestConflicts();
  const startedRuns: string[] = [];
  const sync = createSyncPullRequests({
    finishReviews: () => undefined,
    runs,
    control: createRunControl(),
    workItems: items,
    configs: { forget: () => undefined },
    blocks: { clearConfig: () => undefined },
    onMayStart: () => undefined,
    conflicts,
    ci: createPullRequestCi(() => 0),
    autoResolution: createQueueAutoConflictResolution({
      workItems: items,
      runs,
      changeRequests,
      settings: { get: () => current },
      conflicts,
      clock: { now: () => NOW },
      idGenerator: { generate: () => crypto.randomUUID() },
      onMayStart: () => undefined,
    }),
    pullRequests: {
      states: answerAllWith({
        state: "open",
        mergeable: "conflicting",
        baseRefName: "main",
        headSha: PUSHED,
        approved: false,
        autoMerge: false,
      }),
    },
    git: {
      pullRequestCommits: async () => ({ ok: true, commits: [] }),
      removeWorktree: async () => undefined,
    },
    gitTurn: (task) => task(),
    cleanups: { schedule: () => undefined },
    clock: { now: () => NOW },
    dirs: { runs: "/data/runs" },
    log: () => undefined,
    onError: () => undefined,
  });
  let nextId = 0;
  const startNext = createStartNextWorkItem({
    splits: createSqliteWorkItemSplitRepository(db),
    settings: { get: () => current },
    runs,
    workItems: items,
    changeRequests,
    inputRequests: { listAnswered: () => [], countUnanswered: () => 0 },
    products: { list: () => [], findById: () => undefined },
    pullRequests: { findByWorkItem: () => undefined },
    status: {
      login: async () => ({ loggedIn: true, expiresAt: null }),
      lastRateLimit: () => null,
    },
    git: { branchTaken: async () => false },
    ghLogin: { check: async () => true },
    leakScanner: { available: async () => true },
    checkRepository: async () => ({
      kind: "allowed",
      fullName: "acme/web",
      githubId: "R_1",
    }),
    github: { findByName: async () => FOUND },
    configs: createRepositoryConfigs({
      git: {
        sync: async () => ({ ok: true, defaultBranch: "main", sha: START }),
        readFile: async () => undefined,
      },
      parseRepoConfig: () => ({ kind: "missing" }),
      clock: { now: () => NOW },
      onError: () => undefined,
    }),
    checkConfigs: async () => undefined,
    // 拡張リポジトリを結んだプロダクトはないので、確かめは使われない。
    extensionChecks: {
      beginRound: () => ({
        check: async () => {
          throw new Error("no extension repository is linked");
        },
      }),
    },
    checkExtensions: async () => undefined,
    blocks: createStartBlocks(),
    // CI の終わりは待たない。
    reviewCiWait: {
      waits: async () => false,
      settle: () => undefined,
      keepOnly: () => undefined,
    },
    hold: { active: () => false },
    update: {
      reserveAutomatic: () => false,
      canReserveAutomatic: () => false,
    },
    patternJudging: { isJudging: () => false },
    findingHolds: { labelOf: () => "present" },
    state: { record: () => undefined },
    clock: { now: () => NOW },
    ids: {
      generate: () => {
        nextId += 1;
        return `run-new-${nextId}`;
      },
    },
    control: { activeRunIds: () => [] },
    runWorkItem: async (runId) => {
      startedRuns.push(runId);
    },
    onRunSettled: () => undefined,
    onError: () => undefined,
  });
  return { sync, startNext, changeRequests, startedRuns };
}

function actorOf(reason: string) {
  return db.values(
    sql`SELECT actor, from_status, to_status FROM work_item_status_changes WHERE reason = ${reason}`,
  );
}

describe("the automatic resolution of a conflicting pull request, from the check to the start", () => {
  test("queues in the check, and the scheduler starts it as a move of the factory while auto run is on", async () => {
    inReview();
    const world = build({ autoRun: true });

    await world.sync();
    const idle = await world.startNext();

    expect([idle, world.startedRuns, actorOf("change_requested")]).toEqual([
      { started: "item-a" },
      ["run-new-1"],
      [["factory", "in_review", "running"]],
    ]);
  });

  test("queues nothing while auto run is off, so the scheduler has nothing to start", async () => {
    inReview();
    const world = build({ autoRun: false });

    await world.sync();

    expect([world.changeRequests.listQueued(), world.startedRuns]).toEqual([
      [],
      [],
    ]);
  });

  test("does not start a request that waited when auto run was switched off after it was queued", async () => {
    inReview();
    const queued = build({ autoRun: true });
    await queued.sync();
    const off = build({ autoRun: false });

    const result = await off.startNext();

    expect([result, off.startedRuns]).toEqual([{ idle: "auto_run_off" }, []]);
  });
});
