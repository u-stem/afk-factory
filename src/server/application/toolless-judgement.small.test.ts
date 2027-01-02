import { describe, expect, test } from "bun:test";

import {
  createInFlightWork,
  type InFlightWork,
} from "@/server/application/in-flight-work";
import {
  type PausedRunFixture,
  toPausedRuns,
} from "@/server/application/paused-run.test-support";
import type {
  AgentOutcome,
  AgentRequest,
  RateLimitInfo,
} from "@/server/application/ports/agent-runner";
import type { WrittenExtensions } from "@/server/application/ports/extension-store";
import type { LoginStatus } from "@/server/application/ports/factory-status";
import type { Run } from "@/server/application/ports/run-repository";
import {
  diagnosis,
  type JudgementFailure,
  judgeWithoutTools,
  type ToollessJudgementSpec,
  untracedOutcome,
} from "@/server/application/toolless-judgement";
import { createToollessDepsForTest } from "@/server/application/toolless-judgement.test-support";
import type { CodexLoginState } from "@/server/domain/codex-login-state";
import type { StageExtensions } from "@/server/domain/extension";
import {
  DEFAULT_FACTORY_SETTINGS,
  type FactorySettings,
} from "@/server/domain/factory-settings";
import type { WorkItem } from "@/server/domain/work-item";

const NOW = new Date("2026-12-11T09:00:00.000Z");
const LATER = new Date("2026-12-11T12:00:00.000Z");

const FACTORY_STAGE: StageExtensions = {
  stage: "factory",
  sha: null,
  instructions: [{ name: "instructions.md", content: "factory rules" }],
  skills: [],
  agents: [],
  mcpServers: {},
  allow: [],
  deny: [],
  reserved: [],
  skipped: [],
};

const UNMERGEABLE_STAGE: StageExtensions = {
  ...FACTORY_STAGE,
  skills: [
    { name: "Deploy", source: "/a" },
    { name: "deploy", source: "/b" },
  ],
};

const RATE_LIMIT: RateLimitInfo = {
  status: "allowed",
  resetsAt: null,
  limitType: "five_hour",
  observedAt: new Date("2026-12-03T09:00:00.000Z"),
  windows: [],
};

const REJECTED: RateLimitInfo = {
  status: "rejected",
  resetsAt: LATER,
  limitType: "five_hour",
  observedAt: new Date("2026-12-03T09:00:00.000Z"),
  windows: [],
};

const PAUSED_FOR_LIMIT: Run = {
  extensionRepository: null,
  extensionSha: null,
  id: "run-0",
  workItemId: "item-0",
  attempt: 1,
  repository: "acme/store-web",
  branch: "feature/afk-1",
  startedAt: NOW,
  startSha: null,
  phase: "implementing",
  fixCount: 0,
  result: "paused",
  failureKind: null,
  failureDetail: null,
  failedCheck: null,
  finishedAt: null,
  activeMs: 0,
  costUsd: 0,
  sessionId: null,
  prNumber: null,
  prUrl: null,
  extensions: null,
  pauseReason: "usage_limit",
  pausedAt: NOW,
  resumeAt: LATER,
  resumeRequestedAt: null,
  pausedMs: 0,
  defaultBranch: null,
  heldSha: null,
  heldAt: null,
  pushAllowedSha: null,
  pushAllowedAt: null,
  pushAllowedEntry: null,
  closeReason: null,
  closeEntry: null,
  humanCommitCount: null,
  originRunId: null,
  continuesRunId: null,
  baseSha: null,
  pushedSha: null,
  report: null,
  reportUnreadable: false,
  targetSha: null,
  conflictHeadSha: null,
  placeKind: null,
  reviewReport: null,
  reviewReportUnreadable: false,
  changeSummary: null,
  autoReviewReasons: null,
};

const PAUSED_ITEM: WorkItem = {
  id: "item-0",
  number: 1,
  title: "止まったタスク",
  kind: "feature",
  description: "",
  productId: null,
  effectiveProductId: null,
  repository: null,
  source: "ui",
  status: "paused",
  position: 1,
  createdAt: NOW,
  updatedAt: NOW,
};

const COMPLETED = (
  structuredOutput: unknown,
  rateLimit: RateLimitInfo | null = null,
): AgentOutcome => ({
  kind: "completed",
  sessionId: "s1",
  totalCostUsd: 0.05,
  resultText: "Done.",
  structuredOutput,
  durationMs: 10,
  rateLimit,
});

