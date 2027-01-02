import { describe, expect, test } from "bun:test";

import {
  type AssistantQuestion,
  type AssistantRefusal,
  createAnswerQuestion,
} from "@/server/application/answer-question";
import type { AssistantWorkItem } from "@/server/application/assistant-status";
import { IDLE_FACTORY } from "@/server/application/idle-factory.test-support";
import { loggableError } from "@/server/application/loggable-error";
import type { RateLimitInfo } from "@/server/application/ports/agent-runner";
import type {
  AssistantAgentEvent,
  AssistantOutcome,
  AssistantRequest,
} from "@/server/application/ports/assistant-agent";
import type { LoginStatus } from "@/server/application/ports/factory-status";
import type { AssistantEvent } from "@/server/domain/assistant";
import type { CodexLoginState } from "@/server/domain/codex-login-state";
import { DEFAULT_FACTORY_SETTINGS } from "@/server/domain/factory-settings";
import type { LaunchModel } from "@/server/domain/launch-model";
import type { WorkItem } from "@/server/domain/work-item";

const NOW = new Date("2026-12-23T09:00:00.000Z");
const LATER = new Date("2026-12-23T12:00:00.000Z");

const ITEM_ID = "0192ce07-8c4f-7d66-afec-2482b5c9b03c";

const ITEM: WorkItem = {
  id: ITEM_ID,
  number: 9,
  title: "検索を速くする",
  kind: "feature",
  description: "一覧が遅い。",
  productId: null,
  effectiveProductId: null,
  repository: null,
  source: "ui",
  status: "todo",
  position: 1,
  createdAt: NOW,
  updatedAt: NOW,
};

const DETAIL: AssistantWorkItem = {
  ...ITEM,
  startBlocker: "no_product",
  effectiveRepository: null,
  pullRequestConflicting: false,
  factoryWait: null,
  findingFixWait: null,
  continuationWait: null,
  inputRequest: null,
};

const REJECTED: RateLimitInfo = {
  status: "rejected",
  resetsAt: LATER,
  limitType: "five_hour",
  observedAt: NOW,
  windows: [],
};

// codex の5時間の枠を、`utilization` まで使った知らせ。
const codexUsed = (utilization: number): RateLimitInfo => ({
  status: "allowed",
  resetsAt: null,
  limitType: null,
  observedAt: NOW,
  windows: [{ key: "codex_five_hour", utilization, resetsAt: LATER }],
});

const COMPLETED: AssistantOutcome = {
  kind: "completed",
  costUsd: 0.02,
  rateLimit: null,
};

const QUESTION: AssistantQuestion = {
  conversation: "conversation-1",
  question: "秘密の質問",
  view: { path: "/" },
  turns: [],
};

// 別の画面の会話からの質問。
const ANOTHER: AssistantQuestion = {
  ...QUESTION,
  conversation: "conversation-2",
};

type Setup = {
  readonly login?: LoginStatus | undefined;
  /** ログインの答えを待たせるもの。呼ばれた順に使い、尽きたら待たせない。 */
  readonly loginGates?: readonly Promise<void>[];
  readonly lastRateLimit?: RateLimitInfo;
  /** `hold.active` の答え。呼ばれた順に返し、尽きたら止めていない。 */
  readonly held?: readonly boolean[];
  readonly events?: readonly AssistantAgentEvent[];
  readonly outcome?: AssistantOutcome | Promise<AssistantOutcome>;
  /** 基本のモデル。省くと `opus`。 */
  readonly agentModel?: LaunchModel;
  /** codex のログイン。省くと、済んでいる。 */
  readonly codexLogin?: CodexLoginState;
  readonly agentThrows?: true;
  readonly openThrows?: true;
  readonly removeThrows?: true;
};

