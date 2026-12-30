import { afterEach, beforeEach, expect, test } from "bun:test";

import {
  createCiRepairsOf,
  createCurrentCiRepair,
} from "@/server/application/current-ci-repair";
import type { GithubJobLog } from "@/server/application/ports/github-review-pull-requests";
import type { InReviewRun } from "@/server/application/ports/run-repository";
import {
  createPullRequestCi,
  type SeenPullRequest,
} from "@/server/application/pull-request-ci";
import { createQueryBackoff } from "@/server/application/query-backoff";
import { createRecordCiResult } from "@/server/application/record-ci-result";
import { createRepairFailedCi } from "@/server/application/repair-failed-ci";
import { createRunFixture } from "@/server/application/run-fixture.test-support";
import { createToollessDepsForTest } from "@/server/application/toolless-judgement.test-support";
import {
  CI_RERUN_APPEAR_MS,
  type CiFailureCause,
  ciRepairActor,
} from "@/server/domain/ci-repair";
import type { HeadChecks } from "@/server/domain/commit-checks";
import { DEFAULT_FACTORY_SETTINGS } from "@/server/domain/factory-settings";
import { CI_DIAGNOSIS_FORMAT } from "@/server/infrastructure/agent/ci-diagnosis";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import { createSqliteCiRepairStore } from "@/server/infrastructure/db/sqlite-ci-repair-store";
import { createSqliteRunRepository } from "@/server/infrastructure/db/sqlite-run-repository";
import { createSqliteWorkItemRepository } from "@/server/infrastructure/db/sqlite-work-item-repository";
import { openTestDatabase } from "@/server/infrastructure/db/test-database.test-support";

const HEAD = "a".repeat(40);
const BASE = "c".repeat(40);
const MINUTE = 60_000;
const START_MS = Date.parse("2026-12-23T06:00:00.000Z");
const RUN_ID = 5;

const ORIGIN: InReviewRun = {
  ...createRunFixture(new Date(START_MS))({
    id: "run-1",
    workItemId: "item-1",
    result: "succeeded",
    repository: "acme/web",
    defaultBranch: "main",
    prNumber: 7,
  }),
  workItemKind: "feature",
};

// npm のレジストリが 403 を返し、依存を入れられなかったジョブのログ。
const NPM_FORBIDDEN: GithubJobLog = {
  steps: [
    {
      name: "Install",
      conclusion: "failure",
      startedAt: new Date("2026-12-23T06:00:10Z"),
      completedAt: new Date("2026-12-23T06:00:14Z"),
    },
  ],
  text: [
    "2026-12-23T06:00:10.0000000Z ##[group]Run npm install --global tool@1.2.3",
    "2026-12-23T06:00:10.1000000Z shell: /usr/bin/bash -e {0}",
    "2026-12-23T06:00:10.2000000Z ##[endgroup]",
    "2026-12-23T06:00:13.0000000Z npm error code E403",
    "2026-12-23T06:00:13.1000000Z npm error 403 403 Forbidden - GET https://registry.npmjs.org/tool",
    "2026-12-23T06:00:13.2000000Z npm error 403 In most cases, you or one of your dependencies are requesting",
    "2026-12-23T06:00:13.3000000Z npm error 403 a package version that is forbidden by your security policy, or",
    "2026-12-23T06:00:13.4000000Z npm error 403 on a server you do not have access to.",
    "2026-12-23T06:00:13.5000000Z npm error A complete log of this run can be found in: /home/runner/.npm/_logs/debug-0.log",
    "2026-12-23T06:00:14.0000000Z ##[error]Process completed with exit code 1.",
  ].join("\n"),
};

// 決まりでは原因を決められず、エージェントに聞くジョブのログ。
const TEST_FAILED: GithubJobLog = { steps: [], text: "(fail) adds" };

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
    status: "in_review",
    createdAt: new Date(START_MS),
    updatedAt: new Date(START_MS),
  });
  createSqliteRunRepository(db).add({
    extensionRepository: null,
    extensionSha: null,
    id: "run-1",
    workItemId: "item-1",
    attempt: 1,
    repository: "acme/web",
    branch: "feature/afk-1",
    startedAt: new Date(START_MS),
  });
});