const FAILED = (
  kind: "budget_exceeded" | "timed_out" | "error" | "usage_limited",
  rateLimit: RateLimitInfo | null = null,
): AgentOutcome => ({
  kind,
  sessionId: null,
  totalCostUsd: null,
  detail: "detail",
  durationMs: 10,
  rateLimit,
});

const MISMATCH = (mismatches: readonly string[]): AgentOutcome => ({
  kind: "extension_mismatch",
  sessionId: null,
  mismatches,
  durationMs: 1,
});

type Setup = {
  readonly login?: LoginStatus | undefined;
  /** codex のログイン。省くと、済んでいる。 */
  readonly codexLogin?: CodexLoginState;
  readonly lastRateLimit?: RateLimitInfo | null;
  readonly paused?: readonly PausedRunFixture[];
  readonly outcome?: AgentOutcome | Promise<AgentOutcome>;
  readonly stage?: StageExtensions;
  readonly changed?: string | undefined;
  /** 起こすときの設定。省くと既定の設定。 */
  readonly settings?: Partial<FactorySettings>;
  /** 起こすと投げる。 */
  readonly throws?: true;
  /** 場所を消すと投げる。 */
  readonly removeThrows?: true;
  /** ログインを読んだときに呼ぶ。読む間に、止める合図を出すために使う。 */
  readonly onLogin?: () => void;
  /** 新しい作業の開始を止めているか。テストが `active` を書き換えると、判断の途中で止める頼みが来たことになる。 */
  readonly hold?: { active: boolean };
  /** エージェントが動き始めたときに呼ぶ。動いている間に、止める頼みが来るなどを起こす。 */
  readonly onRun?: () => void;
  /** 拡張のファイルを確かめたときに呼ぶ。用意の間に、止める頼みが来るなどを起こす。 */
  readonly onExtensionCheck?: () => void;
  /** 使い捨ての場所を作ったときに呼ぶ。 */
  readonly onScratchOpen?: () => void;
  /** 動いている判断を数える。省くと、数えない偽物。 */
  readonly inFlight?: Pick<InFlightWork, "begin">;
};

// 答えは、`{ answer: string }` の形だけを受ける。
const SPEC: ToollessJudgementSpec<string> = {
  label: "sample check",
  purpose: "readiness",
  prompt: () => "judge this",
  format: {
    jsonSchema: '{"type":"object"}',
    parse: (value) => {
      if (typeof value !== "object" || value === null) return undefined;
      const answer: unknown = Reflect.get(value, "answer");
      return typeof answer === "string" ? answer : undefined;
    },
  },
  limits: { budgetUsd: 0.25, timeoutMs: 45_000 },
};

// 偽のポートを組み、使われ方を記録する。
function setup(options: Setup = {}) {
  const calls: {
    requests: AgentRequest[];
    removed: number;
    opened: number;
    recorded: RateLimitInfo[];
    written: string[];
    logins: number;
    errors: { message: string; error: unknown }[];
  } = {
    requests: [],
    removed: 0,
    opened: 0,
    recorded: [],
    written: [],
    logins: 0,
    errors: [],
  };
  const deps = createToollessDepsForTest({
    status: {
      login: async () => {
        calls.logins += 1;
        options.onLogin?.();
        return "login" in options
          ? options.login
          : { loggedIn: true, expiresAt: LATER };
      },
      lastRateLimit: () =>
        options.lastRateLimit === undefined || options.lastRateLimit === null
          ? null
          : { info: options.lastRateLimit, recordedAt: NOW },
      recordRateLimit: (info) => {
        calls.recorded.push(info);
      },
    },
    runs: { listPaused: () => toPausedRuns(options.paused ?? []) },
    workItems: { findById: () => PAUSED_ITEM },
    codexLogin: { check: async () => options.codexLogin ?? "logged_in" },
    settings: {
      get: () => ({ ...DEFAULT_FACTORY_SETTINGS, ...options.settings }),
    },
    clock: { now: () => NOW },
    hold: { active: () => options.hold?.active === true },
    ...(options.inFlight === undefined ? {} : { inFlight: options.inFlight }),
    agent: {
      run: async (request) => {
        calls.requests.push(request);
        options.onRun?.();
        if (options.throws === true) throw new Error("the runner broke");
        return options.outcome ?? COMPLETED({ answer: "ok" });
      },
    },
    extensions: {
      writeBundled: async (dir) => {
        calls.written.push(dir);
        const written: WrittenExtensions = {
          dir: `${dir}/ext`,
          expected: {
            tools: ["Bash", "Read"],
            disallowedTools: ["Bash(git push:*)"],
            mcpServers: ["afk-github"],
            pluginName: "afk",
            skills: [],
            agents: [],
            permissionMode: "bypassPermissions",
          },
          record: [],
          findChange: async () => {
            options.onExtensionCheck?.();
            return options.changed;
          },
        };
        return written;
      },
    },
    scratch: {
      open: async () => {
        calls.opened += 1;
        options.onScratchOpen?.();
        const dir = `/scratch/${calls.opened}`;
        return {
          dir,
          logFile: `${dir}/agent.jsonl`,
          remove: async () => {
            calls.removed += 1;
            if (options.removeThrows === true) throw new Error("rm failed");
          },
        };
      },
    },
    factoryStage: options.stage ?? FACTORY_STAGE,
    logError: (message, error) => {
      calls.errors.push({ message, error });
    },
  });
  const judge = (spec = SPEC, signal = new AbortController().signal) =>
    judgeWithoutTools(deps, spec, signal);
  return { judge, calls };
}