function setup(options: Setup = {}) {
  const requests: AssistantRequest[] = [];
  const signals: AbortSignal[] = [];
  const events: AssistantEvent[] = [];
  const recorded: RateLimitInfo[] = [];
  const logs: string[] = [];
  const errors: unknown[][] = [];
  const tokens = new Set<string>();
  const held = [...(options.held ?? [])];
  const loginGates = [...(options.loginGates ?? [])];
  let folders = 0;
  let working = 0;
  const answerQuestion = createAnswerQuestion({
    status: {
      login: async () => {
        await loginGates.shift();
        return "login" in options
          ? options.login
          : { loggedIn: true, expiresAt: LATER };
      },
      lastRateLimit: () =>
        options.lastRateLimit === undefined
          ? null
          : { info: options.lastRateLimit, recordedAt: NOW },
      recordRateLimit: (info) => recorded.push(info),
    },
    codexLogin: { check: async () => options.codexLogin ?? "logged_in" },
    runs: { listPaused: () => [] },
    workItems: { findById: (id) => (id === ITEM_ID ? ITEM : undefined) },
    settings: {
      get: () => ({
        ...DEFAULT_FACTORY_SETTINGS,
        agentModel: options.agentModel ?? "opus",
        agentEffort: "low",
        readinessModel: "haiku",
      }),
    },
    clock: { now: () => NOW },
    hold: { active: () => held.shift() ?? false },
    inFlight: {
      begin: () => {
        working += 1;
        return () => {
          working -= 1;
        };
      },
    },
    agent: {
      answer: async (request, onEvent, signal) => {
        requests.push(request);
        signals.push(signal);
        if (options.agentThrows) throw new TypeError("秘密の質問");
        for (const event of options.events ?? []) onEvent(event);
        return options.outcome ?? COMPLETED;
      },
    },
    scratch: {
      open: async () => {
        if (options.openThrows) throw new Error("disk full");
        folders += 1;
        return {
          dir: "/scratch/1",
          logFile: "/scratch/1/agent.jsonl",
          remove: async () => {
            folders -= 1;
            if (options.removeThrows) throw new TypeError("busy");
          },
        };
      },
    },
    sessions: {
      open: () => {
        tokens.add("token-1");
        return "token-1";
      },
      close: (token) => {
        tokens.delete(token);
      },
    },
    library: { guide: async () => [{ name: "setup", markdown: "# 入れる" }] },
    getFactory: async () => IDLE_FACTORY,
    listWorkItems: () => ({
      items: [],
      doneCount: 0,
      doneCountByProduct: new Map(),
    }),
    items: {
      findIdByNumber: (number) => (number === 9 ? ITEM_ID : undefined),
      getWorkItem: (id) => (id === ITEM_ID ? DETAIL : undefined),
      listRuns: () => [],
    },
    ids: { generate: () => "nonce" },
    log: (message) => logs.push(message),
    logError: (message, error) => errors.push([message, loggableError(error)]),
  });
  // 起きたことを受けた時に残っていたもの。
  const leftAt: unknown[] = [];
  const left = () => ({ folders, working, tokens: tokens.size });
  const ask = (
    question = QUESTION,
    signal: AbortSignal = new AbortController().signal,
  ) =>
    answerQuestion(
      question,
      (event) => {
        events.push(event);
        leftAt.push(left());
      },
      signal,
    );
  return {
    ask,
    // 答え終わるまで待つ。
    answered: async (question = QUESTION) => {
      const result = await ask(question);
      if (result.ok) await result.done;
      return result;
    },
    requests,
    signals,
    events,
    recorded,
    logs,
    errors,
    left,
    leftAt,
  };
}

const NOTHING_LEFT = { folders: 0, working: 0, tokens: 0 };

