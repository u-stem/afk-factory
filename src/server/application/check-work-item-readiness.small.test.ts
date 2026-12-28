import { describe, expect, test } from "bun:test";

import {
  type CheckWorkItemReadiness,
  type CheckWorkItemReadinessInput,
  createCheckWorkItemReadiness,
} from "@/server/application/check-work-item-readiness";
import { toPausedRuns } from "@/server/application/paused-run.test-support";
import type {
  AgentOutcome,
  AgentRequest,
  RateLimitInfo,
} from "@/server/application/ports/agent-runner";
import type { WrittenExtensions } from "@/server/application/ports/extension-store";
import type { LoginStatus } from "@/server/application/ports/factory-status";
import type { Run } from "@/server/application/ports/run-repository";
import { createWorkItemAssembler } from "@/server/application/work-item-assembler";
import type { StageExtensions } from "@/server/domain/extension";
import {
  DEFAULT_FACTORY_SETTINGS,
  type FactorySettings,
} from "@/server/domain/factory-settings";
import type { Product } from "@/server/domain/product";
import type { WorkItem } from "@/server/domain/work-item";
import {
  READINESS_LIMITS,
  type ReadinessAgentState,
} from "@/server/domain/work-item-readiness";

const NOW = new Date("2026-12-11T09:00:00.000Z");
const LATER = new Date("2026-12-11T12:00:00.000Z");

const STORE_ID = "0192ce07-8c4f-7d66-afec-2482b5c9b03c";

const STORE: Product = {
  id: STORE_ID,
  name: "ストア",
  createdAt: NOW,
  updatedAt: NOW,
  repositories: [{ id: "r1", fullName: "acme/store-web", githubId: "1" }],
  extension: null,
  workItemCount: 0,
};

const TWO_REPOSITORIES: Product = {
  ...STORE,
  repositories: [
    { id: "r1", fullName: "acme/store-web", githubId: "1" },
    { id: "r2", fullName: "acme/store-api", githubId: "2" },
  ],
};

const NO_REPOSITORY: Product = { ...STORE, repositories: [] };

const INPUT: CheckWorkItemReadinessInput = {
  title: "検索を速くする",
  kind: "feature",
  description: "一覧の検索が遅い。",
  productId: STORE_ID,
  repository: null,
};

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
  closeReason: null,
  humanCommitCount: null,
  originRunId: null,
  continuesRunId: null,
  baseSha: null,
  pushedSha: null,
  report: null,
  reportUnreadable: false,
  targetSha: null,
  conflictHeadSha: null,
  reviewReport: null,
  reviewReportUnreadable: false,
  changeSummary: null,
  risk: null,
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

type Setup = {
  readonly product?: Product | undefined;
  readonly login?: LoginStatus | undefined;
  readonly lastRateLimit?: RateLimitInfo | null;
  readonly paused?: readonly Run[];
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
  /** 新しい作業の開始を止めている。 */
  readonly held?: true;
  /** ログインの読み出しにかかる時間(ミリ秒)。偽の時計を、その分だけ進める。 */
  readonly loginTakesMs?: number;
};

// 既定のログインは、期限のある、済んだログイン。`login` を渡したときは、読めないもの(undefined)も含めてそのまま返す。
function loginOf(options: Setup): LoginStatus | undefined {
  return "login" in options
    ? options.login
    : { loggedIn: true, expiresAt: LATER };
}