const aborted = () => {
  const controller = new AbortController();
  controller.abort();
  return controller.signal;
};

describe("judgeWithoutTools", () => {
  describe("when the agent judges", () => {
    test("returns the answer that the format reads", async () => {
      const { judge } = setup({ outcome: COMPLETED({ answer: "fine" }) });

      expect((await judge()).result).toEqual({
        kind: "judged",
        answer: "fine",
      });
    });

    test("traces the cost of a finished agent", async () => {
      const { judge } = setup();

      expect((await judge()).trace).toEqual({
        outcome: "completed",
        costUsd: 0.05,
        detail: undefined,
      });
    });
  });

  describe("the launch of the agent", () => {
    test("passes the prompt that the spec builds", async () => {
      const { judge, calls } = setup();

      await judge();

      expect(calls.requests[0]?.prompt).toBe("judge this");
    });

    test("builds the prompt once", async () => {
      let built = 0;
      const { judge } = setup();

      await judge({
        ...SPEC,
        prompt: () => {
          built += 1;
          return "judge this";
        },
      });

      expect(built).toBe(1);
    });

    test("builds no prompt when the agent is not launched", async () => {
      let built = 0;
      const { judge } = setup({ login: undefined });

      await judge({
        ...SPEC,
        prompt: () => {
          built += 1;
          return "judge this";
        },
      });

      expect(built).toBe(0);
    });

    test("asks for the format of the spec", async () => {
      const { judge, calls } = setup();

      await judge();

      expect(calls.requests[0]?.jsonSchema).toBe('{"type":"object"}');
    });

    test("limits the cost and the time as the spec says", async () => {
      const { judge, calls } = setup();

      await judge();

      expect([
        calls.requests[0]?.budgetUsd,
        calls.requests[0]?.timeoutMs,
      ]).toEqual([0.25, 45_000]);
    });

    test("passes no model and no effort when none is chosen", async () => {
      const { judge, calls } = setup();

      await judge();

      expect([calls.requests[0]?.model, calls.requests[0]?.effort]).toEqual([
        null,
        null,
      ]);
    });

    test("chooses the model of the purpose of the spec and the one effort", async () => {
      const { judge, calls } = setup({
        settings: {
          agentModel: "opus",
          agentEffort: "high",
          readinessModel: "haiku",
          planModel: "sonnet",
        },
      });

      await judge({ ...SPEC, purpose: "plan" });

      expect([calls.requests[0]?.model, calls.requests[0]?.effort]).toEqual([
        "sonnet",
        "high",
      ]);
    });

    test("passes no tool and no MCP server to the session", async () => {
      const { judge, calls } = setup();

      await judge();

      expect([
        calls.requests[0]?.expected.tools,
        calls.requests[0]?.expected.mcpServers,
      ]).toEqual([[], []]);
    });

    test("passes only the instructions that every session gets", async () => {
      const { judge, calls } = setup();

      await judge();

      expect(calls.requests[0]?.audience).toBe("read");
    });

    test("keeps the other expectations of the written extensions", async () => {
      const { judge, calls } = setup();

      await judge();

      expect(calls.requests[0]?.expected).toMatchObject({
        pluginName: "afk",
        permissionMode: "bypassPermissions",
        disallowedTools: ["Bash(git push:*)"],
      });
    });

    test("passes no launch phase, so that no marker is written to a work log", async () => {
      const { judge, calls } = setup();

      await judge();

      expect(calls.requests[0]?.launchLabel).toBeNull();
    });

    test("passes no target for the logs of the model calls", async () => {
      const { judge, calls } = setup();

      await judge();

      expect(calls.requests[0]?.telemetry).toBeNull();
    });

    test("does not keep the session that the agent reports at the start", async () => {
      const { judge, calls } = setup();
      await judge();

      expect(() =>
        calls.requests[0]?.onInit({
          sessionId: "s1",
          claudeCodeVersion: "2.1.348",
          model: null,
        }),
      ).not.toThrow();
    });

    test("does not keep the session on disk", async () => {
      const { judge, calls } = setup();

      await judge();

      expect(calls.requests[0]?.persistSession).toBe(false);
    });

    test("starts a new session", async () => {
      const { judge, calls } = setup();

      await judge();

      expect(calls.requests[0]?.resumeSessionId).toBeNull();
    });

    test("works inside the scratch folder", async () => {
      const { judge, calls } = setup();

      await judge();

      expect([
        calls.requests[0]?.cwd,
        calls.requests[0]?.logFile,
        calls.requests[0]?.extensionDir,
        calls.written,
      ]).toEqual([
        "/scratch/1",
        "/scratch/1/agent.jsonl",
        "/scratch/1/ext",
        ["/scratch/1"],
      ]);
    });

    test("passes the stop signal of the caller to the agent", async () => {
      const { judge, calls } = setup();
      const controller = new AbortController();

      await judge(SPEC, controller.signal);

      expect(calls.requests[0]?.signal).toBe(controller.signal);
    });

    test("opens a scratch folder for each launch, so that two judgements can run together", async () => {
      const gate = Promise.withResolvers<AgentOutcome>();
      const { judge, calls } = setup({ outcome: gate.promise });

      const both = Promise.all([judge(), judge()]);
      while (calls.requests.length < 2) await Promise.resolve();
      gate.resolve(COMPLETED({ answer: "ok" }));
      await both;

      expect(calls.requests.map((request) => request.cwd)).toEqual([
        "/scratch/1",
        "/scratch/2",
      ]);
    });

    test("does not launch when the extension files changed after they were written", async () => {
      const { judge, calls } = setup({ changed: "settings.json" });

      expect([(await judge()).result, calls.requests.length]).toEqual([
        { kind: "failed" },
        0,
      ]);
    });

    test("traces a changed extension", async () => {
      const { judge } = setup({ changed: "settings.json" });

      expect((await judge()).trace).toEqual(
        untracedOutcome("extension_changed"),
      );
    });

    test("does not launch when the factory stage cannot be merged", async () => {
      const { judge, calls } = setup({ stage: UNMERGEABLE_STAGE });

      expect([(await judge()).result, calls.requests.length]).toEqual([
        { kind: "failed" },
        0,
      ]);
    });

    test("traces a stage that cannot be merged", async () => {
      const { judge } = setup({ stage: UNMERGEABLE_STAGE });

      expect((await judge()).trace).toEqual(
        untracedOutcome("extension_merge_failed"),
      );
    });
  });

  describe("when the agent cannot be launched", () => {
    test.each([
      ["login cannot be read", { login: undefined }],
      ["not logged in", { login: { loggedIn: false, expiresAt: null } }],
      ["the login has expired", { login: { loggedIn: true, expiresAt: NOW } }],
    ] satisfies [string, Setup][])(
      "answers not_logged_in (%s)",
      async (_case, options) => {
        const { judge, calls } = setup(options);

        expect([await judge(), calls.requests.length]).toEqual([
          {
            result: { kind: "not_logged_in" },
            trace: untracedOutcome("not_logged_in"),
          },
          0,
        ]);
      },
    );

    // モデルは、`SPEC` の目的(進め方の判断)のものを見る。
    test.each([
      ["codex is chosen", "gpt-6-luna", "logged_out", "not_logged_in"],
      ["its login cannot be read", "gpt-6-luna", "unread", "not_logged_in"],
      ["codex is logged in", "gpt-6-luna", "logged_in", "judged"],
      ["claude is chosen", "opus", "logged_out", "judged"],
    ] as const)(
      "looks at the login of codex when it is needed (%s)",
      async (_case, readinessModel, codexLogin, kind) => {
        const { judge } = setup({
          settings: { agentModel: "opus", readinessModel },
          codexLogin,
        });

        expect((await judge()).result.kind).toBe(kind);
      },
    );

    // 材料を読むのに手間がかかる判断が、断られると分かっている回に読まないため。
    test.each([
      ["codex is chosen", "gpt-6-luna", "usage_limited"],
      ["claude is chosen", "opus", "judged"],
    ] as const)(
      "waits for the limit that stopped a run of codex only when it uses codex (%s)",
      async (_case, readinessModel, kind) => {
        const { judge } = setup({
          settings: { agentModel: "opus", readinessModel },
          paused: [{ ...PAUSED_FOR_LIMIT, lastRequestedModel: "gpt-6.2-sol" }],
        });

        expect((await judge()).result.kind).toBe(kind);
      },
    );

    test("accepts a login without an expiry", async () => {
      const { judge } = setup({ login: { loggedIn: true, expiresAt: null } });

      expect((await judge()).result.kind).toBe("judged");
    });

    test("answers usage_limited when the last notice says the limit is reached", async () => {
      const { judge, calls } = setup({ lastRateLimit: REJECTED });

      expect([await judge(), calls.requests.length]).toEqual([
        {
          result: { kind: "usage_limited" },
          trace: untracedOutcome("usage_limited"),
        },
        0,
      ]);
    });

    test("answers usage_limited when a run is paused for the limit", async () => {
      const { judge } = setup({ paused: [PAUSED_FOR_LIMIT] });

      expect((await judge()).result.kind).toBe("usage_limited");
    });

    test("launches again after the limit is lifted", async () => {
      const { judge } = setup({
        lastRateLimit: { ...REJECTED, resetsAt: NOW },
      });

      expect((await judge()).result.kind).toBe("judged");
    });

    test("does not stop for a warning that the limit is near", async () => {
      const { judge } = setup({
        lastRateLimit: { ...RATE_LIMIT, status: "allowed_warning" },
      });

      expect((await judge()).result.kind).toBe("judged");
    });

    test("does not open a scratch folder", async () => {
      const { judge, calls } = setup({ login: undefined });

      await judge();

      expect(calls.opened).toBe(0);
    });
  });

  describe("the hook before the launch", () => {
    test("is called once when the agent can be launched", async () => {
      let called = 0;
      const { judge } = setup();

      await judge({
        ...SPEC,
        beforeLaunch: () => {
          called += 1;
          return true;
        },
      });

      expect(called).toBe(1);
    });

    test("is called before the scratch folder is opened", async () => {
      let openedAtCall = -1;
      const { judge, calls } = setup();

      await judge({
        ...SPEC,
        beforeLaunch: () => {
          openedAtCall = calls.opened;
          return true;
        },
      });

      expect(openedAtCall).toBe(0);
    });

    test("lets the agent judge when it returns true", async () => {
      const { judge } = setup();

      expect(
        (await judge({ ...SPEC, beforeLaunch: () => true })).result.kind,
      ).toBe("judged");
    });

    test("does not launch the agent when it returns false", async () => {
      const { judge, calls } = setup();

      await judge({ ...SPEC, beforeLaunch: () => false });

      expect([calls.opened, calls.requests.length]).toEqual([0, 0]);
    });

    test("answers failed and traces not_started when it returns false", async () => {
      const { judge } = setup();

      expect(await judge({ ...SPEC, beforeLaunch: () => false })).toEqual({
        result: { kind: "failed" },
        trace: untracedOutcome("not_started"),
      });
    });

    test.each([
      ["not logged in", { login: { loggedIn: false, expiresAt: null } }],
      ["usage limited", { lastRateLimit: REJECTED }],
    ] satisfies [string, Setup][])(
      "is not called when the agent cannot be launched (%s)",
      async (_case, options) => {
        let called = 0;
        const { judge } = setup(options);

        await judge({
          ...SPEC,
          beforeLaunch: () => {
            called += 1;
            return true;
          },
        });

        expect(called).toBe(0);
      },
    );

    test("is not called when the signal came out while the login was read", async () => {
      let called = 0;
      const controller = new AbortController();
      const { judge } = setup({ onLogin: () => controller.abort() });

      await judge(
        {
          ...SPEC,
          beforeLaunch: () => {
            called += 1;
            return true;
          },
        },
        controller.signal,
      );

      expect(called).toBe(0);
    });
  });

  describe("a signal that is already out", () => {
    test("does not read the login when the signal is out before the call", async () => {
      const { judge, calls } = setup();

      await judge(SPEC, aborted());

      expect(calls.logins).toBe(0);
    });

    test("does not launch the agent when the signal is out before the call", async () => {
      const { judge, calls } = setup();

      await judge(SPEC, aborted());

      expect([calls.opened, calls.requests.length]).toEqual([0, 0]);
    });

    test("answers failed and traces aborted when the signal is out before the call", async () => {
      const { judge } = setup();

      expect(await judge(SPEC, aborted())).toEqual({
        result: { kind: "failed" },
        trace: untracedOutcome("aborted"),
      });
    });

    test("does not open the scratch folder when the signal came out while the login was read", async () => {
      const controller = new AbortController();
      const { judge, calls } = setup({ onLogin: () => controller.abort() });

      await judge(SPEC, controller.signal);

      expect([calls.opened, calls.requests.length]).toEqual([0, 0]);
    });

    test("traces aborted when the signal came out while the login was read", async () => {
      const controller = new AbortController();
      const { judge } = setup({ onLogin: () => controller.abort() });

      expect((await judge(SPEC, controller.signal)).trace).toEqual(
        untracedOutcome("aborted"),
      );
    });
  });

  describe("the outcome of the agent", () => {
    test.each([
      ["usage_limited", FAILED("usage_limited", REJECTED), "usage_limited"],
      ["timed_out", FAILED("timed_out"), "timed_out"],
      ["budget_exceeded", FAILED("budget_exceeded"), "failed"],
      ["error", FAILED("error"), "failed"],
      ["extension_mismatch", MISMATCH(["unexpected tool: Bash"]), "failed"],
      ["an answer of a wrong shape", COMPLETED("not an object"), "failed"],
    ] satisfies [string, AgentOutcome, JudgementFailure][])(
      "maps %s to the reason",
      async (_case, outcome, kind) => {
        const { judge } = setup({ outcome });

        expect((await judge()).result).toEqual({ kind });
      },
    );

    test.each([
      ["usage_limited", FAILED("usage_limited", REJECTED)],
      ["timed_out", FAILED("timed_out")],
    ] satisfies [string, AgentOutcome][])(
      "traces the kind and the detail of %s",
      async (kind, outcome) => {
        const { judge } = setup({ outcome });

        expect((await judge()).trace).toEqual({
          outcome: kind,
          costUsd: null,
          detail: "detail",
        });
      },
    );

    // 失敗の説明は、エージェントの最後の文を含むことがある。道具を渡さない判断のログには、その文を出さない。
    test.each([
      ["budget_exceeded", FAILED("budget_exceeded")],
      ["error", FAILED("error")],
    ] satisfies [string, AgentOutcome][])(
      "traces the kind of %s and leaves the text of the agent out",
      async (kind, outcome) => {
        const { judge } = setup({ outcome });

        expect((await judge()).trace).toEqual({
          outcome: kind,
          costUsd: null,
          detail: undefined,
        });
      },
    );

    test("traces the mismatches of an extension as the detail", async () => {
      const { judge } = setup({ outcome: MISMATCH(["a", "b"]) });

      expect((await judge()).trace).toEqual({
        outcome: "extension_mismatch",
        costUsd: null,
        detail: "a; b",
      });
    });

    test("traces an answer of a wrong shape with the cost", async () => {
      const { judge } = setup({ outcome: COMPLETED(null) });

      expect((await judge()).trace).toEqual({
        outcome: "unreadable_answer",
        costUsd: 0.05,
        detail: undefined,
      });
    });

    test("does not retry an answer of a wrong shape", async () => {
      const { judge, calls } = setup({ outcome: COMPLETED(null) });

      await judge();

      expect(calls.requests.length).toBe(1);
    });

    test("records the rate limit that a finished agent reported", async () => {
      const { judge, calls } = setup({
        outcome: COMPLETED({ answer: "ok" }, RATE_LIMIT),
      });

      await judge();

      expect(calls.recorded).toEqual([RATE_LIMIT]);
    });

    test("records the rate limit when the agent hit the limit", async () => {
      const { judge, calls } = setup({
        outcome: FAILED("usage_limited", REJECTED),
      });

      await judge();

      expect(calls.recorded).toEqual([REJECTED]);
    });

    test("records nothing when the agent reported no rate limit", async () => {
      const { judge, calls } = setup();

      await judge();

      expect(calls.recorded).toEqual([]);
    });

    test("records nothing for an extension mismatch", async () => {
      const { judge, calls } = setup({ outcome: MISMATCH([]) });

      await judge();

      expect(calls.recorded).toEqual([]);
    });
  });

  describe("the scratch folder", () => {
    test.each([
      ["a judgement", {}],
      ["a timeout", { outcome: FAILED("timed_out") }],
      ["an error", { outcome: FAILED("error") }],
      ["a wrong shape", { outcome: COMPLETED(1) }],
      ["a changed extension", { changed: "settings.json" }],
      ["a stage that cannot be merged", { stage: UNMERGEABLE_STAGE }],
    ] satisfies [string, Setup][])(
      "is removed after %s",
      async (_case, options) => {
        const { judge, calls } = setup(options);

        await judge();

        expect([calls.opened, calls.removed]).toEqual([1, 1]);
      },
    );

    test("is removed when the agent runner throws", async () => {
      const { judge, calls } = setup({ throws: true });

      await judge().catch(() => undefined);

      expect(calls.removed).toBe(1);
    });

    test("does not hide the judgement when the removal fails", async () => {
      const { judge } = setup({ removeThrows: true });

      expect((await judge()).result.kind).toBe("judged");
    });

    test("logs the failure of the removal with its error and the label", async () => {
      const { judge, calls } = setup({ removeThrows: true });

      await judge();

      expect(calls.errors).toEqual([
        {
          message: "Failed to remove the scratch folder of a sample check",
          error: new Error("rm failed"),
        },
      ]);
    });

    test("logs nothing when the removal works", async () => {
      const { judge, calls } = setup();

      await judge();

      expect(calls.errors).toEqual([]);
    });
  });
});

