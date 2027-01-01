import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { carriedEntries } from "@/server/application/carried-entries";
import { createPullRequestConflicts } from "@/server/application/pull-request-conflicts";
import { createQueueAutoConflictResolution } from "@/server/application/queue-auto-conflict-resolution";
import { createRequestConflictResolution } from "@/server/application/request-conflict-resolution";
import {
  AUTO_CONFLICT_ENTRY_BODY,
  CONFLICT_ENTRY_BODY,
} from "@/server/domain/change-request";
import { DEFAULT_FACTORY_SETTINGS } from "@/server/domain/factory-settings";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import { createSqliteChangeRequestRepository } from "@/server/infrastructure/db/sqlite-change-request-repository";
import { createSqliteRunRepository } from "@/server/infrastructure/db/sqlite-run-repository";
import { createSqliteWorkItemRepository } from "@/server/infrastructure/db/sqlite-work-item-repository";
import { openTestDatabase } from "@/server/infrastructure/db/test-database.test-support";

// 保存先は本物(SQLite)で、PR の印と設定は偽である。
// 並べる決めが保存先の事実だけで決まること(再起動しても同じ)と、同じ状態の2回目の回が何も足さないことを確かめる。

const AT = new Date("2026-12-04T09:00:00.000Z");
const LATER = new Date("2026-12-05T09:00:00.000Z");
const START = "a".repeat(40);
const PUSHED = "b".repeat(40);
const PR_URL = "https://github.com/acme/web/pull/7";

let db: AppDatabase;
let nudges: number;

beforeEach(() => {
  db = openTestDatabase();
  nudges = 0;
});

afterEach(() => {
  db.$client.close();
});

// PR を作った実行 run-1 を持つ、確認待ちのタスク item-a。run-1 は PUSHED を push した。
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
  return { items, runs, requests: createSqliteChangeRequestRepository(db) };
}

// サーバーを起こし直した後のように、メモリに何も持たない状態で、並べるユースケースを作る。
function build(options: { readonly autoRun?: boolean } = {}) {
  const conflicts = createPullRequestConflicts();
  conflicts.set("run-1", true);
  const queue = createQueueAutoConflictResolution({
    workItems: createSqliteWorkItemRepository(db),
    runs: createSqliteRunRepository(db),
    changeRequests: createSqliteChangeRequestRepository(db),
    settings: {
      get: () => ({
        ...DEFAULT_FACTORY_SETTINGS,
        autoRun: options.autoRun ?? true,
      }),
    },
    conflicts,
    reviewHold: () => false,
    clock: { now: () => LATER },
    idGenerator: { generate: () => crypto.randomUUID() },
    onMayStart: () => {
      nudges += 1;
    },
  });
  return (headSha: string | null = PUSHED) => {
    const origin = createSqliteRunRepository(db)
      .listInReview()
      .find((run) => run.id === "run-1");
    if (origin === undefined) throw new Error("run-1 is not in review");
    return queue(origin, {
      baseRefName: "main",
      headSha,
      approved: false,
      autoMerge: false,
    });
  };
}

// 自動の解消の依頼で、修正の実行 run-2 を始め、`pushed` のコミットを push して(または push せずに)終える。タスクは確認待ちに戻る。
function startAndEndAutoRun(
  parts: ReturnType<typeof inReview>,
  pushed: string | null,
  at: Date,
) {
  const { items, requests } = parts;
  const queued = requests.findQueued("item-a");
  if (queued === undefined) throw new Error("no request is queued");
  items.startRevision({
    requestId: queued.id,
    run: {
      extensionRepository: null,
      extensionSha: null,
      id: "run-2",
      workItemId: "item-a",
      attempt: 2,
      repository: "acme/web",
      branch: "feature/afk-1",
      startedAt: at,
      originRunId: "run-1",
      continuesRunId: null,
      startSha: START,
      prNumber: 7,
      prUrl: PR_URL,
      defaultBranch: "main",
    },
    change: {
      at,
      actor: "factory",
      reason: "change_requested",
      runId: "run-2",
    },
  });
  items.setStatus("item-a", "running", "in_review", {
    at,
    actor: "factory",
    reason: pushed === null ? "request_answered" : "pr_updated",
    runId: "run-2",
    run: {
      result: "succeeded",
      finishedAt: at,
      ...(pushed === null ? {} : { pushedSha: pushed }),
    },
  });
}