afterEach(() => {
  db.$client.close();
});

// 1つのジョブが落ちた PR と、本物の保存先につないだ取り込みと見張り。
function setUp({ accepts = true }: { readonly accepts?: boolean } = {}) {
  let now = START_MS;
  let jobId = 11;
  let ci: "failed" | "running" | "passed" = "failed";
  let failedAt = new Date(START_MS);
  let log = NPM_FORBIDDEN;
  let answer: CiFailureCause = "undecided";
  const reruns: number[] = [];
  const agentRuns: string[] = [];
  const errors: unknown[] = [];
  const onError = (error: unknown) => {
    errors.push(error);
  };
  const clock = { now: () => new Date(now) };
  const store = createSqliteCiRepairStore(db);
  const workItems = createSqliteWorkItemRepository(db);

  const seen = (): SeenPullRequest => ({
    state: "open",
    mergeable: "mergeable",
    baseRefName: "main",
    headSha: HEAD,
    approved: false,
    autoMerge: false,
    ci: ci === "running" ? "running" : "finished",
    ...(ci === "failed" ? { ciFailed: true, ciFailedAt: failedAt } : {}),
  });
  const checks = (): HeadChecks => ({
    state: "open",
    headSha: HEAD,
    checks: [
      {
        name: "check",
        outcome:
          ci === "failed"
            ? "failure"
            : ci === "running"
              ? "in_progress"
              : "success",
        job: { id: jobId, runId: RUN_ID, startedAt: null, completedAt: null },
      },
    ],
    omitted: 0,
    rollupPending: ci === "running",
  });

  // サーバーを起こすこと。メモリの記録は、起こすたびに空になる。
  const start = () => {
    const pullRequestCi = createPullRequestCi(() => now);
    const currentRepair = createCurrentCiRepair({
      ciRepairsOf: createCiRepairsOf({ ciRepairs: store, onError }),
      runs: createSqliteRunRepository(db),
      ci: pullRequestCi,
    });
    const record = createRecordCiResult({
      ciRepairs: store,
      workItems,
      ci: pullRequestCi,
      clock,
      idGenerator: { generate: () => "repair-1" },
      onError,
    });
    const watcher = createRepairFailedCi({
      ...createToollessDepsForTest({
        workItems,
        settings: {
          get: () => ({ ...DEFAULT_FACTORY_SETTINGS, autoRun: true }),
        },
        clock,
        agent: {
          run: async ({ prompt }) => {
            agentRuns.push(prompt);
            return {
              kind: "completed",
              sessionId: "session",
              durationMs: 1,
              rateLimit: null,
              totalCostUsd: 0.01,
              resultText: "",
              structuredOutput: {
                jobs: [{ number: 1, cause: answer }],
              },
            };
          },
        },
        logError: (_message, error) => {
          errors.push(error);
        },
      }),
      runs: {
        listInReview: () => [ORIGIN],
        listPaused: () => [],
        lastPushedSha: () => HEAD,
      },
      currentRepair,
      ciRepairs: store,
      ci: pullRequestCi,
      conflicts: { has: () => false },
      conflictNeedsPerson: () => false,
      changeRequests: {
        findQueued: () => undefined,
        listMarksByPullRequest: () => [],
      },
      reviewHold: () => "settled",
      factoryStops: () => [],
      ciJobs: {
        readHeadChecks: async () => ({ ok: true, value: checks() }),
        rerunFailedJobs: async (_repository, runId) => {
          // 頼みが届く前に、記録が書けている。
          const [read] = store.listByOrigin("run-1");
          expect(read).toMatchObject({ repair: { state: "rerun" } });
          reruns.push(runId);
          return { ok: true, value: accepts };
        },
      },
      jobLogs: {
        readJobLog: async () => ({ ok: true, value: log }),
      },
      pullRequests: {
        states: async () => ({
          states: new Map([[7, seen()]]),
          rateLimited: false,
        }),
      },
      git: {
        sync: async () => ({ ok: true, defaultBranch: "main", sha: BASE }),
        mergeBase: async () => BASE,
        treeDiff: async () => [],
        textDiff: async () => "",
      },
      gitTurn: (task) => task(),
      backoff: createQueryBackoff(),
      format: CI_DIAGNOSIS_FORMAT,
      ids: { generate: () => "nonce" },
      log: () => {},
      onMayStart: () => {},
    });
    const sync = () => {
      const pullRequest = seen();
      pullRequestCi.set("run-1", HEAD, pullRequest.ci, now, pullRequest);
      record(ORIGIN, HEAD, pullRequest);
    };
    return {
      sync,
      tick: async () => {
        sync();
        await watcher.round(new AbortController().signal);
      },
      actor: () => {
        const current = currentRepair("run-1");
        return current === undefined ? undefined : ciRepairActor(current);
      },
    };
  };
  let server = start();

  return {
    reruns,
    agentRuns,
    errors,
    restart: () => {
      server = start();
    },
    // 取り込みと見張りを、1分ごとに、決めた長さだけ流す。
    pass: async (minutes: number) => {
      for (let minute = 0; minute < minutes; minute += 1) {
        now += MINUTE;
        await server.tick();
      }
    },
    // 見張りの回を挟まずに、取り込みだけを流す。
    sync: () => {
      now += MINUTE;
      server.sync();
    },
    actor: () => server.actor(),
    detectedAt: () => {
      const [read] = store.listByOrigin("run-1");
      return read?.kind === "repair" ? read.repair.detectedAt : undefined;
    },
    fetches: (fails: boolean) => {
      log = fails ? NPM_FORBIDDEN : TEST_FAILED;
    },
    answers: (cause: CiFailureCause) => {
      answer = cause;
    },
    // 流し直したジョブが動き出す。GitHub は、新しい ID を付ける。
    begin: () => {
      jobId += 1;
      ci = "running";
    },
    end: (result: "failed" | "passed") => {
      ci = result;
      // 次の取り込みまでの間に終わる。
      failedAt = new Date(now + MINUTE / 2);
    },
    repair: () => {
      const [read] = store.listByOrigin("run-1");
      return read?.kind === "repair"
        ? [read.repair.state, read.repair.cause, read.repair.reason]
        : undefined;
    },
  };
}