describe("a question that is refused", () => {
  test.each<[string, Setup, AssistantRefusal]>([
    ["new work is held", { held: [true] }, { reason: "held" }],
    [
      "new work is held while it prepares",
      { held: [false, true] },
      { reason: "held" },
    ],
    [
      "nobody is logged in",
      { login: { loggedIn: false, expiresAt: null } },
      { reason: "not_logged_in" },
    ],
    [
      "the login cannot be read",
      { login: undefined },
      { reason: "not_logged_in" },
    ],
    [
      "the login has expired",
      { login: { loggedIn: true, expiresAt: NOW } },
      { reason: "not_logged_in" },
    ],
    [
      "codex is not logged in, and the base model is one of codex",
      { agentModel: "gpt-6.2-sol", codexLogin: "logged_out" },
      { reason: "codex_not_logged_in" },
    ],
    [
      "the usage limit is reached",
      { lastRateLimit: REJECTED },
      { reason: "usage_limited", untilMs: LATER.getTime() },
    ],
    [
      "the windows of codex are used up, and the base model is one of codex",
      { agentModel: "gpt-6.2-sol", lastRateLimit: codexUsed(1) },
      { reason: "usage_limited", untilMs: LATER.getTime() },
    ],
  ])("says that %s", async (_case, options, refusal) => {
    const { answered } = setup(options);

    expect(await answered()).toEqual({ ok: false, refusal });
  });

  test("starts no agent and leaves nothing", async () => {
    const { answered, requests, left } = setup({ held: [false, true] });
    await answered();

    expect([requests, left()]).toEqual([[], NOTHING_LEFT]);
  });

  test("says that another question is being answered", async () => {
    const gate = Promise.withResolvers<AssistantOutcome>();
    const { ask } = setup({ outcome: gate.promise });
    await ask();
    const second = await ask(ANOTHER);
    gate.resolve(COMPLETED);

    expect(second).toEqual({
      ok: false,
      refusal: { reason: "assistant_busy" },
    });
  });

  test("says so to one of two questions that come at the same time", async () => {
    const { ask } = setup();
    const results = await Promise.all([ask(), ask(ANOTHER)]);

    expect(results.filter(({ ok }) => ok)).toHaveLength(1);
  });

  test("waits for an answer that was stopped, instead of being refused", async () => {
    const gate = Promise.withResolvers<AssistantOutcome>();
    const stop = new AbortController();
    const { ask } = setup({ outcome: gate.promise });
    await ask(QUESTION, stop.signal);
    stop.abort();
    const second = ask(ANOTHER);
    gate.resolve({ ...COMPLETED, kind: "stopped" });

    expect((await second).ok).toBe(true);
  });

  test("says so to one of two questions that waited for a stopped answer", async () => {
    const gate = Promise.withResolvers<AssistantOutcome>();
    const stop = new AbortController();
    const { ask } = setup({ outcome: gate.promise });
    await ask(QUESTION, stop.signal);
    stop.abort();
    const waiting = Promise.all([ask(), ask(ANOTHER)]);
    gate.resolve({ ...COMPLETED, kind: "stopped" });

    expect((await waiting).filter(({ ok }) => ok)).toHaveLength(1);
  });

  test("waits again when a question that waited was stopped too", async () => {
    const gate = Promise.withResolvers<AssistantOutcome>();
    const first = new AbortController();
    const second = new AbortController();
    const { ask } = setup({ outcome: gate.promise });
    await ask(QUESTION, first.signal);
    first.abort();
    const waiting = ask(QUESTION, second.signal);
    second.abort();
    const third = ask(ANOTHER);
    gate.resolve({ ...COMPLETED, kind: "stopped" });
    await waiting;

    expect((await third).ok).toBe(true);
  });

  test("stops the answer to an earlier question of the same conversation, before its cut is noticed", async () => {
    const gate = Promise.withResolvers<AssistantOutcome>();
    const { ask, signals } = setup({ outcome: gate.promise });
    await ask();
    const second = ask();
    await Bun.sleep(0);
    const stopped = signals[0]?.aborted;
    gate.resolve({ ...COMPLETED, kind: "stopped" });

    expect([stopped, (await second).ok]).toEqual([true, true]);
  });

  test("does not let an earlier question stop the answer to a later one of the same conversation", async () => {
    const login = Promise.withResolvers<void>();
    const outcome = Promise.withResolvers<AssistantOutcome>();
    const { ask, signals } = setup({
      loginGates: [login.promise],
      outcome: outcome.promise,
    });
    const earlier = ask();
    const later = await ask();
    login.resolve();
    const refused = await Promise.race([earlier, Bun.sleep(0)]);
    outcome.resolve(COMPLETED);

    expect([later.ok, refused, signals[0]?.aborted]).toEqual([
      true,
      { ok: false, refusal: { reason: "assistant_busy" } },
      false,
    ]);
  });

  test("is not refused after the other question ended", async () => {
    const { answered } = setup();
    await answered();

    expect((await answered()).ok).toBe(true);
  });
});