describe("untracedOutcome", () => {
  test("has no cost", () => {
    expect(untracedOutcome("setup").costUsd).toBeNull();
  });

  test("keeps the detail", () => {
    expect(untracedOutcome("x", "why").detail).toBe("why");
  });
});

describe("diagnosis", () => {
  const done = { outcome: "completed", costUsd: 0.05, detail: undefined };

  test("starts with the label, capitalized", () => {
    expect(diagnosis("sample check", done, 12)).toStartWith(
      "Sample check finished:",
    );
  });

  test("tells the outcome, the time and the cost", () => {
    expect(diagnosis("sample check", done, 12)).toBe(
      "Sample check finished: outcome=completed duration=12ms costUsd=0.05",
    );
  });

  test("says that the cost is unknown when there is none", () => {
    expect(diagnosis("x", untracedOutcome("aborted"), 1)).toContain(
      "costUsd=unknown",
    );
  });

  test("lists the mismatches of an extension", () => {
    expect(
      diagnosis("x", untracedOutcome("extension_mismatch", "a; b"), 1),
    ).toEndWith(" mismatches=a; b");
  });

  test("gives the detail of a failure", () => {
    expect(diagnosis("x", untracedOutcome("error", "boom"), 1)).toEndWith(
      " detail=boom",
    );
  });

  test("writes the detail on one line with no control character", () => {
    expect(
      diagnosis("x", untracedOutcome("error", "a\nb\u001b[31m"), 1),
    ).toEndWith(" detail=a?b?[31m");
  });

  test("cuts a long detail", () => {
    expect(
      diagnosis("x", untracedOutcome("error", "a".repeat(600)), 1),
    ).toEndWith(` detail=${"a".repeat(500)}…`);
  });
});