test("reruns a forbidden fetch of npm once, by the rule alone, until it passes", async () => {
  const world = setUp();
  await world.pass(1);
  expect(world.reruns).toEqual([RUN_ID]);
  expect(world.repair()).toEqual(["rerun", "unrelated", null]);

  world.begin();
  // 10分を超えて動いても、断念しない。
  await world.pass(25);
  expect(world.repair()).toEqual(["rerun", "unrelated", null]);
  world.end("passed");
  await world.pass(2);

  expect(world.repair()).toEqual(["recovered", "unrelated", null]);
  expect(world.reruns).toEqual([RUN_ID]);
  expect(world.agentRuns).toEqual([]);
  expect(world.errors).toEqual([]);
});

test("hands it to a person when it failed again, also over a restart", async () => {
  const world = setUp();
  await world.pass(1);
  world.restart();
  await world.pass(2);
  world.begin();
  await world.pass(3);
  world.end("failed");
  await world.pass(3);

  expect(world.repair()).toEqual(["gave_up", "unrelated", "rerun_failed"]);
  expect(world.reruns).toEqual([RUN_ID]);
});

test.each<[CiFailureCause, readonly unknown[]]>([
  ["pull_request", ["fixing", "pull_request", null]],
  ["undecided", ["gave_up", "undecided", "cause_undecided"]],
  ["unrelated", ["gave_up", "unrelated", "rerun_failed"]],
])(
  "divides the cause again, without another rerun, when its rerun fails in another way: %s",
  async (cause, expected) => {
    const world = setUp();
    await world.pass(1);
    expect(world.repair()).toEqual(["rerun", "unrelated", null]);
    const detectedAt = world.detectedAt();
    world.begin();
    await world.pass(1);
    // 依存を入れられて、テストまで進んでから落ちた。
    world.fetches(false);
    world.answers(cause);
    world.end("failed");

    await world.pass(1);
    expect(world.actor()).toBe("factory");
    await world.pass(3);

    expect<unknown>(world.repair()).toEqual(expected);
    expect(world.agentRuns).toHaveLength(1);
    expect(world.agentRuns[0]).toContain("(fail) adds");
    expect(world.reruns).toEqual([RUN_ID]);
    expect(world.detectedAt()).toEqual(detectedAt);
    expect(world.errors).toEqual([]);
  },
);