describe("what the agent is asked", () => {
  test("is bounded by the limits and the base model", async () => {
    const { answered, requests } = setup();
    await answered();

    expect(requests[0]).toMatchObject({
      cwd: "/scratch/1",
      token: "token-1",
      model: "opus",
      effort: "low",
      budgetUsd: 0.5,
      timeoutMs: 60_000,
    });
  });

  test("uses the base model also when it is one of codex", async () => {
    const { answered, requests } = setup({ agentModel: "gpt-6.2-sol" });
    await answered();

    expect(requests[0]?.model).toBe("gpt-6.2-sol");
  });

  test("does not ask for the login of codex with a model of claude", async () => {
    const { answered } = setup({ codexLogin: "logged_out" });

    expect((await answered()).ok).toBe(true);
  });

  // 答える CLI の上限だけで決める。
  test.each<[string, Setup]>([
    [
      "codex answers while claude is at its limit",
      { agentModel: "gpt-6.2-sol", lastRateLimit: REJECTED },
    ],
    [
      "codex answers while its windows have room",
      { agentModel: "gpt-6.2-sol", lastRateLimit: codexUsed(0.99) },
    ],
    [
      "claude answers while the windows of codex are used up",
      { lastRateLimit: codexUsed(1) },
    ],
  ])("%s", async (_case, options) => {
    const { answered } = setup(options);

    expect((await answered()).ok).toBe(true);
  });

  test("holds the guide in the part that does not change", async () => {
    const { answered, requests } = setup();
    await answered();

    expect(requests[0]?.systemPrompt).toContain("# 入れる");
  });

  test("holds the state, the screen and the question", async () => {
    const { answered, requests } = setup();
    await answered();

    expect(
      [...(requests[0]?.prompt.matchAll(/^<([a-z-]+)-nonce>$/gm) ?? [])].map(
        (match) => match[1],
      ),
    ).toEqual([
      "factory-status",
      "open-work-items",
      "current-screen",
      "question",
    ]);
  });

  test("holds the item that the screen shows", async () => {
    const { answered, requests } = setup();
    await answered({
      ...QUESTION,
      view: { path: `/items/${ITEM_ID}/overview` },
    });

    expect(requests[0]?.prompt).toContain(
      "- 始まらない理由: プロダクトを選んでください",
    );
  });

  test("goes on without an item that is gone", async () => {
    const { answered, requests } = setup();
    await answered({
      ...QUESTION,
      view: { path: `/items/${ITEM_ID.replace("0", "1")}` },
    });

    expect(requests[0]?.prompt).not.toContain("<work-item-");
  });
});

describe("what the screen receives", () => {
  test("is the text without the line of the sources, and the sources", async () => {
    const { answered, events } = setup({
      events: [
        { type: "text", text: "はい。\n\nSOURCES: " },
        { type: "text", text: "guide/setup.md, #9, #10" },
      ],
    });
    await answered();

    expect(events).toEqual([
      { type: "text", text: "はい。" },
      {
        type: "done",
        sources: [
          { type: "doc", page: "setup", heading: null },
          {
            type: "work_item",
            number: 9,
            id: ITEM_ID,
            title: "検索を速くする",
          },
        ],
      },
    ]);
  });

  test("drops the text before a tool", async () => {
    const { answered, events } = setup({
      events: [
        { type: "text", text: "調べます" },
        { type: "tool", tool: "search_docs" },
        { type: "tool", tool: "read_work_item", number: 9 },
        { type: "text", text: "はい" },
      ],
    });
    await answered();

    expect(events).toEqual([
      { type: "text", text: "調べます" },
      { type: "reset" },
      { type: "tool", tool: "search_docs" },
      { type: "tool", tool: "read_work_item", number: 9 },
      { type: "text", text: "はい" },
      { type: "done", sources: [] },
    ]);
  });

  test("drops a part of the mark that was held before a tool", async () => {
    const { answered, events } = setup({
      events: [
        { type: "text", text: "SOUR" },
        { type: "tool", tool: "search_docs" },
        { type: "text", text: "はい" },
      ],
    });
    await answered();

    expect(events).toEqual([
      { type: "tool", tool: "search_docs" },
      { type: "text", text: "はい" },
      { type: "done", sources: [] },
    ]);
  });

  test("is written again when the whole answer is another one", async () => {
    const { answered, events } = setup({
      events: [
        { type: "text", text: "はい。自動" },
        { type: "text", text: "はい。自動進行は" },
        { type: "answer", text: "はい。自動進行は切れています。\nSOURCES: #9" },
      ],
    });
    await answered();

    expect(events.slice(2)).toEqual([
      { type: "reset" },
      { type: "text", text: "はい。自動進行は切れています。" },
      {
        type: "done",
        sources: [
          {
            type: "work_item",
            number: 9,
            id: ITEM_ID,
            title: "検索を速くする",
          },
        ],
      },
    ]);
  });

  test("is not written again when the whole answer is the same", async () => {
    const { answered, events } = setup({
      events: [
        { type: "text", text: "調べます" },
        { type: "tool", tool: "search_docs" },
        { type: "text", text: "はい\nSOURCES:" },
        { type: "text", text: " #1" },
        { type: "answer", text: "はい\nSOURCES: #1" },
      ],
    });
    await answered();

    expect(events.slice(3)).toEqual([
      { type: "text", text: "はい" },
      { type: "done", sources: [] },
    ]);
  });

  test("keeps the text when the whole answer is empty", async () => {
    const { answered, events } = setup({
      events: [
        { type: "text", text: "はい" },
        { type: "answer", text: "" },
      ],
    });
    await answered();

    expect(events).toEqual([
      { type: "text", text: "はい" },
      { type: "done", sources: [] },
    ]);
  });

  test.each([
    ["timed_out", "timed_out"],
    ["budget_exceeded", "budget_exceeded"],
    ["usage_limited", "usage_limited"],
    ["wrong_tools", "failed"],
    ["stopped", "failed"],
    ["error", "failed"],
  ] as const)(
    "is the text so far and why it ended (%s)",
    async (kind, reason) => {
      const { answered, events } = setup({
        events: [{ type: "text", text: "途中\nSOUR" }],
        outcome: { ...COMPLETED, kind },
      });
      await answered();

      expect(events).toEqual([
        { type: "text", text: "途中" },
        { type: "text", text: "\nSOUR" },
        { type: "failed", reason },
      ]);
    },
  );

  test("is a failure when the agent wrote nothing", async () => {
    const { answered, events } = setup();
    await answered();

    expect(events).toEqual([{ type: "failed", reason: "failed" }]);
  });

  test("is a failure when the agent throws", async () => {
    const { answered, events } = setup({ agentThrows: true });
    await answered();

    expect(events).toEqual([{ type: "failed", reason: "failed" }]);
  });
});