describe("queueing the automatic resolution against the real store", () => {
  test("queues one request that holds one auto_conflict entry", () => {
    const { requests } = inReview();

    build()();

    expect(
      requests
        .findQueued("item-a")
        ?.entries.map((entry) => [entry.kind, entry.body, entry.github]),
    ).toEqual([["auto_conflict", AUTO_CONFLICT_ENTRY_BODY, null]]);
  });

  test("asks the start check to run once", () => {
    inReview();

    build()();

    expect(nudges).toBe(1);
  });

  test("adds nothing in a second round in the same state, and does not hit the one queued request per item", () => {
    const { requests } = inReview();
    const queue = build();

    queue();
    queue();

    expect([requests.listQueued().length, nudges]).toEqual([1, 1]);
  });

  test("keeps the request that it queued when the second round finds the same state", () => {
    const { requests } = inReview();
    const queue = build();
    queue();
    const before = requests.findQueued("item-a");
    queue();

    expect(requests.findQueued("item-a")).toEqual(before);
  });

  test("queues nothing while auto run is off, and leaves nothing behind", () => {
    const { requests } = inReview();

    build({ autoRun: false })();

    expect(requests.listQueued()).toEqual([]);
  });

  test("queues nothing for a head that the factory did not push", () => {
    const { requests } = inReview();

    build()("c".repeat(40));

    expect(requests.listQueued()).toEqual([]);
  });

  describe("after an automatic attempt that pushed nothing", () => {
    test("queues nothing again, even for a server that has just restarted", () => {
      const parts = inReview();
      build()();
      startAndEndAutoRun(parts, null, AT);

      // 起こし直した後と同じに、新しいユースケースを、メモリに何も持たずに作る。
      build()();

      expect(parts.requests.listQueued()).toEqual([]);
    });

    test("queues nothing again when the run failed because the review state was not safe", () => {
      const parts = inReview();
      build()();
      startAndEndAutoRun(parts, null, AT);
      // 終わりを、承認を見つけた失敗に書き換える。push していない失敗は、成功なしの終わりと同じに数える。
      parts.runs.update("run-2", {
        result: "failed",
        failureKind: "review_state_unsafe",
      });

      build()();

      expect(parts.requests.listQueued()).toEqual([]);
    });

    test("queues again once the factory pushed after the attempt", () => {
      const parts = inReview();
      build()();
      startAndEndAutoRun(parts, null, AT);
      // 人の依頼で、ファクトリーが後から push した。
      const later = "d".repeat(40);
      parts.runs.add({
        extensionRepository: null,
        extensionSha: null,
        id: "run-3",
        workItemId: "item-a",
        attempt: 3,
        repository: "acme/web",
        branch: "feature/afk-1",
        startedAt: LATER,
      });
      parts.runs.update("run-3", {
        originRunId: "run-1",
        result: "succeeded",
        pushedSha: later,
      });

      build()(later);

      expect(parts.requests.findQueued("item-a")?.entries[0]?.kind).toBe(
        "auto_conflict",
      );
    });
  });

  test("queues again after an automatic attempt that pushed, as the default branch moved on", () => {
    const parts = inReview();
    build()();
    startAndEndAutoRun(parts, "e".repeat(40), AT);

    build()("e".repeat(40));

    expect(parts.requests.findQueued("item-a")?.entries[0]?.kind).toBe(
      "auto_conflict",
    );
  });
});

