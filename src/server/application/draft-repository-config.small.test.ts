import { describe, expect, test } from "bun:test";

import type { PushTargetOutcome } from "@/server/application/check-push-target";
import { DRAFT_TASK } from "@/server/application/config-draft-prompts";
import { createDraftRepositoryConfig } from "@/server/application/draft-repository-config";
import type { RateLimitInfo } from "@/server/application/ports/agent-runner";
import type { ConfigDraftFormat } from "@/server/application/ports/config-draft-format";
import type { PreparationChange } from "@/server/application/ports/preparation-records";
import {
  createRunControl,
  type RunControl,
} from "@/server/application/run-control";
import type {
  ReadOnlyOutcome,
  ReadOnlyRequest,
} from "@/server/application/run-read-only";
import type { AgentDraft, ConfigDraft } from "@/server/domain/config-draft";
import {
  newAttempt,
  type Preparation,
} from "@/server/domain/repository-preparation";

const NOW = new Date("2026-12-07T09:00:00.000Z");
const BASE_SHA = "a".repeat(40);
const WEB = { githubId: "R_1", fullName: "acme/web" };
const PREPARATION = newAttempt({
  id: "p1",
  repository: WEB,
  trigger: "auto",
  baseSha: BASE_SHA,
  now: NOW,
});
const RATE_LIMIT: RateLimitInfo = {
  status: "allowed",
  resetsAt: null,
  fiveHourUtilization: 0.3,
  fiveHourResetsAt: null,
};
const AGENT_DRAFT: AgentDraft = {
  setup: [],
  checks: [
    {
      name: "test",
      run: "bun test",
      source: { path: "package.json", key: "scripts.test" },
      reason: "tests",
    },
  ],
  prTemplate: null,
  protectedPaths: [],
  excluded: [],
  reviewPoints: [],
  claudeMd: null,
};
const COMPLETED: ReadOnlyOutcome = {
  kind: "completed",
  output: AGENT_DRAFT,
  sessionId: "s1",
  costUsd: 0.4,
  activeMs: 1200,
  rateLimit: RATE_LIMIT,
};
const USED = { sessionId: "s1", costUsd: 0.4, activeMs: 1200 };

// 形の読み方の偽物。`{ bad: <場所> }` だけを、その場所が形に合わないものとする。ほかは、渡した案として読む。
function format(draft: AgentDraft): ConfigDraftFormat {
  return {
    jsonSchema: '{"type":"object"}',
    parse: (value) =>
      typeof value === "object" && value !== null && "bad" in value
        ? {
            ok: false,
            issues: [{ path: String(value.bad), code: "too_small" }],
          }
        : { ok: true, draft },
  };
}

type Options = {
  /** 形の読み方が返す案。省くと `AGENT_DRAFT`。 */
  readonly agentDraft?: AgentDraft;
  readonly outcome?: ReadOnlyOutcome;
  readonly paths?: readonly string[];
  readonly previous?: ConfigDraft | null;
  readonly failure?: { run: string; outputTail: string };
  /** 読むだけの実行が投げる値。省くと投げない。 */
  readonly thrown?: unknown;
  /** ファイルの一覧の読み出しが投げる値。省くと投げない。 */
  readonly listThrown?: unknown;
  /** 読むだけの実行が終わる前(投げる前)に呼ぶ。止める合図を出すのに使う。 */
  readonly duringRun?: (control: RunControl) => void;
  /** ファイルの一覧を返す前に呼ぶ。止める合図を出すのに使う。 */
  readonly duringList?: (control: RunControl) => void;
  /** リポジトリの確かめの答え。省くと、確かめられた。 */
  readonly target?: PushTargetOutcome;
  /** 前に記録した利用の知らせ。省くと、まだ記録していない。 */
  readonly lastRateLimit?: RateLimitInfo;
};