describe("judgeWithoutTools while the factory holds new work", () => {
  test("does not launch the agent", async () => {
    const { judge, calls } = setup({ hold: { active: true } });

    await judge();

    expect(calls.requests).toEqual([]);
  });

  test("answers held", async () => {
    const { judge } = setup({ hold: { active: true } });

    expect((await judge()).result).toEqual({ kind: "held" });
  });

  test("traces that the hold kept it from launching", async () => {
    const { judge } = setup({ hold: { active: true } });

    expect((await judge()).trace).toEqual(untracedOutcome("held"));
  });

  test("reads no login", async () => {
    const { judge, calls } = setup({ hold: { active: true } });

    await judge();

    expect(calls.logins).toBe(0);
  });

  test("opens no scratch space", async () => {
    const { judge, calls } = setup({ hold: { active: true } });

    await judge();

    expect(calls.opened).toBe(0);
  });

  test("does not launch when the hold begins while it reads the login", async () => {
    const hold = { active: false };
    const { judge, calls } = setup({
      hold,
      onLogin: () => {
        hold.active = true;
      },
    });

    await judge();

    expect(calls.requests).toEqual([]);
  });

  test("calls no beforeLaunch when the hold begins while it reads the login", async () => {
    const hold = { active: false };
    let marked = 0;
    const { judge } = setup({
      hold,
      onLogin: () => {
        hold.active = true;
      },
    });

    await judge({
      ...SPEC,
      beforeLaunch: () => {
        marked += 1;
        return true;
      },
    });

    expect(marked).toBe(0);
  });

  test("does not launch when the hold begins while the scratch space opens", async () => {
    const hold = { active: false };
    const { judge, calls } = setup({
      hold,
      onScratchOpen: () => {
        hold.active = true;
      },
    });

    await judge();

    expect(calls.requests).toEqual([]);
  });

  test("does not launch when the hold begins while the extensions are checked", async () => {
    const hold = { active: false };
    const { judge, calls } = setup({
      hold,
      onExtensionCheck: () => {
        hold.active = true;
      },
    });

    await judge();

    expect(calls.requests).toEqual([]);
  });

  test("traces the hold that begins while the extensions are checked", async () => {
    const hold = { active: false };
    const { judge } = setup({
      hold,
      onExtensionCheck: () => {
        hold.active = true;
      },
    });

    expect((await judge()).trace).toEqual(untracedOutcome("held"));
  });

  test("removes the scratch space when the hold begins while the extensions are checked", async () => {
    const hold = { active: false };
    const { judge, calls } = setup({
      hold,
      onExtensionCheck: () => {
        hold.active = true;
      },
    });

    await judge();

    expect(calls.removed).toBe(1);
  });

  test("calls beforeLaunch before the hold that begins while the extensions are checked", async () => {
    const hold = { active: false };
    let marked = 0;
    const { judge } = setup({
      hold,
      onExtensionCheck: () => {
        hold.active = true;
      },
    });

    await judge({
      ...SPEC,
      beforeLaunch: () => {
        marked += 1;
        return true;
      },
    });

    expect(marked).toBe(1);
  });

  test("leaves a judgement alone that is already running", async () => {
    const hold = { active: false };
    const { judge } = setup({
      hold,
      onRun: () => {
        hold.active = true;
      },
    });

    expect((await judge()).result).toEqual({ kind: "judged", answer: "ok" });
  });
});