describe("after a person withdrew the automatic request", () => {
  const AFTER = new Date("2026-12-06T09:00:00.000Z");

  // 並べた依頼を、実行を始める前に取り下げる。
  function queueAndWithdraw() {
    const parts = inReview();
    build()();
    parts.requests.withdrawQueued("item-a", LATER);
    return parts;
  }

  // ファクトリーが、取り下げの後に push した、PR への実行を足す。
  function addLaterPush(parts: ReturnType<typeof inReview>, sha: string) {
    parts.runs.add({
      extensionRepository: null,
      extensionSha: null,
      id: "run-3",
      workItemId: "item-a",
      attempt: 3,
      repository: "acme/web",
      branch: "feature/afk-1",
      startedAt: AFTER,
    });
    parts.runs.update("run-3", {
      originRunId: "run-1",
      result: "succeeded",
      pushedSha: sha,
    });
  }

  test("queues nothing in the next round", () => {
    const { requests } = queueAndWithdraw();

    build()();

    expect(requests.listQueued()).toEqual([]);
  });

  test("queues nothing again, even for a server that has just restarted", () => {
    const { requests } = queueAndWithdraw();
    build()();

    build()();

    expect(requests.listQueued()).toEqual([]);
  });

  test("keeps the withdrawn request as a row, so that the store can tell", () => {
    const { requests } = queueAndWithdraw();

    expect(requests.lastAutomaticAttempt("run-1")).toEqual({
      runId: null,
      requestedAt: LATER,
    });
  });

  test("queues again when the factory pushed later and the pull request conflicts again", () => {
    const parts = queueAndWithdraw();
    const later = "d".repeat(40);
    addLaterPush(parts, later);

    build()(later);

    expect(parts.requests.findQueued("item-a")?.entries[0]?.kind).toBe(
      "auto_conflict",
    );
  });

  // 取り下げるのは、頼まないという意思である。人の中身を足した依頼を取り下げても、頼み直さない。
  test("is stopped by a withdrawn request that a human upgraded", () => {
    const parts = inReview();
    build()();
    parts.requests.appendToQueued(
      "item-a",
      [
        {
          id: "asked",
          kind: "conflict",
          github: null,
          body: CONFLICT_ENTRY_BODY,
        },
      ],
      50,
    );
    parts.requests.withdrawQueued("item-a", LATER);

    build()();

    expect(parts.requests.listQueued()).toEqual([]);
  });

  test("is stopped by a request that a human asked with the button and then withdrew", () => {
    const parts = inReview();
    parts.requests.add({
      id: "asked",
      workItemId: "item-a",
      originRunId: "run-1",
      entries: [
        {
          id: "entry-asked",
          kind: "conflict",
          github: null,
          body: CONFLICT_ENTRY_BODY,
        },
      ],
      requestedAt: LATER,
    });
    parts.requests.withdrawQueued("item-a", LATER);

    build()();

    expect(parts.requests.listQueued()).toEqual([]);
  });

  test("lets the button queue a request of a human, which starts without auto run", () => {
    const parts = queueAndWithdraw();
    const conflicts = createPullRequestConflicts();
    conflicts.set("run-1", true);
    const resolve = createRequestConflictResolution({
      workItems: createSqliteWorkItemRepository(db),
      runs: createSqliteRunRepository(db),
      conflicts,
      changeRequests: createSqliteChangeRequestRepository(db),
      clock: { now: () => AFTER },
      idGenerator: { generate: () => crypto.randomUUID() },
      onMayStart: () => undefined,
    });

    const result = resolve("item-a", "screen");

    expect([
      result,
      parts.requests.findQueued("item-a")?.entries.map((entry) => entry.kind),
    ]).toEqual([{ ok: true }, ["conflict"]]);
  });
});