// 偽のポートを組み、使われ方を記録するユースケースを作る。
function setup(options: Setup = {}) {
  const calls: {
    requests: AgentRequest[];
    removed: number;
    opened: number;
    recorded: RateLimitInfo[];
    written: string[];
    logins: number;
    logs: string[];
    errors: { message: string; error: unknown }[];
  } = {
    requests: [],
    removed: 0,
    opened: 0,
    recorded: [],
    written: [],
    logins: 0,
    logs: [],
    errors: [],
  };
  const product = "product" in options ? options.product : STORE;
  const products = { findById: () => product };
  let counter = 0;
  const ids = { generate: () => `nonce-${++counter}` };
  // ログインの読み出しで進んだ時間。
  let loginMs = 0;
  // エージェントを起こした後の時刻は、さらに1234ミリ秒進める。確かめにかかった時間を確かめるため。
  const clock = {
    now: () =>
      new Date(
        NOW.getTime() + loginMs + (calls.requests.length > 0 ? 1234 : 0),
      ),
  };
  const check = createCheckWorkItemReadiness({
    assembler: createWorkItemAssembler({
      products,
      clock: { now: () => NOW },
      idGenerator: ids,
    }),
    products,
    status: {
      login: async () => {
        calls.logins += 1;
        loginMs += options.loginTakesMs ?? 0;
        options.onLogin?.();
        return loginOf(options);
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
    settings: {
      get: () => ({ ...DEFAULT_FACTORY_SETTINGS, ...options.settings }),
    },
    clock,
    hold: { active: () => options.held === true },
    inFlight: { begin: () => () => {} },
    agent: {
      run: async (request) => {
        calls.requests.push(request);
        if (options.throws === true) throw new Error("the runner broke");
        return options.outcome ?? COMPLETED({ missing: [] });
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
          findChange: async () => options.changed,
        };
        return written;
      },
    },
    scratch: {
      open: async () => {
        calls.opened += 1;
        return {
          dir: "/scratch/one",
          logFile: "/scratch/one/agent.jsonl",
          remove: async () => {
            calls.removed += 1;
            if (options.removeThrows === true) throw new Error("rm failed");
          },
        };
      },
    },
    factoryStage: options.stage ?? FACTORY_STAGE,
    format: {
      jsonSchema: '{"type":"object"}',
      parse: (value) => {
        if (typeof value !== "object" || value === null) return undefined;
        const missing: unknown = Reflect.get(value, "missing");
        if (!Array.isArray(missing)) return undefined;
        return missing.map(String);
      },
    },
    ids,
    log: (message) => {
      calls.logs.push(message);
    },
    logError: (message, error) => {
      calls.errors.push({ message, error });
    },
  });
  return { check, calls };
}

const run = (check: CheckWorkItemReadiness, input = INPUT) =>
  check(input, new AbortController().signal);

describe("createCheckWorkItemReadiness", () => {
  describe("with a time limit for the whole check", () => {
    const check50s = (check: CheckWorkItemReadiness) =>
      check(INPUT, new AbortController().signal, 50_000);

    test.each([
      ["a quick login", 0, 50_000],
      ["a slow login", 10_000, 40_000],
      ["a login that leaves just enough", 45_000, 5_000],
    ])(
      "gives the agent what is left after %s",
      async (_case, loginTakesMs, left) => {
        const { check, calls } = setup({ loginTakesMs });

        await check50s(check);

        expect(calls.requests[0]?.timeoutMs).toBe(left);
      },
    );

    test.each([
      ["too little is left", 45_001],
      ["the limit has passed", 60_000],
    ])("does not start the agent when %s", async (_case, loginTakesMs) => {
      const { check, calls } = setup({ loginTakesMs });

      await check50s(check);

      expect(calls.requests).toEqual([]);
    });

    test("answers timed_out with what the factory found when it does not start the agent", async () => {
      const { check } = setup({ loginTakesMs: 60_000, product: undefined });

      const result = await check(
        { ...INPUT, productId: null },
        new AbortController().signal,
        50_000,
      );

      expect(result).toEqual({
        ok: true,
        value: {
          items: [{ kind: "product", blocker: "no_product" }],
          agent: "timed_out",
        },
      });
    });

    test("removes the scratch folder when it does not start the agent", async () => {
      const { check, calls } = setup({ loginTakesMs: 60_000 });

      await check50s(check);

      expect([calls.opened, calls.removed]).toEqual([1, 1]);
    });

    test("never gives the agent more than the limit of one check", async () => {
      const { check, calls } = setup();

      await check(INPUT, new AbortController().signal, 200_000);

      expect(calls.requests[0]?.timeoutMs).toBe(READINESS_LIMITS.timeoutMs);
    });

    test("is not there for a caller that gives no time, however slow the login is", async () => {
      const { check, calls } = setup({ loginTakesMs: 60_000 });

      await run(check);

      expect(calls.requests[0]?.timeoutMs).toBe(READINESS_LIMITS.timeoutMs);
    });
  });

  describe("when the agent judges", () => {
    test("answers ready when it lists nothing", async () => {
      const { check } = setup();

      expect(await run(check)).toEqual({
        ok: true,
        value: { items: [], agent: "judged" },
      });
    });

    test("lists what the agent found as description items", async () => {
      const { check } = setup({
        outcome: COMPLETED({ missing: ["完了の条件を書いてください"] }),
      });

      expect(await run(check)).toEqual({
        ok: true,
        value: {
          items: [{ kind: "description", text: "完了の条件を書いてください" }],
          agent: "judged",
        },
      });
    });

    test("puts the items that the factory decides before the ones of the agent", async () => {
      const { check } = setup({
        product: undefined,
        outcome: COMPLETED({ missing: ["対象を書いてください"] }),
      });

      expect(await run(check, { ...INPUT, productId: null })).toEqual({
        ok: true,
        value: {
          items: [
            { kind: "product", blocker: "no_product" },
            { kind: "description", text: "対象を書いてください" },
          ],
          agent: "judged",
        },
      });
    });

    test("reports a product that has no repository", async () => {
      const { check } = setup({ product: NO_REPOSITORY });

      expect(await run(check)).toMatchObject({
        value: {
          items: [{ kind: "repository", blocker: "no_repository" }],
        },
      });
    });

    test("reports an unchosen repository when the product has several", async () => {
      const { check } = setup({ product: TWO_REPOSITORIES });

      expect(await run(check)).toMatchObject({
        value: {
          items: [{ kind: "repository", blocker: "repository_not_chosen" }],
        },
      });
    });

    test("does not report a repository that is chosen among several", async () => {
      const { check } = setup({ product: TWO_REPOSITORIES });

      expect(
        await run(check, { ...INPUT, repository: "acme/store-api" }),
      ).toMatchObject({ value: { items: [] } });
    });

    test("still asks the agent when the factory already found a missing item", async () => {
      const { check, calls } = setup({ product: NO_REPOSITORY });

      await run(check);

      expect(calls.requests.length).toBe(1);
    });
  });

  describe("the launch of the agent", () => {
    test("passes no launch phase, so that no marker is written to a work log", async () => {
      const { check, calls } = setup();

      await run(check);

      expect(calls.requests[0]?.launchLabel).toBeNull();
    });

    test("passes no model and no effort when none is chosen", async () => {
      const { check, calls } = setup();

      await run(check);

      expect([calls.requests[0]?.model, calls.requests[0]?.effort]).toEqual([
        null,
        null,
      ]);
    });

    test("passes the model of the readiness check and the one effort", async () => {
      const { check, calls } = setup({
        settings: {
          agentModel: "opus",
          agentEffort: "high",
          readinessModel: "haiku",
        },
      });

      await run(check);

      expect([calls.requests[0]?.model, calls.requests[0]?.effort]).toEqual([
        "haiku",
        "high",
      ]);
    });

    test("passes the base choice when the readiness check has no override", async () => {
      const { check, calls } = setup({
        settings: { agentModel: "sonnet", planModel: "haiku" },
      });

      await run(check);

      expect(calls.requests[0]?.model).toBe("sonnet");
    });

    test("passes no target for the logs of the model calls", async () => {
      const { check, calls } = setup();

      await run(check);

      expect(calls.requests[0]?.telemetry).toBeNull();
    });

    test("passes no tool and no MCP server to the session", async () => {
      const { check, calls } = setup();

      await run(check);

      expect([
        calls.requests[0]?.expected.tools,
        calls.requests[0]?.expected.mcpServers,
      ]).toEqual([[], []]);
    });

    test("keeps the other expectations of the written extensions", async () => {
      const { check, calls } = setup();

      await run(check);

      expect(calls.requests[0]?.expected).toMatchObject({
        pluginName: "afk",
        permissionMode: "bypassPermissions",
        disallowedTools: ["Bash(git push:*)"],
      });
    });

    test("does not keep the session that the agent reports at the start", async () => {
      const { check, calls } = setup();
      await run(check);

      expect(() =>
        calls.requests[0]?.onInit({
          sessionId: "s1",
          claudeCodeVersion: "2.1.348",
          model: null,
        }),
      ).not.toThrow();
    });

    test("does not keep the session on disk", async () => {
      const { check, calls } = setup();

      await run(check);

      expect(calls.requests[0]?.persistSession).toBe(false);
    });

    test("starts a new session", async () => {
      const { check, calls } = setup();

      await run(check);

      expect(calls.requests[0]?.resumeSessionId).toBeNull();
    });

    test("limits the cost and the time of one check", async () => {
      const { check, calls } = setup();

      await run(check);

      expect([
        calls.requests[0]?.budgetUsd,
        calls.requests[0]?.timeoutMs,
      ]).toEqual([READINESS_LIMITS.budgetUsd, READINESS_LIMITS.timeoutMs]);
    });

    test("asks for the format of the readiness answer", async () => {
      const { check, calls } = setup();

      await run(check);

      expect(calls.requests[0]?.jsonSchema).toBe('{"type":"object"}');
    });

    test("works inside the scratch folder", async () => {
      const { check, calls } = setup();

      await run(check);

      expect([
        calls.requests[0]?.cwd,
        calls.requests[0]?.logFile,
        calls.requests[0]?.extensionDir,
        calls.written,
      ]).toEqual([
        "/scratch/one",
        "/scratch/one/agent.jsonl",
        "/scratch/one/ext",
        ["/scratch/one"],
      ]);
    });

    test("fences the title and the description in the prompt", async () => {
      const { check, calls } = setup();

      await run(check);

      expect(calls.requests[0]?.prompt).toContain(
        "<work-item-title-nonce-1>\n検索を速くする\n</work-item-title-nonce-1>",
      );
    });

    test("tells the prompt the name of the product", async () => {
      const { check, calls } = setup();

      await run(check);

      expect(calls.requests[0]?.prompt).toContain(
        "<product-name-nonce-1>\nストア\n</product-name-nonce-1>",
      );
    });

    test("tells the prompt that the product is undecided", async () => {
      const { check, calls } = setup({ product: undefined });

      await run(check, { ...INPUT, productId: null });

      expect(calls.requests[0]?.prompt).toContain("まだ決まっていません");
    });

    test("tells the agent how many images the item gets", async () => {
      const { check, calls } = setup();

      await check({ ...INPUT, imageCount: 3 }, new AbortController().signal);

      expect(calls.requests[0]?.prompt).toContain("画像が3枚付いています");
    });

    test("passes the stop signal of the caller to the agent", async () => {
      const { check, calls } = setup();
      const controller = new AbortController();

      await check(INPUT, controller.signal);

      expect(calls.requests[0]?.signal).toBe(controller.signal);
    });

    test("does not launch when the extension files changed after they were written", async () => {
      const { check, calls } = setup({ changed: "settings.json" });

      expect([await run(check), calls.requests.length]).toEqual([
        { ok: true, value: { items: [], agent: "failed" } },
        0,
      ]);
    });

    test("does not launch when the factory stage cannot be merged", async () => {
      const { check, calls } = setup({
        stage: {
          ...FACTORY_STAGE,
          skills: [
            { name: "Deploy", source: "/a" },
            { name: "deploy", source: "/b" },
          ],
        },
      });

      expect([await run(check), calls.requests.length]).toEqual([
        { ok: true, value: { items: [], agent: "failed" } },
        0,
      ]);
    });
  });

  describe("the input", () => {
    test("returns the field errors of adding and does not launch the agent", async () => {
      const { check, calls } = setup();

      expect([
        await run(check, { ...INPUT, title: "  " }),
        calls.requests.length,
        calls.opened,
      ]).toEqual([
        {
          ok: false,
          reason: "invalid",
          errors: [{ field: "title", code: "required" }],
        },
        0,
        0,
      ]);
    });

    test("refuses the review kind, which is never added by hand", async () => {
      const { check, calls } = setup();

      expect([
        await run(check, { ...INPUT, kind: "review" }),
        calls.requests.length,
      ]).toEqual([
        {
          ok: false,
          reason: "invalid",
          errors: [{ field: "kind", code: "invalid_value" }],
        },
        0,
      ]);
    });

    test("refuses a product that does not exist", async () => {
      const { check } = setup({ product: undefined });

      expect(await run(check)).toMatchObject({
        ok: false,
        reason: "invalid",
        errors: [{ field: "productId", code: "invalid_value" }],
      });
    });
  });

  describe("an initial setup item", () => {
    test("does not launch the agent", async () => {
      const { check, calls } = setup();

      await run(check, { ...INPUT, kind: "setup" });

      expect([calls.requests.length, calls.opened]).toEqual([0, 0]);
    });

    test("answers as judged with only what the factory decides", async () => {
      const { check } = setup({ product: NO_REPOSITORY });

      expect(await run(check, { ...INPUT, kind: "setup" })).toEqual({
        ok: true,
        value: {
          items: [{ kind: "repository", blocker: "no_repository" }],
          agent: "judged",
        },
      });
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
        const { check, calls } = setup({ ...options, product: NO_REPOSITORY });

        expect([await run(check), calls.requests.length]).toEqual([
          {
            ok: true,
            value: {
              items: [{ kind: "repository", blocker: "no_repository" }],
              agent: "not_logged_in",
            },
          },
          0,
        ]);
      },
    );

    test("answers held and launches nothing while the factory holds new work", async () => {
      const { check, calls } = setup({ held: true, product: NO_REPOSITORY });

      expect([await run(check), calls.requests.length]).toEqual([
        {
          ok: true,
          value: {
            items: [{ kind: "repository", blocker: "no_repository" }],
            agent: "held",
          },
        },
        0,
      ]);
    });

    test("logs that the hold kept the agent from launching", async () => {
      const { check, calls } = setup({ held: true });

      await run(check);

      expect(calls.logs[0]).toContain("outcome=held");
    });

    test("accepts a login without an expiry", async () => {
      const { check } = setup({ login: { loggedIn: true, expiresAt: null } });

      expect(await run(check)).toMatchObject({ value: { agent: "judged" } });
    });

    test("answers usage_limited when the last notice says the limit is reached", async () => {
      const { check, calls } = setup({ lastRateLimit: REJECTED });

      expect([await run(check), calls.requests.length]).toEqual([
        { ok: true, value: { items: [], agent: "usage_limited" } },
        0,
      ]);
    });

    test("answers usage_limited when a run is paused for the limit", async () => {
      const { check } = setup({ paused: [PAUSED_FOR_LIMIT] });

      expect(await run(check)).toMatchObject({
        value: { agent: "usage_limited" },
      });
    });

    test("launches again after the limit is lifted", async () => {
      const { check } = setup({
        lastRateLimit: { ...REJECTED, resetsAt: NOW },
      });

      expect(await run(check)).toMatchObject({ value: { agent: "judged" } });
    });

    test("does not stop for a warning that the limit is near", async () => {
      const { check } = setup({
        lastRateLimit: { ...RATE_LIMIT, status: "allowed_warning" },
      });

      expect(await run(check)).toMatchObject({ value: { agent: "judged" } });
    });

    test("does not open a scratch folder", async () => {
      const { check, calls } = setup({ login: undefined });

      await run(check);

      expect(calls.opened).toBe(0);
    });
  });

  describe("the outcome of the agent", () => {
    test.each([
      ["usage_limited", FAILED("usage_limited", REJECTED), "usage_limited"],
      ["timed_out", FAILED("timed_out"), "timed_out"],
      ["budget_exceeded", FAILED("budget_exceeded"), "failed"],
      ["error", FAILED("error"), "failed"],
      [
        "extension_mismatch",
        {
          kind: "extension_mismatch",
          sessionId: null,
          mismatches: ["unexpected tool: Bash"],
          durationMs: 1,
        } satisfies AgentOutcome,
        "failed",
      ],
      ["an answer of a wrong shape", COMPLETED("not an object"), "failed"],
    ] satisfies [string, AgentOutcome, ReadinessAgentState][])(
      "maps %s to the reason of the answer",
      async (_case, outcome, agent) => {
        const { check } = setup({ outcome });

        expect(await run(check)).toEqual({
          ok: true,
          value: { items: [], agent },
        });
      },
    );

    test("does not retry an answer of a wrong shape", async () => {
      const { check, calls } = setup({ outcome: COMPLETED(null) });

      await run(check);

      expect(calls.requests.length).toBe(1);
    });

    test("records the rate limit that a finished agent reported", async () => {
      const { check, calls } = setup({
        outcome: COMPLETED({ missing: [] }, RATE_LIMIT),
      });

      await run(check);

      expect(calls.recorded).toEqual([RATE_LIMIT]);
    });

    test("records the rate limit when the agent hit the limit", async () => {
      const { check, calls } = setup({
        outcome: FAILED("usage_limited", REJECTED),
      });

      await run(check);

      expect(calls.recorded).toEqual([REJECTED]);
    });

    test("records nothing when the agent reported no rate limit", async () => {
      const { check, calls } = setup();

      await run(check);

      expect(calls.recorded).toEqual([]);
    });

    test("records nothing for an extension mismatch", async () => {
      const { check, calls } = setup({
        outcome: {
          kind: "extension_mismatch",
          sessionId: null,
          mismatches: [],
          durationMs: 1,
        },
      });

      await run(check);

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
      [
        "a stage that cannot be merged",
        {
          stage: {
            ...FACTORY_STAGE,
            skills: [
              { name: "A", source: "/a" },
              { name: "a", source: "/b" },
            ],
          },
        },
      ],
    ] satisfies [string, Setup][])(
      "is removed after %s",
      async (_case, options) => {
        const { check, calls } = setup(options);

        await run(check);

        expect([calls.opened, calls.removed]).toEqual([1, 1]);
      },
    );

    test("is removed when the agent runner throws", async () => {
      const { check, calls } = setup({ throws: true });

      await run(check).catch(() => undefined);

      expect(calls.removed).toBe(1);
    });
  });

  describe("a signal that is already out", () => {
    const aborted = () => {
      const controller = new AbortController();
      controller.abort();
      return controller.signal;
    };

    test("does not read the login when the signal is out before the check", async () => {
      const { check, calls } = setup();

      await check(INPUT, aborted());

      expect(calls.logins).toBe(0);
    });

    test("does not launch the agent when the signal is out before the check", async () => {
      const { check, calls } = setup();

      await check(INPUT, aborted());

      expect([calls.opened, calls.requests.length]).toEqual([0, 0]);
    });

    test("does not open the scratch folder when the signal came out while the login was read", async () => {
      const controller = new AbortController();
      const { check, calls } = setup({ onLogin: () => controller.abort() });

      await check(INPUT, controller.signal);

      expect([calls.opened, calls.requests.length]).toEqual([0, 0]);
    });

    test("still answers what the factory decides, without a judgement of the agent", async () => {
      const { check } = setup({ product: NO_REPOSITORY });

      expect(await check(INPUT, aborted())).toEqual({
        ok: true,
        value: {
          items: [{ kind: "repository", blocker: "no_repository" }],
          agent: "failed",
        },
      });
    });
  });

  describe("the cleanup of the scratch folder", () => {
    test("does not hide the judgement when the removal fails", async () => {
      const { check } = setup({
        removeThrows: true,
        outcome: COMPLETED({ missing: ["完了の条件を書いてください"] }),
      });

      expect(await run(check)).toMatchObject({
        ok: true,
        value: { agent: "judged" },
      });
    });

    test("logs the failure of the removal with its error", async () => {
      const { check, calls } = setup({ removeThrows: true });

      await run(check);

      expect(calls.errors).toEqual([
        {
          message: "Failed to remove the scratch folder of a readiness check",
          error: new Error("rm failed"),
        },
      ]);
    });

    test("logs nothing when the removal works", async () => {
      const { check, calls } = setup();

      await run(check);

      expect(calls.errors).toEqual([]);
    });
  });

  describe("the log line of a check", () => {
    test("writes one line for each check", async () => {
      const { check, calls } = setup();

      await run(check);

      expect(calls.logs).toHaveLength(1);
    });

    test("names the outcome of a finished agent", async () => {
      const { check, calls } = setup();

      await run(check);

      expect(calls.logs[0]).toContain("outcome=completed");
    });

    test("tells how long the check took", async () => {
      const { check, calls } = setup();

      await run(check);

      expect(calls.logs[0]).toContain("duration=1234ms");
    });

    test("tells the cost when the agent reported it", async () => {
      const { check, calls } = setup();

      await run(check);

      expect(calls.logs[0]).toContain("costUsd=0.05");
    });

    test("says that the cost is unknown when the agent reported none", async () => {
      const { check, calls } = setup({ outcome: FAILED("timed_out") });

      await run(check);

      expect(calls.logs[0]).toContain("costUsd=unknown");
    });

    test("lists the mismatches of an extension", async () => {
      const { check, calls } = setup({
        outcome: {
          kind: "extension_mismatch",
          sessionId: null,
          mismatches: ["unexpected tool: Bash", "missing skill: a"],
          durationMs: 1,
        },
      });

      await run(check);

      expect(calls.logs[0]).toContain(
        "outcome=extension_mismatch duration=1234ms costUsd=unknown mismatches=unexpected tool: Bash; missing skill: a",
      );
    });

    test("gives the detail of timed_out", async () => {
      const { check, calls } = setup({ outcome: FAILED("timed_out") });

      await run(check);

      expect(calls.logs[0]).toContain(
        "outcome=timed_out duration=1234ms costUsd=unknown detail=detail",
      );
    });

    test.each(["error", "budget_exceeded"] as const)(
      "names %s and leaves the text of the agent out",
      async (kind) => {
        const { check, calls } = setup({ outcome: FAILED(kind) });

        await run(check);

        expect(calls.logs[0]).toBe(
          `Readiness check finished: outcome=${kind} duration=1234ms costUsd=unknown`,
        );
      },
    );

    test("writes the detail on one line with no control character", async () => {
      const { check, calls } = setup({
        outcome: {
          kind: "timed_out",
          sessionId: null,
          totalCostUsd: null,
          detail: "claude exited\nstderr\u001b[31m line",
          durationMs: 1,
          rateLimit: null,
        },
      });

      await run(check);

      expect(calls.logs[0]).toContain("detail=claude exited?stderr?[31m line");
    });

    test("names why the agent was not launched", async () => {
      const { check, calls } = setup({ login: undefined });

      await run(check);

      expect(calls.logs[0]).toContain("outcome=not_logged_in");
    });

    test("names a limit that stopped the launch", async () => {
      const { check, calls } = setup({ lastRateLimit: REJECTED });

      await run(check);

      expect(calls.logs[0]).toContain("outcome=usage_limited");
    });

    test("names a check that was stopped before the launch", async () => {
      const controller = new AbortController();
      controller.abort();
      const { check, calls } = setup();

      await check(INPUT, controller.signal);

      expect(calls.logs[0]).toContain("outcome=aborted");
    });

    test("names an initial setup item, which does not launch the agent", async () => {
      const { check, calls } = setup();

      await run(check, { ...INPUT, kind: "setup" });

      expect(calls.logs[0]).toContain("outcome=setup");
    });

    test("names an answer of a wrong shape", async () => {
      const { check, calls } = setup({ outcome: COMPLETED("not an object") });

      await run(check);

      expect(calls.logs[0]).toContain("outcome=unreadable_answer");
    });

    test("names a changed extension", async () => {
      const { check, calls } = setup({ changed: "settings.json" });

      await run(check);

      expect(calls.logs[0]).toContain("outcome=extension_changed");
    });

    test("writes no line for an invalid input", async () => {
      const { check, calls } = setup();

      await run(check, { ...INPUT, title: "" });

      expect(calls.logs).toEqual([]);
    });

    test("writes no line for a check that was refused because another one runs", async () => {
      const gate = Promise.withResolvers<AgentOutcome>();
      const { check, calls } = setup({ outcome: gate.promise });
      const first = run(check);
      await run(check);

      gate.resolve(COMPLETED({ missing: [] }));
      await first;

      expect(calls.logs).toHaveLength(1);
    });

    test("never writes the title, the description, the names or the texts of the agent", async () => {
      const { check, calls } = setup({
        outcome: COMPLETED({ missing: ["完了の条件を書いてください"] }),
      });

      await run(check);

      const line = calls.logs.join("\n");
      expect(
        [
          "検索を速くする",
          "一覧の検索が遅い",
          "ストア",
          "acme/store-web",
          "完了の条件",
        ].filter((secret) => line.includes(secret)),
      ).toEqual([]);
    });
  });

  describe("one check at a time", () => {
    test("refuses a second check while the first one runs", async () => {
      const gate = Promise.withResolvers<AgentOutcome>();
      const { check } = setup({ outcome: gate.promise });
      const first = run(check);

      const second = await run(check);

      gate.resolve(COMPLETED({ missing: [] }));
      await first;
      expect(second).toEqual({ ok: false, reason: "readiness_in_progress" });
    });

    test("accepts the next check after the first one ended", async () => {
      const { check } = setup();
      await run(check);

      expect(await run(check)).toMatchObject({ ok: true });
    });

    test("accepts the next check after the first one threw", async () => {
      const { check, calls } = setup({ throws: true });
      await run(check).catch(() => undefined);

      await run(check).catch(() => undefined);

      expect(calls.requests.length).toBe(2);
    });

    test("answers an invalid input even while a check runs", async () => {
      const gate = Promise.withResolvers<AgentOutcome>();
      const { check } = setup({ outcome: gate.promise });
      const first = run(check);

      const second = await run(check, { ...INPUT, title: "" });

      gate.resolve(COMPLETED({ missing: [] }));
      await first;
      expect(second).toMatchObject({ ok: false, reason: "invalid" });
    });
  });
});