describe("judgeWithoutTools counts a judgement in progress", () => {
  test("counts it while it reads the login", async () => {
    const inFlight = createInFlightWork();
    const seen: number[] = [];
    const { judge } = setup({
      inFlight,
      onLogin: () => {
        seen.push(inFlight.count());
      },
    });

    await judge();

    expect(seen).toEqual([1]);
  });

  test("counts it while the scratch space opens", async () => {
    const inFlight = createInFlightWork();
    const seen: number[] = [];
    const { judge } = setup({
      inFlight,
      onScratchOpen: () => {
        seen.push(inFlight.count());
      },
    });

    await judge();

    expect(seen).toEqual([1]);
  });

  test("counts it while the agent runs", async () => {
    const inFlight = createInFlightWork();
    const seen: number[] = [];
    const { judge } = setup({
      inFlight,
      onRun: () => {
        seen.push(inFlight.count());
      },
    });

    await judge();

    expect(seen).toEqual([1]);
  });

  test("counts nothing after the agent answered", async () => {
    const inFlight = createInFlightWork();
    const { judge } = setup({ inFlight });

    await judge();

    expect(inFlight.count()).toBe(0);
  });

  test("counts nothing after the agent broke", async () => {
    const inFlight = createInFlightWork();
    const { judge } = setup({ inFlight, throws: true });

    await judge().catch(() => undefined);

    expect(inFlight.count()).toBe(0);
  });

  test("counts nothing after it was refused by the hold", async () => {
    const inFlight = createInFlightWork();
    const { judge } = setup({ inFlight, hold: { active: true } });

    await judge();

    expect(inFlight.count()).toBe(0);
  });

  test("counts nothing after it was refused for the login", async () => {
    const inFlight = createInFlightWork();
    const { judge } = setup({ inFlight, login: undefined });

    await judge();

    expect(inFlight.count()).toBe(0);
  });
});
