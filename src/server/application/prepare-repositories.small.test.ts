import { describe, expect, test } from "bun:test";

import type { DraftRepositoryConfig } from "@/server/application/draft-repository-config";
import type { PreparationChange } from "@/server/application/ports/preparation-records";
import type { RepoConfigRead } from "@/server/application/ports/repo-config";
import { latestOf } from "@/server/application/preparation-rows.test-support";
import { createPrepareRepositories } from "@/server/application/prepare-repositories";
import type {
  ConfigCheckOutcome,
  ConfigRound,
} from "@/server/application/repository-configs";
import type { VerifyPreparation } from "@/server/application/verify-preparation";
import type { StoredRepository } from "@/server/domain/repository-identity";
import {
  newAttempt,
  type Preparation,
} from "@/server/domain/repository-preparation";

const NOW = new Date("2026-12-07T09:00:00.000Z");
const SHA = "a".repeat(40);
const MISSING: RepoConfigRead = { kind: "missing" };
const PRESENT: RepoConfigRead = {
  kind: "present",
  config: {
    setup: [],
    checks: [{ name: "test", run: "bun test" }],
    prTemplate: null,
    protectedPaths: [],
  },
};
const WEB: StoredRepository = {
  id: "r1",
  productId: "p1",
  fullName: "acme/web",
  githubId: "R_1",
};
const WEB_AGAIN: StoredRepository = {
  id: "r2",
  productId: "p2",
  fullName: "Acme/Web",
  githubId: "R_1",
};
const API: StoredRepository = {
  id: "r3",
  productId: "p1",
  fullName: "acme/api",
  githubId: "R_2",
};

type Options = {
  readonly registered?: readonly StoredRepository[];
  readonly rows?: readonly Preparation[];
  /** リポジトリごとの、最後に読んだ結果。 */
  readonly last?: Readonly<Record<string, RepoConfigRead>>;
  /** リポジトリごとの、回の確かめの答え。なければ、最後の結果を先頭で読んだ答え。 */
  readonly checks?: Readonly<Record<string, ConfigCheckOutcome>>;
  /** 書き換えを断る試みの ID。ほかの操作が先に状態を変えた場合の偽物。 */
  readonly rejectedUpdates?: readonly string[];
  readonly draft?: DraftRepositoryConfig;
  readonly verify?: VerifyPreparation;
  readonly onError?: (error: unknown) => void;
  /** 案作りが終わったときの知らせが投げる値。省くと投げない。 */
  readonly settledThrows?: unknown;
};

function setUp(options: Options = {}) {
  const rows: Preparation[] = [...(options.rows ?? [])];
  const updates: [string, string, PreparationChange][] = [];
  const drafted: {
    id: string;
    repository: string;
    baseSha: string;
    previous: unknown;
    failure: unknown;
  }[] = [];
  const checked: [string, boolean][] = [];
  const verified: string[] = [];
  const settled = { count: 0 };
  // 案作りが終わって `onSettled` が呼ばれたら解ける。待たずに始めた案作りの終わりを、時間を使わずに待つため。
  const settledOnce = Promise.withResolvers<void>();
  let nextId = 0;
  const round: ConfigRound = {
    check: async (repository, { throttle }) => {
      checked.push([repository, throttle]);
      return (
        options.checks?.[repository] ?? {
          kind: "checked",
          sha: SHA,
          read: options.last?.[repository] ?? MISSING,
        }
      );
    },
  };
  const prepare = createPrepareRepositories({
    products: { listRegisteredRepositories: () => options.registered ?? [WEB] },
    preparations: {
      list: () => rows,
      latest: (repository) => latestOf(rows, repository),
      add: (row) => {
        rows.push(row);
      },
      update: (id, from, change) => {
        updates.push([id, from, change]);
        return !options.rejectedUpdates?.includes(id);
      },
    },
    configs: {
      last: (repository) => {
        const read = options.last?.[repository];
        return read === undefined ? undefined : { sha: SHA, read };
      },
    },
    draft:
      options.draft ??
      (async (input) => {
        drafted.push({
          id: input.preparation.id,
          repository: input.repository,
          baseSha: input.baseSha,
          previous: input.previousDraft,
          failure: input.previousFailure,
        });
      }),
    verify:
      options.verify ??
      (async (preparation) => {
        verified.push(preparation.id);
      }),
    clock: { now: () => NOW },
    ids: {
      generate: () => {
        nextId += 1;
        return `new-${nextId}`;
      },
    },
    onSettled: () => {
      settled.count += 1;
      settledOnce.resolve();
      if ("settledThrows" in options) throw options.settledThrows;
    },
    onError: options.onError ?? (() => {}),
  });
  return {
    prepare,
    round,
    rows,
    updates,
    drafted,
    verified,
    checked,
    settled,
    settledOnce,
  };
}