function setUp(options: Options = {}) {
  const requests: ReadOnlyRequest[] = [];
  const updates: [string, string, PreparationChange][] = [];
  const added: Preparation[] = [];
  const recorded: RateLimitInfo[] = [];
  const control = createRunControl();
  const targetChecks: Preparation[] = [];
  const draft = createDraftRepositoryConfig({
    checkPushTarget: async (checked) => {
      targetChecks.push(checked);
      return (
        options.target ?? {
          kind: "confirmed",
          target: { fullName: "acme/web", githubId: "R_1", productIds: [null] },
        }
      );
    },
    runReadOnly: async (request) => {
      requests.push(request);
      options.duringRun?.(control);
      if ("thrown" in options) throw options.thrown;
      return options.outcome ?? COMPLETED;
    },
    format: format(options.agentDraft ?? AGENT_DRAFT),
    preparations: {
      list: () => [PREPARATION, ...added],
      add: (row) => {
        added.push(row);
      },
      update: (id, from, change) => {
        updates.push([id, from, change]);
        return true;
      },
    },
    git: {
      listPaths: async () => {
        options.duringList?.(control);
        if ("listThrown" in options) throw options.listThrown;
        return options.paths ?? ["package.json"];
      },
    },
    gitTurn: (task) => task(),
    status: {
      recordRateLimit: (info) => {
        recorded.push(info);
      },
      lastRateLimit: () =>
        options.lastRateLimit === undefined
          ? null
          : { info: options.lastRateLimit, recordedAt: NOW },
    },
    control,
    clock: { now: () => NOW },
    ids: { generate: () => "next" },
  });
  const run = () =>
    draft({
      preparation: PREPARATION,
      repository: "acme/web",
      baseSha: BASE_SHA,
      previousDraft: options.previous ?? null,
      previousFailure: options.failure ?? null,
    });
  return { run, requests, updates, added, recorded, control, targetChecks };
}