describe("what is left after the answer", () => {
  test.each<[string, Setup]>([
    ["the answer", {}],
    ["a failure", { outcome: { ...COMPLETED, kind: "error" } }],
    ["an exception", { agentThrows: true }],
    ["a folder that cannot be removed", { removeThrows: true }],
  ])("is nothing after %s", async (_case, options) => {
    const { answered, left } = setup(options);
    await answered();

    expect(left()).toEqual(NOTHING_LEFT);
  });

  test("is nothing when the folder cannot be made", async () => {
    const { answered, left } = setup({ openThrows: true });
    await answered().catch(() => undefined);

    expect(left()).toEqual(NOTHING_LEFT);
  });

  // 画面は、終わりを受けた直後に、次の質問を送れる。
  test("is nothing when the end is told", async () => {
    const { answered, leftAt } = setup();
    await answered();

    expect(leftAt).toEqual([NOTHING_LEFT]);
  });

  test("counts as work while it answers", async () => {
    const gate = Promise.withResolvers<AssistantOutcome>();
    const { ask, left } = setup({ outcome: gate.promise });
    await ask();
    const during = left();
    gate.resolve(COMPLETED);

    expect(during).toEqual({ folders: 1, working: 1, tokens: 1 });
  });

  test("is the usage limit that the agent reported", async () => {
    const { answered, recorded } = setup({
      outcome: { ...COMPLETED, kind: "usage_limited", rateLimit: REJECTED },
    });
    await answered();

    expect(recorded).toEqual([REJECTED]);
  });
});

describe("the log", () => {
  test("holds only how it ended, the time, the cost and the calls", async () => {
    const { answered, logs } = setup({
      events: [
        { type: "tool", tool: "read_doc" },
        { type: "text", text: "秘密の答え" },
      ],
    });
    await answered();

    expect(logs).toEqual([
      "Assistant finished: outcome=completed duration=0ms costUsd=0.02 toolCalls=1",
    ]);
  });

  test("says that the cost is unknown", async () => {
    const { answered, logs } = setup({
      outcome: { kind: "stopped", costUsd: null, rateLimit: null },
    });
    await answered();

    expect(logs[0]).toContain("costUsd=unknown");
  });

  test.each<[string, Setup, unknown[]]>([
    [
      "an exception",
      { agentThrows: true },
      ["Failed to answer a question", "TypeError"],
    ],
    [
      "a folder that is left",
      { removeThrows: true },
      ["Failed to remove the scratch folder of a question", "TypeError"],
    ],
  ])("names %s without its text", async (_case, options, line) => {
    const { answered, errors } = setup(options);
    await answered();

    expect(errors).toEqual([line]);
  });
});