function attempt(
  id: string,
  overrides: Partial<Preparation> = {},
  repository: StoredRepository = WEB,
): Preparation {
  return {
    ...newAttempt({
      id,
      repository,
      trigger: "human",
      baseSha: null,
      now: NOW,
    }),
    ...overrides,
  };
}

describe("checkConfigs", () => {
  test("checks each registered repository once, throttled", async () => {
    const { prepare, round, checked } = setUp({
      registered: [WEB, WEB_AGAIN, API],
    });
    await prepare.checkConfigs(round);
    expect(checked).toEqual([
      ["acme/web", true],
      ["acme/api", true],
    ]);
  });

  test("does not fetch a repository whose config was present", async () => {
    const { prepare, round, checked } = setUp({
      last: { "acme/web": PRESENT },
    });
    await prepare.checkConfigs(round);
    expect(checked).toEqual([]);
  });

  const INVALID: RepoConfigRead = {
    kind: "invalid",
    issues: { items: [{ kind: "json" }], omitted: 0 },
  };
  const DONE = { state: "done", finishedAt: NOW, updatedAt: NOW } as const;

  test.each([
    ["awaiting approval", "present", PRESENT, "awaiting_approval"],
    ["awaiting approval", "invalid", INVALID, "awaiting_approval"],
    ["queued", "present", PRESENT, "drafting"],
    ["queued", "invalid", INVALID, "drafting"],
  ] as const)(
    "closes an open attempt when the config is found (%s, %s)",
    async (_case, _read, read, from) => {
      const row =
        from === "drafting"
          ? attempt("p1")
          : attempt("p1", { state: from, baseSha: SHA });
      const { prepare, round, updates } = setUp({
        rows: [row],
        last: { "acme/web": read },
      });
      await prepare.checkConfigs(round);
      expect(updates).toEqual([["p1", from, DONE]]);
    },
  );

  const EARLIER = new Date("2026-12-06T09:00:00.000Z");

  test.each([
    ["dismissed", "present", PRESENT, "dismissed"],
    ["failed", "invalid", INVALID, "failed"],
  ] as const)(
    "closes a finished attempt when the config is found, keeping its end time (%s, %s)",
    async (_case, _read, read, from) => {
      const { prepare, round, updates } = setUp({
        rows: [
          attempt("p1", { state: from, baseSha: SHA, finishedAt: EARLIER }),
        ],
        last: { "acme/web": read },
      });
      await prepare.checkConfigs(round);
      expect(updates).toEqual([
        ["p1", from, { state: "done", finishedAt: EARLIER, updatedAt: NOW }],
      ]);
    },
  );

  test("keeps a running draft when the config is found", async () => {
    const { prepare, round, updates } = setUp({
      rows: [attempt("p1", { baseSha: SHA })],
      last: { "acme/web": PRESENT },
    });
    await prepare.checkConfigs(round);
    expect(updates).toEqual([]);
  });

  test("keeps an attempt while the config is missing", async () => {
    const { prepare, round, updates } = setUp({
      rows: [attempt("p1", { state: "awaiting_approval", baseSha: SHA })],
      last: { "acme/web": MISSING },
    });
    await prepare.checkConfigs(round);
    expect(updates).toEqual([]);
  });
});