test("a resolution that a person asks for stands after what an agent added", () => {
  const parts = inReview();
  const conflicts = createPullRequestConflicts();
  conflicts.set("run-1", true);
  parts.requests.add({
    id: "request-agent",
    workItemId: "item-a",
    originRunId: "run-1",
    entries: (["delegated_conflict", "delegated"] as const).map((kind) => ({
      id: `entry-${kind}`,
      kind,
      github: null,
      body: "Asked over MCP",
    })),
    requestedAt: LATER,
  });
  const resolve = createRequestConflictResolution({
    workItems: createSqliteWorkItemRepository(db),
    runs: createSqliteRunRepository(db),
    conflicts,
    changeRequests: createSqliteChangeRequestRepository(db),
    clock: { now: () => LATER },
    idGenerator: { generate: () => crypto.randomUUID() },
    onMayStart: () => undefined,
  });

  resolve("item-a", "screen");

  expect(
    parts.requests.findQueued("item-a")?.entries.map((entry) => entry.kind),
  ).toEqual(["delegated_conflict", "delegated", "conflict"]);
});

describe("the comments of a failed run", () => {
  const COMMENT = {
    id: "entry-comment",
    kind: "issue_comment",
    github: {
      nodeId: "IC_1",
      databaseId: 1,
      threadNodeId: null,
      path: null,
      line: null,
      originalLine: null,
      startLine: null,
      diffHunk: null,
      commitOid: null,
      outdated: false,
      inForeignThread: false,
      commentedAt: AT,
    },
    body: "Rename the helper.",
  } as const;

  // GitHub のコメントだけの依頼で修正の実行を始め、失敗させる。タスクは確認待ちに戻る。
  function failCommentRun(parts: ReturnType<typeof inReview>) {
    parts.requests.add({
      id: "request-comment",
      workItemId: "item-a",
      originRunId: "run-1",
      entries: [COMMENT],
      requestedAt: AT,
    });
    parts.items.startRevision({
      requestId: "request-comment",
      run: {
        extensionRepository: null,
        extensionSha: null,
        id: "run-2",
        workItemId: "item-a",
        attempt: 2,
        repository: "acme/web",
        branch: "feature/afk-1",
        startedAt: AT,
        originRunId: "run-1",
        continuesRunId: null,
        startSha: START,
        prNumber: 7,
        prUrl: PR_URL,
        defaultBranch: "main",
      },
      change: {
        at: AT,
        actor: "human",
        reason: "change_requested",
        runId: "run-2",
      },
    });
    parts.items.setStatus("item-a", "running", "in_review", {
      at: AT,
      actor: "factory",
      reason: "checks_failed",
      runId: "run-2",
      run: { result: "failed", finishedAt: AT },
    });
  }

  test("are not carried into the request that the factory queues by itself", () => {
    const parts = inReview();
    failCommentRun(parts);

    build()();

    expect(
      parts.requests.findQueued("item-a")?.entries.map((entry) => entry.kind),
    ).toEqual(["auto_conflict"]);
  });

  describe("after the request that the factory queued by itself ended", () => {
    const AFTER = new Date("2026-12-06T09:00:00.000Z");

    // 失敗したコメントの実行の後に、ファクトリーが並べた依頼を、`how` で終える。
    function endAutoRequest(
      parts: ReturnType<typeof inReview>,
      how: "succeeded" | "failed" | "canceled" | "withdrawn" | "queued",
    ) {
      failCommentRun(parts);
      build()();
      if (how === "queued") return;
      if (how === "withdrawn") {
        parts.requests.withdrawQueued("item-a", LATER);
        return;
      }
      const queued = parts.requests.findQueued("item-a");
      if (queued === undefined) throw new Error("no request is queued");
      parts.items.startRevision({
        requestId: queued.id,
        run: {
          extensionRepository: null,
          extensionSha: null,
          id: "run-3",
          workItemId: "item-a",
          attempt: 3,
          repository: "acme/web",
          branch: "feature/afk-1",
          startedAt: LATER,
          originRunId: "run-1",
          continuesRunId: null,
          startSha: START,
          prNumber: 7,
          prUrl: PR_URL,
          defaultBranch: "main",
        },
        change: {
          at: LATER,
          actor: "factory",
          reason: "change_requested",
          runId: "run-3",
        },
      });
      parts.items.setStatus("item-a", "running", "in_review", {
        at: AFTER,
        actor: "factory",
        reason: how === "succeeded" ? "pr_updated" : "agent_error",
        runId: "run-3",
        run:
          how === "succeeded"
            ? {
                result: "succeeded",
                finishedAt: AFTER,
                pushedSha: "e".repeat(40),
              }
            : { result: how, finishedAt: AFTER },
      });
    }

    function askToResolve(at: Date) {
      const conflicts = createPullRequestConflicts();
      conflicts.set("run-1", true);
      return createRequestConflictResolution({
        workItems: createSqliteWorkItemRepository(db),
        runs: createSqliteRunRepository(db),
        conflicts,
        changeRequests: createSqliteChangeRequestRepository(db),
        clock: { now: () => at },
        idGenerator: { generate: () => crypto.randomUUID() },
        onMayStart: () => undefined,
      });
    }

    // 受け取りが新しい依頼を作るときに呼ぶ、持ち越しを、本物の保存先で呼ぶ。
    function carriedForComments() {
      return carriedEntries(
        {
          changeRequests: createSqliteChangeRequestRepository(db),
          runs: createSqliteRunRepository(db),
          idGenerator: { generate: () => crypto.randomUUID() },
        },
        "item-a",
        "run-1",
      ).map((entry) => entry.kind);
    }

    test.each([
      "succeeded",
      "failed",
      "canceled",
      "withdrawn",
      "queued",
    ] as const)(
      "carries the comments into the request that a person asks for next, when it ended as %s",
      (how) => {
        const parts = inReview();
        endAutoRequest(parts, how);
        if (how === "queued") parts.requests.withdrawQueued("item-a", LATER);

        askToResolve(AFTER)("item-a", "screen");

        expect(
          parts.requests
            .findQueued("item-a")
            ?.entries.map((entry) => entry.kind),
        ).toEqual(["issue_comment", "conflict"]);
      },
    );

    test.each([
      "succeeded",
      "failed",
      "canceled",
      "withdrawn",
      "queued",
    ] as const)(
      "carries the comments into the request of the next comments, when it ended as %s",
      (how) => {
        const parts = inReview();
        endAutoRequest(parts, how);
        if (how === "queued") parts.requests.withdrawQueued("item-a", LATER);

        expect(carriedForComments()).toEqual(["issue_comment"]);
      },
    );

    test("carries nothing into the request of the factory itself", () => {
      const parts = inReview();
      failCommentRun(parts);

      build()();

      expect(
        parts.requests.findQueued("item-a")?.entries.map((entry) => entry.kind),
      ).toEqual(["auto_conflict"]);
    });

    test("carries nothing when a request of a person came between and ended", () => {
      const parts = inReview();
      endAutoRequest(parts, "succeeded");

      expect(askToResolve(AFTER)("item-a", "screen")).toEqual({ ok: true });
      // 人の依頼を、始めて、成功で終える。
      const queued = parts.requests.findQueued("item-a");
      if (queued === undefined) throw new Error("no request is queued");
      parts.items.startRevision({
        requestId: queued.id,
        run: {
          extensionRepository: null,
          extensionSha: null,
          id: "run-4",
          workItemId: "item-a",
          attempt: 4,
          repository: "acme/web",
          branch: "feature/afk-1",
          startedAt: AFTER,
          originRunId: "run-1",
          continuesRunId: null,
          startSha: START,
          prNumber: 7,
          prUrl: PR_URL,
          defaultBranch: "main",
        },
        change: {
          at: AFTER,
          actor: "human",
          reason: "change_requested",
          runId: "run-4",
        },
      });
      parts.items.setStatus("item-a", "running", "in_review", {
        at: AFTER,
        actor: "factory",
        reason: "pr_updated",
        runId: "run-4",
        run: { result: "succeeded", finishedAt: AFTER },
      });

      expect(carriedForComments()).toEqual([]);
    });
  });

  test("are still carried into the request that a person asks for", () => {
    const parts = inReview();
    failCommentRun(parts);
    const conflicts = createPullRequestConflicts();
    conflicts.set("run-1", true);
    const resolve = createRequestConflictResolution({
      workItems: createSqliteWorkItemRepository(db),
      runs: createSqliteRunRepository(db),
      conflicts,
      changeRequests: createSqliteChangeRequestRepository(db),
      clock: { now: () => LATER },
      idGenerator: { generate: () => crypto.randomUUID() },
      onMayStart: () => undefined,
    });

    resolve("item-a", "screen");

    expect(
      parts.requests.findQueued("item-a")?.entries.map((entry) => entry.kind),
    ).toEqual(["issue_comment", "conflict"]);
  });

  describe("when a person takes over the request that the factory queued by itself", () => {
    // 失敗したコメントの実行の後に、ファクトリーが依頼を並べ、人がボタンを押す。
    function takeOver() {
      const parts = inReview();
      failCommentRun(parts);
      build()();
      const conflicts = createPullRequestConflicts();
      conflicts.set("run-1", true);
      const resolve = createRequestConflictResolution({
        workItems: createSqliteWorkItemRepository(db),
        runs: createSqliteRunRepository(db),
        conflicts,
        changeRequests: createSqliteChangeRequestRepository(db),
        clock: { now: () => LATER },
        idGenerator: { generate: () => crypto.randomUUID() },
        onMayStart: () => undefined,
      });
      return { parts, resolve };
    }

    test("holds the comments of the failed run before the entry of the person", () => {
      const { parts, resolve } = takeOver();

      resolve("item-a", "screen");

      expect(
        parts.requests.findQueued("item-a")?.entries.map((entry) => entry.kind),
      ).toEqual(["issue_comment", "conflict"]);
    });

    test("keeps the one request that the factory queued", () => {
      const { parts, resolve } = takeOver();
      const before = parts.requests.findQueued("item-a")?.id;

      resolve("item-a", "screen");

      expect(parts.requests.findQueued("item-a")?.id).toBe(before);
    });

    test("carries the comment with its origin on GitHub and with no reply, under a new id", () => {
      const { parts, resolve } = takeOver();

      resolve("item-a", "screen");

      const [carried] = parts.requests.findQueued("item-a")?.entries ?? [];
      expect({
        github: carried?.github,
        reply: carried?.reply,
        sameId: carried?.id === COMMENT.id,
      }).toEqual({ github: COMMENT.github, reply: null, sameId: false });
    });

    test("carries nothing twice when the button is pressed again", () => {
      const { parts, resolve } = takeOver();
      resolve("item-a", "screen");

      resolve("item-a", "screen");

      expect(
        parts.requests.findQueued("item-a")?.entries.map((entry) => entry.kind),
      ).toEqual(["issue_comment", "conflict"]);
    });

    test("carries the comments on to the next request when the taken-over request fails too", () => {
      const { parts, resolve } = takeOver();
      resolve("item-a", "screen");
      const queued = parts.requests.findQueued("item-a");
      if (queued === undefined) throw new Error("no request is queued");
      parts.items.startRevision({
        requestId: queued.id,
        run: {
          extensionRepository: null,
          extensionSha: null,
          id: "run-3",
          workItemId: "item-a",
          attempt: 3,
          repository: "acme/web",
          branch: "feature/afk-1",
          startedAt: LATER,
          originRunId: "run-1",
          continuesRunId: null,
          startSha: START,
          prNumber: 7,
          prUrl: PR_URL,
          defaultBranch: "main",
        },
        change: {
          at: LATER,
          actor: "human",
          reason: "change_requested",
          runId: "run-3",
        },
      });
      parts.items.setStatus("item-a", "running", "in_review", {
        at: LATER,
        actor: "factory",
        reason: "checks_failed",
        runId: "run-3",
        run: { result: "failed", finishedAt: LATER },
      });

      expect(
        carriedEntries(
          {
            changeRequests: createSqliteChangeRequestRepository(db),
            runs: createSqliteRunRepository(db),
            idGenerator: { generate: () => crypto.randomUUID() },
          },
          "item-a",
          "run-1",
        ).map((entry) => entry.kind),
      ).toEqual(["issue_comment"]);
    });
  });
});