test("does not rerun the same head again after it passed and failed", async () => {
  const world = setUp();
  await world.pass(1);
  world.begin();
  world.end("passed");
  await world.pass(1);
  world.begin();
  world.end("failed");
  await world.pass(2);

  expect(world.repair()).toEqual(["gave_up", "unrelated", "rerun_failed"]);
  expect(world.reruns).toEqual([RUN_ID]);
});

test("hands it to a person when GitHub refuses the rerun", async () => {
  const world = setUp({ accepts: false });

  await world.pass(3);

  expect(world.repair()).toEqual(["gave_up", "unrelated", "rerun_refused"]);
  expect(world.reruns).toEqual([RUN_ID]);
});

test("hands it to a person when the rerun never appears", async () => {
  const world = setUp();

  await world.pass(1 + CI_RERUN_APPEAR_MS / MINUTE);

  expect(world.repair()).toEqual(["gave_up", "unrelated", "rerun_missing"]);
  expect(world.reruns).toEqual([RUN_ID]);
});

test("divides the cause again when the CI that a person reran fails", async () => {
  const world = setUp();
  world.fetches(false);
  await world.pass(1);
  expect(world.repair()).toEqual(["gave_up", "undecided", "cause_undecided"]);
  expect(world.actor()).toBe("person");
  const detectedAt = world.detectedAt();

  // 流し直していなければ、読み直すたびに分け直さない。
  await world.pass(3);
  expect(world.agentRuns).toHaveLength(1);

  world.begin();
  await world.pass(2);
  expect(world.actor()).toBe("factory");
  world.end("failed");
  world.fetches(true);
  world.sync();
  expect(world.repair()).toEqual(["detected", null, null]);
  expect(world.actor()).toBe("factory");

  await world.pass(1);
  expect(world.repair()).toEqual(["rerun", "unrelated", null]);
  expect(world.reruns).toEqual([RUN_ID]);
  // 通知の鍵が変わらないよう、見つけた時刻は残す。
  expect(world.detectedAt()).toEqual(detectedAt);
});

test("does not rerun again when the CI that a person reran fails the same way", async () => {
  const world = setUp({ accepts: false });
  await world.pass(1);
  expect(world.repair()).toEqual(["gave_up", "unrelated", "rerun_refused"]);

  world.begin();
  // 取り込みが、動いている CI を一度も読まないうちに、また落ちた。
  world.end("failed");
  await world.pass(3);

  // ファクトリーは流し直せていないので、また落ちたとは言わない。
  expect(world.repair()).toEqual(["gave_up", "unrelated", "rerun_refused"]);
  expect(world.reruns).toEqual([RUN_ID]);

  // 何度落ち直しても、通った後に落ち直しても、同じである。
  world.begin();
  world.end("passed");
  await world.pass(1);
  world.begin();
  world.end("failed");
  await world.pass(2);
  expect(world.repair()).toEqual(["gave_up", "unrelated", "rerun_refused"]);
  expect(world.reruns).toEqual([RUN_ID]);
});

test("keeps telling that the rerun never appeared when the CI that a person reran fails", async () => {
  const world = setUp();
  await world.pass(1 + CI_RERUN_APPEAR_MS / MINUTE);
  expect(world.repair()).toEqual(["gave_up", "unrelated", "rerun_missing"]);

  world.begin();
  world.end("failed");
  await world.pass(3);

  expect(world.repair()).toEqual(["gave_up", "unrelated", "rerun_missing"]);
  expect(world.reruns).toEqual([RUN_ID]);
});