describe("startDraft", () => {
  const DONE = { state: "done", finishedAt: NOW, updatedAt: NOW } as const;

  test("checks a candidate throttled", async () => {
    const { prepare, round, checked } = setUp({
      last: { "acme/web": MISSING },
    });
    await prepare.startDraft(round, true);
    expect(checked).toEqual([["acme/web", true]]);
  });

  test("starts from the last read commit when the fetch was throttled", async () => {
    const { prepare, round, drafted } = setUp({
      last: { "acme/web": MISSING },
      checks: { "acme/web": { kind: "throttled" } },
    });
    await prepare.startDraft(round, true);
    expect(drafted.map((entry) => entry.baseSha)).toEqual([SHA]);
  });

  test("skips a throttled candidate that was never read", async () => {
    const { prepare, round, drafted } = setUp({
      rows: [attempt("p1")],
      checks: { "acme/web": { kind: "throttled" } },
    });
    await prepare.startDraft(round, false);
    expect(drafted).toEqual([]);
  });

  test("does not start a queued attempt that is not the latest", async () => {
    const { prepare, round, drafted } = setUp({
      rows: [attempt("p1"), attempt("p2", { state: "failed" })],
    });
    await prepare.startDraft(round, false);
    expect(drafted).toEqual([]);
  });

  test("starts a queued attempt before a repository without attempts", async () => {
    const { prepare, round, drafted } = setUp({
      registered: [WEB, API],
      rows: [attempt("p1", {}, API)],
      last: { "acme/web": MISSING, "acme/api": MISSING },
    });
    await prepare.startDraft(round, true);
    expect(drafted.map((entry) => entry.id)).toEqual(["p1"]);
  });

  test("starts the oldest queued attempt first", async () => {
    const { prepare, round, drafted } = setUp({
      registered: [WEB, API],
      rows: [attempt("p1", {}, API), attempt("p2")],
    });
    await prepare.startDraft(round, false);
    expect(drafted.map((entry) => entry.id)).toEqual(["p1"]);
  });
  test("drafts a registered repository without config and without attempts", async () => {
    const { prepare, round, drafted } = setUp({
      last: { "acme/web": MISSING },
    });
    await prepare.startDraft(round, true);
    expect(drafted).toEqual([
      {
        id: "new-1",
        repository: "acme/web",
        baseSha: SHA,
        previous: null,
        failure: null,
      },
    ]);
  });

  test("records the new attempt as started at the synced head", async () => {
    const { prepare, round, rows } = setUp({ last: { "acme/web": MISSING } });
    await prepare.startDraft(round, true);
    expect(rows.map((row) => [row.trigger, row.baseSha])).toEqual([
      ["auto", SHA],
    ]);
  });

  test("returns the started attempt", async () => {
    const { prepare, round } = setUp({ last: { "acme/web": MISSING } });
    expect(await prepare.startDraft(round, true)).toBe("new-1");
  });

  test("returns nothing when no draft starts", async () => {
    const { prepare, round } = setUp({ last: { "acme/web": PRESENT } });
    expect(await prepare.startDraft(round, true)).toBeUndefined();
  });

  test("does not draft automatically with auto-run off", async () => {
    const { prepare, round, drafted } = setUp({
      last: { "acme/web": MISSING },
    });
    await prepare.startDraft(round, false);
    expect(drafted).toEqual([]);
  });

  test.each(["failed", "dismissed", "done"] as const)(
    "does not draft again after an attempt (%s)",
    async (state) => {
      const { prepare, round, drafted } = setUp({
        rows: [attempt("p1", { state })],
        last: { "acme/web": MISSING },
      });
      await prepare.startDraft(round, true);
      expect(drafted).toEqual([]);
    },
  );

  test("does not draft a repository whose config is invalid", async () => {
    const { prepare, round, drafted } = setUp({
      last: {
        "acme/web": {
          kind: "invalid",
          issues: { items: [{ kind: "json" }], omitted: 0 },
        },
      },
    });
    await prepare.startDraft(round, true);
    expect(drafted).toEqual([]);
  });

  test("starts a draft requested by a human with auto-run off", async () => {
    const { prepare, round, drafted } = setUp({ rows: [attempt("p1")] });
    await prepare.startDraft(round, false);
    expect(drafted.map((entry) => entry.id)).toEqual(["p1"]);
  });

  test("writes the base commit of a queued attempt when it starts", async () => {
    const { prepare, round, updates } = setUp({ rows: [attempt("p1")] });
    await prepare.startDraft(round, false);
    expect(updates).toEqual([
      [
        "p1",
        "drafting",
        {
          baseSha: SHA,
          githubId: "R_1",
          fullName: "acme/web",
          updatedAt: NOW,
        },
      ],
    ]);
  });

  test("keeps the recorded GitHub id when the registration has none", async () => {
    const { prepare, round, updates } = setUp({
      registered: [{ ...WEB, githubId: null }],
      rows: [attempt("p1")],
    });
    await prepare.startDraft(round, false);
    expect(updates[0]?.[2].githubId).toBe("R_1");
  });

  test("skips a queued attempt that another operation changed first", async () => {
    const { prepare, round, drafted } = setUp({
      registered: [WEB, API],
      rows: [attempt("p1"), attempt("p2", {}, API)],
      rejectedUpdates: ["p1"],
    });
    await prepare.startDraft(round, false);
    expect(drafted.map((entry) => entry.id)).toEqual(["p2"]);
  });

  test("waits for auto-run to restart an automatic attempt", async () => {
    const { prepare, round, drafted } = setUp({
      rows: [attempt("p1", { trigger: "auto" })],
    });
    await prepare.startDraft(round, false);
    expect(drafted).toEqual([]);
  });

  test("passes the previous draft for the removed checks", async () => {
    const draft = {
      setup: [],
      checks: [],
      prTemplate: null,
      protectedPaths: [],
      excluded: [],
      removedChecks: [],
      reviewPoints: [],
    };
    const { prepare, round, drafted } = setUp({
      rows: [attempt("p0", { state: "dismissed", draft }), attempt("p1")],
    });
    await prepare.startDraft(round, true);
    expect(drafted[0]?.previous).toEqual(draft);
  });

  const FAILED_NOTICE = {
    kind: "check_failed",
    phase: "checks",
    name: "test",
    run: "bun test",
    outputTail: "1 fail",
  } as const;

  test("passes the failed command of the previous attempt", async () => {
    const { prepare, round, drafted } = setUp({
      rows: [
        attempt("p0", { state: "dismissed", notice: FAILED_NOTICE }),
        attempt("p1"),
      ],
    });
    await prepare.startDraft(round, true);
    expect(drafted[0]?.failure).toEqual({
      run: "bun test",
      outputTail: "1 fail",
    });
  });

  test("passes no failure when the previous notice is another kind", async () => {
    const notice = {
      kind: "leftover",
      phase: "checks",
      paths: ["a"],
      truncated: false,
    } as const;
    const { prepare, round, drafted } = setUp({
      rows: [attempt("p0", { state: "dismissed", notice }), attempt("p1")],
    });
    await prepare.startDraft(round, true);
    expect(drafted[0]?.failure).toBeNull();
  });

  test("passes no failure without a previous attempt", async () => {
    const { prepare, round, drafted } = setUp({ rows: [attempt("p1")] });
    await prepare.startDraft(round, true);
    expect(drafted[0]?.failure).toBeNull();
  });

  test("skips a repository that cannot be synced", async () => {
    const { prepare, round, drafted } = setUp({
      registered: [API, WEB],
      last: { "acme/api": MISSING, "acme/web": MISSING },
      checks: { "acme/api": { kind: "unsynced" } },
    });
    await prepare.startDraft(round, true);
    expect(drafted.map((entry) => entry.repository)).toEqual(["acme/web"]);
  });

  test("closes a queued attempt whose config appeared", async () => {
    const { prepare, round, updates } = setUp({
      rows: [attempt("p1")],
      checks: { "acme/web": { kind: "checked", sha: SHA, read: PRESENT } },
    });
    await prepare.startDraft(round, false);
    expect(updates).toEqual([["p1", "drafting", DONE]]);
  });

  test("ignores attempts of repositories that no product registers", async () => {
    const { prepare, round, drafted } = setUp({
      registered: [API],
      rows: [attempt("p1")],
    });
    await prepare.startDraft(round, false);
    expect(drafted).toEqual([]);
  });

  test("asks for the next start check when the draft ends", async () => {
    const { prepare, round, settled, settledOnce } = setUp({
      last: { "acme/web": MISSING },
    });
    await prepare.startDraft(round, true);
    await settledOnce.promise;
    expect(settled.count).toBe(1);
  });

  test("passes an exception thrown by the draft to onError", async () => {
    const failure = new Error("draft broke");
    const errors: unknown[] = [];
    const { prepare, round, settledOnce } = setUp({
      last: { "acme/web": MISSING },
      draft: () => Promise.reject(failure),
      onError: (error) => errors.push(error),
    });
    await prepare.startDraft(round, true);
    await settledOnce.promise;
    expect(errors).toEqual([failure]);
  });
});