describe("createDraftRepositoryConfig", () => {
  test("checks the repository of the attempt", async () => {
    const { run, targetChecks } = setUp();

    await run();

    expect(targetChecks).toEqual([PREPARATION]);
  });

  describe("when the repository is refused", () => {
    const REFUSED: PushTargetOutcome = {
      kind: "refused",
      reason: "access_renamed",
      detail: null,
    };

    test("starts no read-only run", async () => {
      const { run, requests } = setUp({ target: REFUSED });

      await run();

      expect(requests).toEqual([]);
    });

    test("fails the attempt with the reason", async () => {
      const { run, updates } = setUp({ target: REFUSED });

      await run();

      expect(updates).toEqual([
        [
          "p1",
          "drafting",
          {
            state: "failed",
            failureKind: "access_renamed",
            failureDetail: "access_renamed",
            sessionId: null,
            costUsd: null,
            activeMs: 0,
            finishedAt: NOW,
            updatedAt: NOW,
          },
        ],
      ]);
    });

    test("writes the failure of gh as the detail", async () => {
      const { run, updates } = setUp({
        target: {
          kind: "refused",
          reason: "access_unchecked",
          detail: "gh_network",
        },
      });

      await run();

      expect(updates[0]?.[2]).toMatchObject({
        failureKind: "access_unchecked",
        failureDetail: "gh_network",
      });
    });
  });

  test("reads the base commit of the repository", async () => {
    const { run, requests } = setUp();

    await run();

    expect([requests[0]?.repository, requests[0]?.baseSha]).toEqual([
      "acme/web",
      BASE_SHA,
    ]);
  });

  test("asks with the plain task when nothing failed before", async () => {
    const { run, requests } = setUp();

    await run();

    expect(requests[0]?.task).toBe(DRAFT_TASK);
  });

  test("adds the failed command of the previous attempt to the task", async () => {
    const { run, requests } = setUp({
      failure: { run: "bun test", outputTail: "1 fail" },
    });

    await run();

    expect(requests[0]?.task).toContain("bun test\n</failed-command-next>");
  });

  test("asks for the draft shape", async () => {
    const { run, requests } = setUp();

    await run();

    expect(requests[0]?.jsonSchema).toBe('{"type":"object"}');
  });

  test("asks for a fix of an output out of the shape", async () => {
    const { run, requests } = setUp();

    await run();

    expect(requests[0]?.review?.({ bad: "checks" })).toContain(
      "checks: too_small",
    );
  });

  test("does not ask for a fix of an output in the shape", async () => {
    const { run, requests } = setUp();

    await run();

    expect(requests[0]?.review?.(AGENT_DRAFT)).toBeNull();
  });

  test("puts the finished draft up for approval", async () => {
    const { run, updates } = setUp();

    await run();

    expect(updates).toEqual([
      [
        "p1",
        "drafting",
        {
          state: "awaiting_approval",
          version: 1,
          draft: {
            ...AGENT_DRAFT,
            excluded: [],
            removedChecks: [],
            claudeMd: null,
          },
          ...USED,
          updatedAt: NOW,
        },
      ],
    ]);
  });

  test("lists the checks that the previous draft had and this one lacks", async () => {
    const previous: ConfigDraft = {
      setup: [],
      checks: [{ name: "lint", run: "bun lint", source: null, reason: "lint" }],
      prTemplate: null,
      protectedPaths: [],
      excluded: [],
      removedChecks: [],
      reviewPoints: [],
      claudeMd: null,
    };
    const { run, updates } = setUp({ previous });

    await run();

    expect(updates[0]?.[2].draft?.removedChecks).toEqual(["lint"]);
  });

  test("renders the CLAUDE.md parts under the repository name", async () => {
    const { run, updates } = setUp({
      agentDraft: {
        ...AGENT_DRAFT,
        claudeMd: {
          language: "ja",
          overview: "ウェブの画面です。",
          commands: [{ purpose: "テストを流す", run: "bun test" }],
          conventions: [],
          pointers: [],
        },
      },
    });

    await run();

    expect(updates[0]?.[2].draft?.claudeMd?.startsWith("# web\n")).toBe(true);
  });

  test("hides a source that the base commit does not have", async () => {
    const { run, updates } = setUp({ paths: ["README.md"] });

    await run();

    expect(updates[0]?.[2].draft?.checks[0]?.source).toBeNull();
  });

  test("marks the preparation done when the base commit already has the config", async () => {
    const { run, updates } = setUp({
      paths: ["package.json", ".afk-factory/config.json"],
    });

    await run();

    expect(updates).toEqual([
      [
        "p1",
        "drafting",
        { state: "done", ...USED, finishedAt: NOW, updatedAt: NOW },
      ],
    ]);
  });

  test("fails a draft without checks", async () => {
    const { run, updates } = setUp({
      agentDraft: { ...AGENT_DRAFT, checks: [] },
    });

    await run();

    expect(updates[0]?.[2]).toEqual({
      state: "failed",
      failureKind: "no_checks",
      failureDetail: "no checks were left in the draft",
      draft: {
        ...AGENT_DRAFT,
        checks: [],
        excluded: [],
        removedChecks: [],
        claudeMd: null,
      },
      ...USED,
      finishedAt: NOW,
      updatedAt: NOW,
    });
  });

  test("keeps the commands the factory left out of a draft without checks", async () => {
    const { run, updates } = setUp({
      agentDraft: {
        ...AGENT_DRAFT,
        checks: [
          {
            name: "whitespace",
            run: "git diff --check HEAD",
            source: null,
            reason: "whitespace",
          },
        ],
      },
    });

    await run();

    expect(updates[0]?.[2].draft?.excluded).toEqual([
      {
        by: "factory",
        rule: "no_op",
        run: "git diff --check HEAD",
        reason: "whitespace",
      },
    ]);
  });

  test("puts a draft without checks up for approval when the factory left out a command with shell symbols", async () => {
    const { run, updates } = setUp({
      agentDraft: {
        ...AGENT_DRAFT,
        checks: [
          {
            name: "test",
            run: "bun test && bun lint",
            source: null,
            reason: "tests",
          },
        ],
      },
    });

    await run();

    expect(updates[0]?.[2].state).toBe("awaiting_approval");
  });

  test("marks the preparation done without checks when the base commit already has the config", async () => {
    const { run, updates } = setUp({
      agentDraft: { ...AGENT_DRAFT, checks: [] },
      paths: [".afk-factory/config.json"],
    });

    await run();

    expect(updates[0]?.[2].state).toBe("done");
  });

  test("records the usage report", async () => {
    const { run, recorded } = setUp();

    await run();

    expect(recorded).toEqual([RATE_LIMIT]);
  });

  test("records no usage report when the run had none", async () => {
    const { run, recorded } = setUp({
      outcome: { ...COMPLETED, rateLimit: null },
    });

    await run();

    expect(recorded).toEqual([]);
  });

  test("records a usage limit of unknown end when the limit came without a report", async () => {
    const { run, recorded } = setUp({
      outcome: {
        kind: "usage_limited",
        resetsAt: null,
        ...USED,
        rateLimit: null,
      },
    });

    await run();

    expect(recorded).toEqual([
      {
        status: "rejected",
        resetsAt: null,
        fiveHourUtilization: null,
        fiveHourResetsAt: null,
      },
    ]);
  });

  test("keeps the last seen five-hour window when recording a limit of unknown end", async () => {
    const lastRateLimit: RateLimitInfo = {
      status: "allowed_warning",
      resetsAt: new Date("2026-12-07T08:00:00.000Z"),
      fiveHourUtilization: 0.9,
      fiveHourResetsAt: new Date("2026-12-07T11:00:00.000Z"),
    };
    const { run, recorded } = setUp({
      outcome: {
        kind: "usage_limited",
        resetsAt: null,
        ...USED,
        rateLimit: null,
      },
      lastRateLimit,
    });

    await run();

    expect(recorded).toEqual([
      {
        status: "rejected",
        resetsAt: null,
        fiveHourUtilization: 0.9,
        fiveHourResetsAt: lastRateLimit.fiveHourResetsAt,
      },
    ]);
  });

  test("fails a draft that is still out of the shape", async () => {
    const { run, updates } = setUp({
      outcome: { ...COMPLETED, output: { bad: "checks" } },
    });

    await run();

    expect(updates[0]?.[2]).toEqual({
      state: "failed",
      failureKind: "invalid_draft",
      failureDetail: "checks: too_small",
      ...USED,
      finishedAt: NOW,
      updatedAt: NOW,
    });
  });

  test.each([
    "timed_out",
    "budget_exceeded",
    "agent_error",
    "extension_mismatch",
    "worktree_changed",
    "worktree_unavailable",
  ] as const)(
    "fails with the reason of the read-only run (%s)",
    async (reason) => {
      const { run, updates } = setUp({
        outcome: {
          kind: "failed",
          reason,
          detail: "d",
          ...USED,
          rateLimit: null,
        },
      });

      await run();

      expect(updates[0]?.[2].failureKind).toBe(reason);
    },
  );

  test("keeps the detail and the usage of a failed read-only run", async () => {
    const { run, updates } = setUp({
      outcome: {
        kind: "failed",
        reason: "timed_out",
        detail: "used up the time limit of 10 minutes",
        ...USED,
        rateLimit: null,
      },
    });

    await run();

    expect(updates[0]?.[2]).toEqual({
      state: "failed",
      failureKind: "timed_out",
      failureDetail: "used up the time limit of 10 minutes",
      ...USED,
      finishedAt: NOW,
      updatedAt: NOW,
    });
  });

  test("discards the attempt when the usage limit is reached", async () => {
    const { run, updates } = setUp({
      outcome: {
        kind: "usage_limited",
        resetsAt: null,
        ...USED,
        rateLimit: RATE_LIMIT,
      },
    });

    await run();

    expect(updates[0]?.[2]).toEqual({
      state: "discarded",
      failureDetail: "the usage limit was reached",
      ...USED,
      finishedAt: NOW,
      updatedAt: NOW,
    });
  });

  test("queues a new attempt when the usage limit is reached", async () => {
    const { run, added } = setUp({
      outcome: {
        kind: "usage_limited",
        resetsAt: null,
        ...USED,
        rateLimit: RATE_LIMIT,
      },
    });

    await run();

    expect(added.map((row) => [row.id, row.baseSha])).toEqual([["next", null]]);
  });

  test("writes nothing when stopped", async () => {
    const { run, updates } = setUp({
      outcome: { kind: "aborted", ...USED, rateLimit: null },
    });

    await run();

    expect(updates).toEqual([]);
  });

  test("holds the slot while it runs", async () => {
    const { run, control } = setUp();

    const running = run();
    const active = control.hasActive();
    await running;

    expect(active).toBe(true);
  });

  test("frees the slot when it ends", async () => {
    const { run, control } = setUp();

    await run();

    expect(control.hasActive()).toBe(false);
  });

  test("frees the slot when it throws", async () => {
    const { run, control } = setUp({ thrown: new Error("git failed") });

    await run().catch(() => undefined);

    expect(control.hasActive()).toBe(false);
  });

  test("passes the stop signal to the read-only run", async () => {
    const { run, requests, control } = setUp();

    const running = run();
    control.stopAll();
    await running;

    expect(requests[0]?.signal.aborted).toBe(true);
  });

  test("fails the attempt on an unexpected error", async () => {
    const { run, updates } = setUp({ thrown: new Error("git failed") });

    await run().catch(() => undefined);

    expect(updates[0]?.[2]).toEqual({
      state: "failed",
      failureKind: "unexpected_error",
      failureDetail: "git failed",
      sessionId: null,
      costUsd: null,
      activeMs: 0,
      finishedAt: NOW,
      updatedAt: NOW,
    });
  });

  test("writes the text of a thrown value that is not an Error", async () => {
    const { run, updates } = setUp({ thrown: "lost the clone" });

    await run().catch(() => undefined);

    expect(updates[0]?.[2].failureDetail).toBe("lost the clone");
  });

  test("throws the unexpected error again for the log", async () => {
    const thrown = new Error("git failed");
    const { run } = setUp({ thrown });

    const caught = await run().then(
      () => undefined,
      (error: unknown) => error,
    );

    expect(caught).toBe(thrown);
  });
  test("names the root in the failure detail of a draft out of the shape", async () => {
    const { run, updates } = setUp({
      outcome: { ...COMPLETED, output: { bad: "" } },
    });

    await run();

    expect(updates[0]?.[2].failureDetail).toBe("(root): too_small");
  });

  test("writes nothing when stopped after the read-only run returns", async () => {
    const { run, updates } = setUp({
      duringRun: (control) => control.stopAll(),
    });

    await run();

    expect(updates).toEqual([]);
  });

  test("writes nothing when stopped while listing the files", async () => {
    const { run, updates } = setUp({
      duringList: (control) => control.stopAll(),
    });

    await run();

    expect(updates).toEqual([]);
  });

  test("writes nothing when a stop is followed by a throw", async () => {
    const { run, updates } = setUp({
      duringRun: (control) => control.stopAll(),
      thrown: new Error("database closed"),
    });

    await run().catch(() => undefined);

    expect(updates).toEqual([]);
  });

  test("keeps the usage of a completed run on an unexpected error", async () => {
    const { run, updates } = setUp({ listThrown: new Error("git failed") });

    await run().catch(() => undefined);

    expect(updates[0]?.[2]).toEqual({
      state: "failed",
      failureKind: "unexpected_error",
      failureDetail: "git failed",
      ...USED,
      finishedAt: NOW,
      updatedAt: NOW,
    });
  });
});