describe("startDraft when the error handler throws", () => {
  test("still asks for the next start check", async () => {
    const { prepare, round, settled, settledOnce } = setUp({
      last: { "acme/web": MISSING },
      draft: () => Promise.reject(new Error("draft broke")),
      onError: () => {
        throw new Error("handler broke");
      },
    });
    await prepare.startDraft(round, true);
    await settledOnce.promise;
    expect(settled.count).toBe(1);
  });
});

describe("startDraft when the settle handler throws", () => {
  test("passes the exception to onError", async () => {
    const failure = new Error("settle broke");
    const reported = Promise.withResolvers<unknown>();
    const { prepare, round } = setUp({
      last: { "acme/web": MISSING },
      settledThrows: failure,
      onError: (error) => reported.resolve(error),
    });
    await prepare.startDraft(round, true);
    expect(await reported.promise).toBe(failure);
  });
});

describe("hasRequestedDraft", () => {
  test("finds a queued attempt requested by a human", () => {
    const { prepare } = setUp({ rows: [attempt("p1")] });
    expect(prepare.hasRequestedDraft()).toBe(true);
  });

  test("ignores a queued automatic attempt", () => {
    const { prepare } = setUp({ rows: [attempt("p1", { trigger: "auto" })] });
    expect(prepare.hasRequestedDraft()).toBe(false);
  });
});

describe("hasQueuedVerification", () => {
  test("finds a queued verification of a registered repository", () => {
    const { prepare } = setUp({
      rows: [attempt("p1", { state: "verify_queued" })],
    });
    expect(prepare.hasQueuedVerification()).toBe(true);
  });

  test("ignores an attempt that is not queued for verification", () => {
    const { prepare } = setUp({
      rows: [attempt("p1", { state: "awaiting_approval" })],
    });
    expect(prepare.hasQueuedVerification()).toBe(false);
  });

  test("ignores a queued verification of a repository that is not registered", () => {
    const { prepare } = setUp({
      registered: [API],
      rows: [attempt("p1", { state: "verify_queued" })],
    });
    expect(prepare.hasQueuedVerification()).toBe(false);
  });

  test("looks at the latest attempt only", () => {
    const { prepare } = setUp({
      rows: [
        attempt("p1", { state: "verify_queued" }),
        attempt("p2", { state: "dismissed" }),
      ],
    });
    expect(prepare.hasQueuedVerification()).toBe(false);
  });
});

describe("countInReview", () => {
  const IN_REVIEW = { state: "in_review" } as const;

  test("counts registered repositories whose latest attempt is in review", () => {
    const { prepare } = setUp({
      registered: [WEB, API],
      rows: [attempt("p1", IN_REVIEW), attempt("p2", IN_REVIEW, API)],
    });
    expect(prepare.countInReview()).toBe(2);
  });

  test("counts a repository registered in two products once", () => {
    const { prepare } = setUp({
      registered: [WEB, WEB_AGAIN],
      rows: [attempt("p1", IN_REVIEW)],
    });
    expect(prepare.countInReview()).toBe(1);
  });

  test("ignores a repository that is not registered", () => {
    const { prepare } = setUp({
      registered: [API],
      rows: [attempt("p1", IN_REVIEW)],
    });
    expect(prepare.countInReview()).toBe(0);
  });

  test("looks at the latest attempt only", () => {
    const { prepare } = setUp({
      rows: [attempt("p1", IN_REVIEW), attempt("p2", { state: "done" })],
    });
    expect(prepare.countInReview()).toBe(0);
  });
});

describe("holdingSlot", () => {
  test("says a draft that is being made holds the slot", () => {
    const { prepare } = setUp({
      rows: [attempt("p1", { state: "drafting", baseSha: SHA })],
    });
    expect(prepare.holdingSlot()).toBe("drafting");
  });

  test("does not count a draft that waits to start", () => {
    const { prepare } = setUp({
      rows: [attempt("p1", { state: "drafting", baseSha: null })],
    });
    expect(prepare.holdingSlot()).toBeNull();
  });

  test("says a verification that is running holds the slot", () => {
    const { prepare } = setUp({
      rows: [attempt("p1", { state: "verifying" })],
    });
    expect(prepare.holdingSlot()).toBe("verifying");
  });

  test.each([
    ["awaiting approval", "awaiting_approval"],
    ["verify queued", "verify_queued"],
    ["in review", "in_review"],
    ["failed", "failed"],
    ["done", "done"],
  ] as const)("does not count an attempt that is %s", (_case, state) => {
    const { prepare } = setUp({ rows: [attempt("p1", { state })] });
    expect(prepare.holdingSlot()).toBeNull();
  });

  test("ignores a repository that is not registered", () => {
    const { prepare } = setUp({
      registered: [API],
      rows: [attempt("p1", { state: "drafting", baseSha: SHA })],
    });
    expect(prepare.holdingSlot()).toBeNull();
  });

  test("looks at the latest attempt only", () => {
    const { prepare } = setUp({
      rows: [
        attempt("p1", { state: "drafting", baseSha: SHA }),
        attempt("p2", { state: "dismissed" }),
      ],
    });
    expect(prepare.holdingSlot()).toBeNull();
  });
});

describe("startVerification", () => {
  const QUEUED = { state: "verify_queued" } as const;

  test("returns the queued verification it started", () => {
    const { prepare } = setUp({ rows: [attempt("p1", QUEUED)] });
    expect(prepare.startVerification()).toBe("p1");
  });

  test("calls the verification before it returns", () => {
    const { prepare, verified } = setUp({ rows: [attempt("p1", QUEUED)] });
    prepare.startVerification();
    expect(verified).toEqual(["p1"]);
  });

  test("passes the queued attempt to the verification", () => {
    const row = attempt("p1", QUEUED);
    const passed: Preparation[] = [];
    const { prepare } = setUp({
      rows: [row],
      verify: async (preparation) => {
        passed.push(preparation);
      },
    });
    prepare.startVerification();
    expect(passed).toEqual([row]);
  });

  test("returns nothing when no verification is queued", () => {
    const { prepare } = setUp({
      rows: [attempt("p1", { state: "awaiting_approval" })],
    });
    expect(prepare.startVerification()).toBeUndefined();
  });

  test("ignores a queued verification of a repository that is not registered", () => {
    const { prepare, verified } = setUp({
      registered: [API],
      rows: [attempt("p1", QUEUED)],
    });
    prepare.startVerification();
    expect(verified).toEqual([]);
  });

  test("ignores a queued verification that is not the latest attempt", () => {
    const { prepare, verified } = setUp({
      rows: [attempt("p1", QUEUED), attempt("p2", { state: "dismissed" })],
    });
    prepare.startVerification();
    expect(verified).toEqual([]);
  });

  test("starts the oldest queued verification first", () => {
    const { prepare, verified } = setUp({
      registered: [WEB, API],
      rows: [attempt("p1", QUEUED, API), attempt("p2", QUEUED)],
    });
    prepare.startVerification();
    expect(verified).toEqual(["p1"]);
  });

  test("asks for the next start check when the verification ends", async () => {
    const { prepare, settled, settledOnce } = setUp({
      rows: [attempt("p1", QUEUED)],
    });
    prepare.startVerification();
    await settledOnce.promise;
    expect(settled.count).toBe(1);
  });

  test("passes an exception thrown by the verification to onError", async () => {
    const failure = new Error("verification broke");
    const errors: unknown[] = [];
    const { prepare, settledOnce } = setUp({
      rows: [attempt("p1", QUEUED)],
      verify: () => Promise.reject(failure),
      onError: (error) => errors.push(error),
    });
    prepare.startVerification();
    await settledOnce.promise;
    expect(errors).toEqual([failure]);
  });

  test("passes an exception thrown when the verification ends to onError", async () => {
    const failure = new Error("settle broke");
    const reported = Promise.withResolvers<unknown>();
    const { prepare } = setUp({
      rows: [attempt("p1", QUEUED)],
      settledThrows: failure,
      onError: (error) => reported.resolve(error),
    });
    prepare.startVerification();
    expect(await reported.promise).toBe(failure);
  });
});
