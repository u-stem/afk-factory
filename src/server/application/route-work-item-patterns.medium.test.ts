import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { sql } from "drizzle-orm";

import { createReadinessForTest } from "@/server/application/check-work-item-readiness.test-support";
import { createDeleteWorkItem } from "@/server/application/delete-work-item";
import { createHoldWorkItem } from "@/server/application/hold-work-item";
import type {
  AgentOutcome,
  AgentRequest,
  RateLimitInfo,
} from "@/server/application/ports/agent-runner";
import type { LoginStatus } from "@/server/application/ports/factory-status";
import type { NewRun } from "@/server/application/ports/run-repository";
import type {
  WorkItemRepository,
  WorkItemUpdate,
} from "@/server/application/ports/work-item-repository";
import { createReleaseWorkItem } from "@/server/application/release-work-item";
import {
  createRouteWorkItemPatterns,
  type RouteWorkItemPatterns,
} from "@/server/application/route-work-item-patterns";
import { createToollessDepsForTest } from "@/server/application/toolless-judgement.test-support";
import { createUpdateWorkItem } from "@/server/application/update-work-item";
import {
  DEFAULT_FACTORY_SETTINGS,
  type FactorySettings,
} from "@/server/domain/factory-settings";
import { launchChoiceOf } from "@/server/domain/launch-purpose";
import {
  PATTERN_ROUTING_LIMITS,
  type PatternFindings,
  type RoutedPattern,
} from "@/server/domain/pattern-routing";
import type { ProductRunLimits } from "@/server/domain/product-run-limits";
import type { WorkItemSource } from "@/server/domain/work-item";
import { PATTERN_ROUTING_FORMAT } from "@/server/infrastructure/agent/pattern-routing";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import { createSqliteProductRepository } from "@/server/infrastructure/db/sqlite-product-repository";
import { createSqliteRunRepository } from "@/server/infrastructure/db/sqlite-run-repository";
import { createSqliteWorkItemImageRepository } from "@/server/infrastructure/db/sqlite-work-item-image-repository";
import { createSqliteWorkItemRepository } from "@/server/infrastructure/db/sqlite-work-item-repository";
import { openTestDatabase } from "@/server/infrastructure/db/test-database.test-support";
import { systemClock } from "@/server/infrastructure/system-clock";

// 保存先は本物(SQLite)、エージェントとログインは偽である。
// 印を先に書くことと、判断の間に文が変わるか人が選んだときに答えを捨てることは、保存先の条件つきの書き込みで決まるので、本物で確かめる。

const T0 = new Date("2026-12-03T09:00:00.000Z");
const T1 = new Date("2026-12-03T10:00:00.000Z");
const T2 = new Date("2026-12-03T11:00:00.000Z");
const LATER = new Date("2026-12-03T20:00:00.000Z");

const REJECTED: RateLimitInfo = {
  status: "rejected",
  resetsAt: LATER,
  limitType: "five_hour",
  observedAt: new Date("2026-12-03T09:00:00.000Z"),
  windows: [{ key: "five_hour", utilization: 1, resetsAt: LATER }],
};

// 5時間の枠を 80% 使い、解除はまだ先。既定の設定(80%)では、新しく始めない。
const HIGH_USAGE: RateLimitInfo = {
  status: "allowed_warning",
  resetsAt: null,
  limitType: "five_hour",
  observedAt: new Date("2026-12-03T09:00:00.000Z"),
  windows: [{ key: "five_hour", utilization: 0.8, resetsAt: LATER }],
};

const OPEN: PatternFindings = {
  openDecisions: true,
  unclearDoneCondition: false,
  largeChange: false,
  hardToUndo: false,
};
const UNCLEAR: PatternFindings = {
  openDecisions: false,
  unclearDoneCondition: true,
  largeChange: false,
  hardToUndo: false,
};
const CLEAR: PatternFindings = {
  openDecisions: false,
  unclearDoneCondition: false,
  largeChange: false,
  hardToUndo: false,
};
const LARGE: PatternFindings = {
  openDecisions: false,
  unclearDoneCondition: false,
  largeChange: true,
  hardToUndo: false,
};

const REASON = "決めることが残っている";

function completed(
  findings: PatternFindings,
  defectReport = false,
): Extract<AgentOutcome, { readonly kind: "completed" }> {
  return {
    kind: "completed",
    sessionId: "s1",
    totalCostUsd: 0.05,
    resultText: "Done.",
    structuredOutput: { ...findings, defectReport, reason: REASON },
    durationMs: 10,
    rateLimit: null,
  };
}

function failed(kind: "budget_exceeded" | "timed_out" | "error"): AgentOutcome {
  return {
    kind,
    sessionId: null,
    totalCostUsd: null,
    detail: "detail",
    durationMs: 10,
    rateLimit: null,
  };
}

let db: AppDatabase;

beforeEach(() => {
  db = openTestDatabase();
});

afterEach(() => {
  db.$client.close();
});

type Setup = {
  readonly autoRun?: boolean;
  readonly login?: LoginStatus | undefined;
  /** codex で判断する設定で、codex にログインしていない。 */
  readonly codexLoggedOut?: true;
  /** 起こす前の確かめと、起こすときの確かめで、続けて返すログインの状態。使い切ったら最後の値を返す。 */
  readonly logins?: readonly LoginStatus[];
  readonly lastRateLimit?: RateLimitInfo | null;
  /** 何回目のログインの読み出しで、利用の上限の知らせを出すか(1から数える)。 */
  readonly limitAtLogin?: number;
  readonly outcomes?: readonly AgentOutcome[];
  /** 起こされたとき、答えを返す前に動かす。判断の間の変更を起こすために使う。 */
  readonly during?: (request: AgentRequest, index: number) => Promise<void>;
  readonly changed?: string;
  readonly throws?: true;
  readonly markRefused?: true;
  /** タスクを読み直すと、もうない。 */
  readonly vanished?: true;
  /** 選びの書き込みを、保存先が断る。 */
  readonly chooseRefused?: true;
  /** 起こした数がこの数に達した後は、自動進行が切れている。 */
  readonly autoRunOffAfter?: number;
  /** 新しい作業の開始を止めている。起こした数がこの数に達した後は、止めている。省くと、止めていない。 */
  readonly holdAfter?: number;
  /** 拡張のファイルを確かめる間に、新しい作業の開始を止める頼みが来る。印を書いた後、起こす前である。 */
  readonly holdWhileExtensionsCheck?: true;
  /** プロダクトの、実行の上限の上書き。省くと、上書きしない。 */
  readonly runLimits?: ProductRunLimits;
  /** エージェントが動いている間に、止める合図を出す。 */
  readonly abortDuring?: true;
  /** タスクを読むと投げる。 */
  readonly readThrows?: true;
  /** この回数目のログインの読み出しで投げる(1から数える)。 */
  readonly loginThrowsAt?: number;
};

// 保存先のタスクを、着手の候補として足す。プロダクト `web` のリポジトリは1つなので、リポジトリが決まる。
function addItem(
  repository: WorkItemRepository,
  id: string,
  overrides: Partial<Parameters<WorkItemRepository["add"]>[0]> = {},
) {
  repository.add({
    id,
    title: `Title of ${id}`,
    kind: "feature",
    description: `Body of ${id}`,
    productId: "web",
    repository: null,
    source: "github_issue",
    status: "todo",
    causedBy: null,
    pattern: null,
    createdAt: T0,
    updatedAt: T0,
    ...overrides,
  });
}

function world(options: Setup = {}) {
  const repository = createSqliteWorkItemRepository(db);
  const runs = createSqliteRunRepository(db);
  createSqliteProductRepository(db, { clock: systemClock, entry: "api" }).add({
    id: "web",
    name: "Web",
    createdAt: T0,
    updatedAt: T0,
  });
  const controller = new AbortController();
  const calls: {
    requests: AgentRequest[];
    logs: string[];
    errors: string[];
    settled: number;
    logins: number;
  } = { requests: [], logs: [], errors: [], settled: 0, logins: 0 };
  let rateLimit: RateLimitInfo | null = options.lastRateLimit ?? null;
  let holdBegan = false;
  const workItems: WorkItemRepository = {
    ...repository,
    ...(options.markRefused === true ? { markPatternJudged: () => false } : {}),
    ...(options.vanished === true ? { findById: () => undefined } : {}),
    ...(options.readThrows === true
      ? {
          findById: () => {
            throw new Error("the read broke");
          },
        }
      : {}),
    ...(options.chooseRefused === true
      ? { chooseRoutedPattern: () => false }
      : {}),
  };
  const deps = {
    ...createToollessDepsForTest({
      status: {
        login: async () => {
          calls.logins += 1;
          if (calls.logins === options.loginThrowsAt) {
            throw new Error("the login read broke");
          }
          if (calls.logins === options.limitAtLogin) rateLimit = REJECTED;
          if (options.logins !== undefined) {
            return options.logins[
              Math.min(calls.logins, options.logins.length) - 1
            ];
          }
          return "login" in options
            ? options.login
            : { loggedIn: true, expiresAt: null };
        },
        lastRateLimit: () =>
          rateLimit === null ? null : { info: rateLimit, recordedAt: T0 },
        recordRateLimit: () => {},
      },
      runs,
      workItems,
      settings: {
        get: (): FactorySettings => ({
          ...DEFAULT_FACTORY_SETTINGS,
          autoRun:
            calls.requests.length >= (options.autoRunOffAfter ?? Infinity)
              ? false
              : (options.autoRun ?? true),
          ...(options.codexLoggedOut ? { readinessModel: "gpt-6-luna" } : {}),
        }),
      },
      codexLogin: {
        check: async () =>
          options.codexLoggedOut ? "logged_out" : "logged_in",
      },
      clock: { now: () => T2 },
      hold: {
        active: () =>
          holdBegan || calls.requests.length >= (options.holdAfter ?? Infinity),
      },
      agent: {
        run: async (request) => {
          const index = calls.requests.length;
          calls.requests.push(request);
          if (options.abortDuring === true) controller.abort();
          if (options.throws === true) throw new Error("the runner broke");
          await options.during?.(request, index);
          return options.outcomes?.[index] ?? completed(OPEN);
        },
      },
      extensions: {
        writeBundled: async (dir) => ({
          dir: `${dir}/ext`,
          expected: {
            tools: [],
            disallowedTools: [],
            mcpServers: [],
            pluginName: "afk",
            skills: [],
            agents: [],
            permissionMode: "bypassPermissions",
          },
          record: [],
          findChange: async () => {
            if (options.holdWhileExtensionsCheck === true) holdBegan = true;
            return options.changed;
          },
        }),
      },
      logError: (message) => {
        calls.errors.push(message);
      },
    }),
    workItems,
    images: createSqliteWorkItemImageRepository(db),
    runs,
    products: {
      list: () => [{ id: "web", name: "Web", repositories: ["acme/web"] }],
      findRunLimits: () => options.runLimits,
    },
    format: PATTERN_ROUTING_FORMAT,
    ids: { generate: () => "n0nce" },
    log: (line: string) => {
      calls.logs.push(line);
    },
    onSettled: () => {
      calls.settled += 1;
    },
  };
  const router: RouteWorkItemPatterns = createRouteWorkItemPatterns(deps);
  const round = () => router.round(controller.signal);
  return { repository, runs, router, round, calls, deps };
}

// タスクの、パターンの判断に関わる列。
function judgementOf(repository: WorkItemRepository, id: string) {
  const item = repository.findById(id);
  return {
    pattern: item?.pattern ?? null,
    chosenBy: item?.patternChosenBy ?? null,
    reason: item?.patternReason ?? null,
    judged: item?.patternJudgedAt ?? null,
  };
}

// タスクを、更新日時を進めずに書き換える以外の変更として、文を直す。
function editText(repository: WorkItemRepository, id: string) {
  const item = repository.findById(id);
  if (item === undefined) throw new Error("no item");
  repository.update(id, {
    title: item.title,
    kind: item.kind,
    description: `${item.description} (edited)`,
    productId: item.productId,
    repository: item.repository,
    causedBy: null,
    pattern: null,
    patternChosenBy: null,
    patternReason: null,
    patternHardToUndo: null,
    patternJudgedAt: item.patternJudgedAt ?? null,
    startAfter: null,
    recording: false,
    updatedAt: T1,
  } satisfies WorkItemUpdate);
}

// 人がパターンを選んだ。人の選びは、更新日時を進めるかによらず、ファクトリーの選びに勝つ。
function chooseByHuman(repository: WorkItemRepository, id: string) {
  const item = repository.findById(id);
  if (item === undefined) throw new Error("no item");
  repository.update(id, {
    title: item.title,
    kind: item.kind,
    description: item.description,
    productId: item.productId,
    repository: item.repository,
    causedBy: null,
    pattern: "design_first",
    patternChosenBy: "human",
    patternReason: null,
    patternHardToUndo: null,
    patternJudgedAt: null,
    startAfter: null,
    recording: false,
    updatedAt: item.updatedAt,
  } satisfies WorkItemUpdate);
}

function titleOf(request: AgentRequest | undefined): string {
  return /Title of [a-z0-9-]+/.exec(request?.prompt ?? "")?.[0] ?? "";
}

describe("the conditions of a round", () => {
  test("tells the agent how many images the item has, with the ones that were not taken in", async () => {
    const { repository, round, calls } = world();
    addItem(repository, "item-a");
    db.run(
      sql`INSERT INTO work_item_images (id, work_item_id, position, media_type, byte_size, data, created_at) VALUES ('image-a', 'item-a', 0, 'image/png', 1, x'01', 0)`,
    );
    db.run(
      sql`INSERT INTO work_item_image_failures (work_item_id, reason, count) VALUES ('item-a', 'too_large', 2)`,
    );

    await round();

    expect(calls.requests[0]?.prompt).toContain("画像が3枚付いています");
  });

  test("does not launch the agent while auto-run is off", async () => {
    const { repository, round, calls } = world({ autoRun: false });
    addItem(repository, "item-a");

    await round();

    expect(calls.requests.length).toBe(0);
  });

  test("writes no mark while auto-run is off", async () => {
    const { repository, round } = world({ autoRun: false });
    addItem(repository, "item-a");

    await round();

    expect(judgementOf(repository, "item-a").judged).toBeNull();
  });

  test("does not launch the agent while the factory holds new work", async () => {
    const { repository, round, calls } = world({ holdAfter: 0 });
    addItem(repository, "item-a");

    await round();

    expect(calls.requests.length).toBe(0);
  });

  test("writes no mark while the factory holds new work", async () => {
    const { repository, round } = world({ holdAfter: 0 });
    addItem(repository, "item-a");

    await round();

    expect(judgementOf(repository, "item-a").judged).toBeNull();
  });

  test("reads no login while the factory holds new work", async () => {
    const { repository, round, calls } = world({ holdAfter: 0 });
    addItem(repository, "item-a");

    await round();

    expect(calls.logins).toBe(0);
  });

  test("does not launch the agent when the hold begins while the extensions are checked", async () => {
    const { repository, round, calls } = world({
      holdWhileExtensionsCheck: true,
    });
    addItem(repository, "item-a");

    await round();

    expect(calls.requests.length).toBe(0);
  });

  test("clears the mark when the hold begins while the extensions are checked", async () => {
    const { repository, round } = world({ holdWhileExtensionsCheck: true });
    addItem(repository, "item-a");

    await round();

    expect(judgementOf(repository, "item-a").judged).toBeNull();
  });

  test("does not launch the agent when not logged in", async () => {
    const { repository, round, calls } = world({
      login: { loggedIn: false, expiresAt: null },
    });
    addItem(repository, "item-a");

    await round();

    expect(calls.requests.length).toBe(0);
  });

  // 断られた判断の診断を、回のたびにログへ書かないため。
  test("asks nothing when codex is not logged in", async () => {
    const { repository, round, calls } = world({ codexLoggedOut: true });
    addItem(repository, "item-a");

    await round();

    expect(calls.logs).toEqual([]);
  });

  test("writes no mark when not logged in", async () => {
    const { repository, round } = world({
      login: { loggedIn: false, expiresAt: null },
    });
    addItem(repository, "item-a");

    await round();

    expect(judgementOf(repository, "item-a").judged).toBeNull();
  });

  test("writes no mark when the login cannot be read", async () => {
    const { repository, round } = world({ login: undefined });
    addItem(repository, "item-a");

    await round();

    expect(judgementOf(repository, "item-a").judged).toBeNull();
  });

  test("writes no mark while the usage limit is reached", async () => {
    const { repository, round } = world({ lastRateLimit: REJECTED });
    addItem(repository, "item-a");

    await round();

    expect(judgementOf(repository, "item-a").judged).toBeNull();
  });

  test("writes no mark while the usage is over the threshold", async () => {
    const { repository, round } = world({ lastRateLimit: HIGH_USAGE });
    addItem(repository, "item-a");

    await round();

    expect(judgementOf(repository, "item-a").judged).toBeNull();
  });

  test("does not read the login when no item awaits the judgement", async () => {
    const { repository, round, calls } = world();
    addItem(repository, "item-a", { source: "improvement" });

    await round();

    expect(calls.logins).toBe(0);
  });

  test("leaves no mark when the login is refused after the check before the launch", async () => {
    const { repository, round } = world({
      logins: [
        { loggedIn: true, expiresAt: null },
        { loggedIn: false, expiresAt: null },
      ],
    });
    addItem(repository, "item-a");

    await round();

    expect(judgementOf(repository, "item-a").judged).toBeNull();
  });

  test("leaves no mark when the usage limit shows up after the check before the launch", async () => {
    const { repository, round, calls } = world({ limitAtLogin: 2 });
    addItem(repository, "item-a");

    await round();

    expect([
      judgementOf(repository, "item-a").judged,
      calls.requests.length,
    ]).toEqual([null, 0]);
  });

  test("does not ask the start round to hurry when the judgement was refused", async () => {
    const { repository, round, calls } = world({
      logins: [
        { loggedIn: true, expiresAt: null },
        { loggedIn: false, expiresAt: null },
      ],
    });
    addItem(repository, "item-a");

    await round();

    expect(calls.settled).toBe(0);
  });

  test("stops the round after a refusal and leaves the later items unmarked", async () => {
    const { repository, round } = world({
      logins: [
        { loggedIn: true, expiresAt: null },
        { loggedIn: false, expiresAt: null },
      ],
    });
    addItem(repository, "item-a");
    addItem(repository, "item-b");

    await round();

    expect(judgementOf(repository, "item-b").judged).toBeNull();
  });

  test("launches nothing when the signal is already out", async () => {
    const { repository, router, calls } = world();
    addItem(repository, "item-a");
    const controller = new AbortController();
    controller.abort();

    await router.round(controller.signal);

    expect(calls.requests.length).toBe(0);
  });
});

describe("the items that a round judges", () => {
  test.each<WorkItemSource>(["ui", "mcp", "cli"])(
    "judges an item from %s once",
    async (source) => {
      const { repository, round, calls } = world();
      addItem(repository, "item-a", { source });

      await round();
      await round();

      expect(calls.requests.length).toBe(1);
    },
  );

  test("routes a large change from the CLI to the requirements and the design", async () => {
    const { repository, round } = world({
      outcomes: [completed({ ...CLEAR, largeChange: true })],
    });
    addItem(repository, "item-a", { source: "cli" });

    await round();

    expect(judgementOf(repository, "item-a").pattern).toBe(
      "requirements_design_first",
    );
  });

  test.each<WorkItemSource>(["improvement", "audit"])(
    "never judges an item from %s",
    async (source) => {
      const { repository, round, calls } = world();
      addItem(repository, "item-a", { source });

      await round();

      expect(calls.requests.length).toBe(0);
    },
  );

  test("does not judge an item whose repository is not decided", async () => {
    const { repository, round, calls } = world();
    addItem(repository, "item-a", { productId: null });

    await round();

    expect(calls.requests.length).toBe(0);
  });

  test("does not judge an item that is not waiting", async () => {
    const { repository, round, calls } = world();
    addItem(repository, "item-a", { status: "on_hold" });

    await round();

    expect(calls.requests.length).toBe(0);
  });

  test("does not judge an item that a human chose a pattern for", async () => {
    const { repository, round, calls } = world();
    addItem(repository, "item-a", {
      pattern: "design_first",
      patternChosenBy: "human",
    });

    await round();

    expect(calls.requests.length).toBe(0);
  });

  test("judges the items in the order of the list", async () => {
    const { repository, round, calls } = world();
    addItem(repository, "item-a");
    addItem(repository, "item-b");
    addItem(repository, "item-c");
    repository.move("item-c", null);

    await round();

    expect(calls.requests.map(titleOf)).toEqual([
      "Title of item-c",
      "Title of item-a",
      "Title of item-b",
    ]);
  });

  test("judges an item that was already attempted again after its text changed", async () => {
    const { repository, round, calls } = world();
    addItem(repository, "item-a");
    repository.markPatternJudged("item-a", T0);
    editText(repository, "item-a");

    await round();

    expect(calls.requests.length).toBe(1);
  });

  test("does not judge an item that was attempted for this text", async () => {
    const { repository, round, calls } = world();
    addItem(repository, "item-a");
    repository.markPatternJudged("item-a", T0);

    await round();

    expect(calls.requests.length).toBe(0);
  });

  test("hands over the title and the description and no product", async () => {
    const { repository, round, calls } = world();
    addItem(repository, "item-a");

    await round();

    expect(calls.requests[0]?.prompt).toContain("Body of item-a");
  });

  test("launches with no tool and no saved session", async () => {
    const { repository, round, calls } = world();
    addItem(repository, "item-a");

    await round();

    expect(calls.requests[0]).toMatchObject({
      persistSession: false,
      expected: { tools: [], mcpServers: [] },
    });
  });

  test("launches within the limits of the judgement", async () => {
    const { repository, round, calls } = world();
    addItem(repository, "item-a");

    await round();

    expect(calls.requests[0]).toMatchObject({
      budgetUsd: PATTERN_ROUTING_LIMITS.budgetUsd,
      timeoutMs: PATTERN_ROUTING_LIMITS.timeoutMs,
    });
  });

  test("chooses the model by the purpose of the readiness check", async () => {
    const { repository, round, calls } = world();
    addItem(repository, "item-a");

    await round();

    expect(calls.requests[0]?.model).toBe(
      launchChoiceOf(DEFAULT_FACTORY_SETTINGS, "readiness").model,
    );
  });
});

describe("the verdict", () => {
  test.each<[string, PatternFindings, RoutedPattern | null]>([
    ["an open decision", OPEN, "requirements_first"],
    ["an unclear done condition", UNCLEAR, "requirements_first"],
    ["neither finding", CLEAR, null],
    [
      "a change that is hard to undo",
      { ...CLEAR, hardToUndo: true },
      "design_first",
    ],
    ["a large change", LARGE, "requirements_design_first"],
    [
      "a large change that also leaves a decision open",
      { ...LARGE, openDecisions: true },
      "requirements_design_first",
    ],
  ])("chooses the pattern for %s", async (_case, findings, pattern) => {
    const { repository, round } = world({ outcomes: [completed(findings)] });
    addItem(repository, "item-a");

    await round();

    expect(judgementOf(repository, "item-a").pattern).toBe(pattern);
  });

  test.each([true, false])(
    "records whether the change is hard to undo (%p)",
    async (hardToUndo) => {
      const { repository, round } = world({
        outcomes: [completed({ ...CLEAR, hardToUndo })],
      });
      addItem(repository, "item-a");

      await round();

      expect(repository.findById("item-a")?.patternHardToUndo).toBe(hardToUndo);
    },
  );

  // 予備(1米ドル、10分)を払えない上限のタスクには、要件と設計の流れを選ばない。
  test.each<[string, ProductRunLimits]>([
    ["budget", { budgetUsd: 1, timeLimitMinutes: null }],
    ["time limit", { budgetUsd: null, timeLimitMinutes: 10 }],
  ])(
    "does not choose the design for a large change when the %s of the product cannot pay for it",
    async (_limit, runLimits) => {
      const { repository, round } = world({
        outcomes: [completed(LARGE)],
        runLimits,
      });
      addItem(repository, "item-a");

      await round();

      expect(judgementOf(repository, "item-a").pattern).toBeNull();
    },
  );

  test("makes the item a bug when the text reports a defect", async () => {
    const { repository, round } = world({ outcomes: [completed(CLEAR, true)] });
    addItem(repository, "item-a");

    await round();

    expect(repository.findById("item-a")?.kind).toBe("bug");
  });

  test("leaves the kind of an item that did not come from an Issue", async () => {
    const { repository, round } = world({ outcomes: [completed(CLEAR, true)] });
    addItem(repository, "item-a", { source: "cli" });

    await round();

    expect(repository.findById("item-a")?.kind).toBe("feature");
  });

  test("leaves the kind of an item that a human updated", async () => {
    const { repository, round } = world({ outcomes: [completed(CLEAR, true)] });
    addItem(repository, "item-a", {
      updatedAt: new Date(T0.getTime() + 1),
    });

    await round();

    expect(repository.findById("item-a")?.kind).toBe("feature");
  });

  test("records the factory as the chooser", async () => {
    const { repository, round } = world({ outcomes: [completed(CLEAR)] });
    addItem(repository, "item-a");

    await round();

    expect(judgementOf(repository, "item-a").chosenBy).toBe("factory");
  });

  test("stores the reason of the agent", async () => {
    const { repository, round } = world({ outcomes: [completed(OPEN)] });
    addItem(repository, "item-a");

    await round();

    expect(judgementOf(repository, "item-a").reason).toBe(REASON);
  });

  test("writes the mark for the text that was judged", async () => {
    const { repository, round } = world({ outcomes: [completed(OPEN)] });
    addItem(repository, "item-a");

    await round();

    expect(judgementOf(repository, "item-a").judged).toEqual(T0);
  });

  test("stops waiting for the judgement once the factory chose", async () => {
    const { repository, round } = world({ outcomes: [completed(OPEN)] });
    addItem(repository, "item-a");

    await round();

    expect(
      repository
        .listStartCandidates()
        .map((item) => item.awaitsPatternJudgement),
    ).toEqual([false]);
  });

  test("asks the start round to hurry after a verdict", async () => {
    const { repository, round, calls } = world({ outcomes: [completed(OPEN)] });
    addItem(repository, "item-a");

    await round();

    expect(calls.settled).toBe(1);
  });

  test("does not touch the update time of the item", async () => {
    const { repository, round } = world({ outcomes: [completed(OPEN)] });
    addItem(repository, "item-a");

    await round();

    expect(repository.findById("item-a")?.updatedAt).toEqual(T0);
  });
});

describe("a judgement that does not give a verdict", () => {
  test.each<[string, Setup]>([
    ["a timeout", { outcomes: [failed("timed_out")] }],
    ["the budget", { outcomes: [failed("budget_exceeded")] }],
    ["an agent error", { outcomes: [failed("error")] }],
    [
      "an answer that cannot be read",
      {
        outcomes: [
          { ...completed(OPEN), structuredOutput: { openDecisions: "yes" } },
        ],
      },
    ],
    [
      "an extension mismatch",
      {
        outcomes: [
          {
            kind: "extension_mismatch",
            sessionId: null,
            mismatches: ["unexpected tool: Bash"],
            durationMs: 1,
          },
        ],
      },
    ],
    ["a changed extension", { changed: "settings.json" }],
  ])("leaves the item marked and unchosen after %s", async (_case, setup) => {
    const { repository, round } = world(setup);
    addItem(repository, "item-a");

    await round();

    expect(judgementOf(repository, "item-a")).toEqual({
      pattern: null,
      chosenBy: null,
      reason: null,
      judged: T0,
    });
  });

  test("lets the item start with the default pattern afterwards", async () => {
    const { repository, round } = world({ outcomes: [failed("timed_out")] });
    addItem(repository, "item-a");

    await round();

    expect(
      repository
        .listStartCandidates()
        .map((item) => item.awaitsPatternJudgement),
    ).toEqual([false]);
  });

  test("asks the start round to hurry after a failure", async () => {
    const { repository, round, calls } = world({
      outcomes: [failed("error")],
    });
    addItem(repository, "item-a");

    await round();

    expect(calls.settled).toBe(1);
  });

  test("does not judge the item again in the next round", async () => {
    const { repository, round, calls } = world({
      outcomes: [failed("error")],
    });
    addItem(repository, "item-a");

    await round();
    await round();

    expect(calls.requests.length).toBe(1);
  });

  test("marks the item and goes on to the next one when the runner throws", async () => {
    const { repository, round, calls } = world({ throws: true });
    addItem(repository, "item-a");
    addItem(repository, "item-b");

    await round();

    expect([
      judgementOf(repository, "item-a").judged,
      judgementOf(repository, "item-b").judged,
      calls.requests.length,
    ]).toEqual([T0, T0, 2]);
  });

  test("logs the error that the runner threw", async () => {
    const { repository, round, calls } = world({ throws: true });
    addItem(repository, "item-a");

    await round();

    expect(calls.errors).toEqual([
      "Failed to judge the pattern of a work item",
    ]);
  });

  test("skips an item whose mark was refused and does not launch the agent", async () => {
    const { repository, round, calls } = world({ markRefused: true });
    addItem(repository, "item-a");

    await round();

    expect([calls.requests.length, calls.settled]).toEqual([0, 0]);
  });

  test("goes on to the next item after one whose mark was refused", async () => {
    const { repository, round, calls } = world({ markRefused: true });
    addItem(repository, "item-a");
    addItem(repository, "item-b");

    await round();

    expect(calls.logs.length).toBe(2);
  });
});

// 利用の上限は、エージェントが知らせた。起こす前の確かめを通った後なので、印を書いた後に当たる。
const USAGE_LIMITED_AFTER_LAUNCH: AgentOutcome = {
  kind: "usage_limited",
  sessionId: null,
  totalCostUsd: null,
  detail: "limit",
  durationMs: 1,
  rateLimit: REJECTED,
};

describe("a judgement that stops before an answer, so that it is not given up", () => {
  test("clears the mark when the agent reports the usage limit", async () => {
    const { repository, round } = world({
      outcomes: [USAGE_LIMITED_AFTER_LAUNCH],
    });
    addItem(repository, "item-a");

    await round();

    expect(judgementOf(repository, "item-a").judged).toBeNull();
  });

  test("lets the item be judged again after the usage limit", async () => {
    const { repository, round } = world({
      outcomes: [USAGE_LIMITED_AFTER_LAUNCH],
    });
    addItem(repository, "item-a");

    await round();

    expect(
      repository
        .listStartCandidates()
        .map((candidate) => candidate.awaitsPatternJudgement),
    ).toEqual([true]);
  });

  test("does not ask the start round to hurry after the usage limit", async () => {
    const { repository, round, calls } = world({
      outcomes: [USAGE_LIMITED_AFTER_LAUNCH],
    });
    addItem(repository, "item-a");

    await round();

    expect(calls.settled).toBe(0);
  });

  test("stops the round after the usage limit", async () => {
    const { repository, round, calls } = world({
      outcomes: [USAGE_LIMITED_AFTER_LAUNCH],
    });
    addItem(repository, "item-a");
    addItem(repository, "item-b");

    await round();

    expect(calls.requests.length).toBe(1);
  });

  test("clears the mark when the signal came out while the agent ran and no answer came", async () => {
    const { repository, round } = world({
      abortDuring: true,
      outcomes: [failed("error")],
    });
    addItem(repository, "item-a");

    await round();

    expect(judgementOf(repository, "item-a").judged).toBeNull();
  });

  test("does not ask the start round to hurry when the signal stopped the judgement", async () => {
    const { repository, round, calls } = world({
      abortDuring: true,
      outcomes: [failed("error")],
    });
    addItem(repository, "item-a");

    await round();

    expect(calls.settled).toBe(0);
  });

  test("clears the mark when the runner threw after the signal came out", async () => {
    const { repository, round } = world({ abortDuring: true, throws: true });
    addItem(repository, "item-a");

    await round();

    expect(judgementOf(repository, "item-a").judged).toBeNull();
  });

  test("does not ask the start round to hurry when the runner threw after the signal came out", async () => {
    const { repository, round, calls } = world({
      abortDuring: true,
      throws: true,
    });
    addItem(repository, "item-a");

    await round();

    expect(calls.settled).toBe(0);
  });

  test("logs the error that the runner threw after the signal came out", async () => {
    const { repository, round, calls } = world({
      abortDuring: true,
      throws: true,
    });
    addItem(repository, "item-a");

    await round();

    expect(calls.errors).toEqual([
      "Failed to judge the pattern of a work item",
    ]);
  });

  test("keeps the mark of a failure when the signal is not out", async () => {
    const { repository, round } = world({ outcomes: [failed("error")] });
    addItem(repository, "item-a");

    await round();

    expect(judgementOf(repository, "item-a").judged).toEqual(T0);
  });

  test("still writes the verdict of an answer that arrived when the signal came out", async () => {
    const { repository, round } = world({
      abortDuring: true,
      outcomes: [completed(OPEN)],
    });
    addItem(repository, "item-a");

    await round();

    expect(judgementOf(repository, "item-a").pattern).toBe(
      "requirements_first",
    );
  });
});

describe("a round that the situation changes", () => {
  test("stops before the next item when auto-run is switched off meanwhile", async () => {
    const { repository, round, calls } = world({ autoRunOffAfter: 1 });
    addItem(repository, "item-a");
    addItem(repository, "item-b");

    await round();

    expect(calls.requests.length).toBe(1);
  });

  test("stops before the next item when the factory starts to hold new work meanwhile", async () => {
    const { repository, round, calls } = world({ holdAfter: 1 });
    addItem(repository, "item-a");
    addItem(repository, "item-b");

    await round();

    expect(calls.requests.length).toBe(1);
  });

  test("logs the error when the read of an item threw", async () => {
    const { repository, round, calls } = world({ readThrows: true });
    addItem(repository, "item-a");

    await round();

    expect(calls.errors).toEqual([
      "Failed to judge the pattern of a work item",
    ]);
  });

  test("leaves no mark when the launch threw before the mark was written", async () => {
    const { repository, round } = world({ loginThrowsAt: 2 });
    addItem(repository, "item-a");

    await round();

    expect(judgementOf(repository, "item-a").judged).toBeNull();
  });

  test("skips an item that cannot be read again", async () => {
    const { repository, round, calls } = world({ vanished: true });
    addItem(repository, "item-a");

    await round();

    expect([calls.requests.length, calls.settled]).toEqual([0, 0]);
  });
});

describe("a change during the judgement", () => {
  test("drops the verdict when the text was edited", async () => {
    const { repository, round } = world({
      outcomes: [completed(OPEN)],
      during: async () => {
        editText(repository, "item-a");
      },
    });
    addItem(repository, "item-a");

    await round();

    expect(judgementOf(repository, "item-a").chosenBy).toBeNull();
  });

  test("keeps the pattern empty when the text was edited", async () => {
    const { repository, round } = world({
      outcomes: [completed(OPEN)],
      during: async () => {
        editText(repository, "item-a");
      },
    });
    addItem(repository, "item-a");

    await round();

    expect(judgementOf(repository, "item-a").pattern).toBeNull();
  });

  test("judges the edited text in the next round", async () => {
    const { repository, round, calls } = world({
      outcomes: [completed(OPEN), completed(CLEAR)],
      during: async (_request, index) => {
        if (index === 0) editText(repository, "item-a");
      },
    });
    addItem(repository, "item-a");

    await round();
    await round();

    expect(calls.requests.length).toBe(2);
  });

  test("drops the verdict when a human chose a pattern", async () => {
    const { repository, round } = world({
      outcomes: [completed(OPEN)],
      during: async () => {
        chooseByHuman(repository, "item-a");
      },
    });
    addItem(repository, "item-a");

    await round();

    expect(judgementOf(repository, "item-a")).toMatchObject({
      pattern: "design_first",
      chosenBy: "human",
    });
  });

  test("keeps no reason of the agent when a human chose a pattern", async () => {
    const { repository, round } = world({
      outcomes: [completed(OPEN)],
      during: async () => {
        chooseByHuman(repository, "item-a");
      },
    });
    addItem(repository, "item-a");

    await round();

    expect(judgementOf(repository, "item-a").reason).toBeNull();
  });

  test("drops the verdict when the item started meanwhile", async () => {
    const { repository, round } = world({
      outcomes: [completed(OPEN)],
      during: async () => {
        repository.setStatus("item-a", "todo", "running", {
          at: T1,
          actor: "factory",
          reason: "start",
          runId: null,
        });
      },
    });
    addItem(repository, "item-a");

    await round();

    expect(judgementOf(repository, "item-a").chosenBy).toBeNull();
  });
});

type Changes = {
  readonly title?: string;
  readonly description?: string;
  readonly startAfter?: Date;
};

// 本物の更新のユースケースで、入口からの更新を起こす。
function editThrough(
  entry: "human" | "mcp",
  repository: WorkItemRepository,
  changes: Changes,
  at: Date,
) {
  const update = createUpdateWorkItem({
    repository,
    products: { findById: () => undefined },
    pullRequests: {
      findByWorkItem: () => undefined,
      pullRequestCancelReason: () => null,
    },
    runs: { listByWorkItem: () => [] },
    inputRequests: { findOpen: () => undefined },
    clock: { now: () => at },
  });
  expect(update("item-a", changes, entry)).toEqual({ ok: true });
}

// つないだモデルの更新。
function editThroughMcp(
  repository: WorkItemRepository,
  changes: Changes,
  at = T1,
) {
  editThrough("mcp", repository, changes, at);
}

describe("an update through MCP during the judgement", () => {
  function judgedWhileEdited(
    source: WorkItemSource,
    outcomes: readonly AgentOutcome[],
    changes: Changes = { description: "Rewritten" },
  ) {
    const made = world({
      outcomes,
      during: async (_request, index) => {
        if (index === 0) editThroughMcp(made.repository, changes);
      },
    });
    addItem(made.repository, "item-a", { source });
    return made;
  }

  test.each(["mcp", "cli", "ui"] as const)(
    "keeps the verdict of the item from %s",
    async (source) => {
      const { repository, round } = judgedWhileEdited(source, [
        completed(LARGE),
      ]);

      await round();

      expect(judgementOf(repository, "item-a")).toMatchObject({
        pattern: "requirements_design_first",
        chosenBy: "factory",
      });
    },
  );

  test("launches no second agent for the rewritten text", async () => {
    const { round, calls } = judgedWhileEdited("mcp", [completed(LARGE)]);

    await round();
    await round();

    expect(calls.requests).toHaveLength(1);
  });

  test("launches no second agent after a failure", async () => {
    const { round, calls } = judgedWhileEdited("mcp", [failed("timed_out")]);

    await round();
    await round();

    expect(calls.requests).toHaveLength(1);
  });

  test("clears the moved mark when the agent reports the usage limit", async () => {
    const { repository, round } = judgedWhileEdited("mcp", [
      USAGE_LIMITED_AFTER_LAUNCH,
    ]);

    await round();

    expect(judgementOf(repository, "item-a").judged).toBeNull();
  });

  test("drops the verdict of an Issue item", async () => {
    const { repository, round } = judgedWhileEdited("github_issue", [
      completed(LARGE),
    ]);

    await round();

    expect(judgementOf(repository, "item-a").chosenBy).toBeNull();
  });

  test("drops the verdict of an Issue item when only the title changed", async () => {
    const { repository, round } = judgedWhileEdited(
      "github_issue",
      [completed(LARGE)],
      { title: "Rewritten" },
    );

    await round();

    expect(judgementOf(repository, "item-a").chosenBy).toBeNull();
  });

  test("drops the verdict when a human edited the text of an MCP item", async () => {
    const { repository, round } = world({
      outcomes: [completed(LARGE)],
      during: async () => {
        editText(repository, "item-a");
      },
    });
    addItem(repository, "item-a", { source: "mcp" });

    await round();

    expect(judgementOf(repository, "item-a").chosenBy).toBeNull();
  });
});

describe.each(["github_issue", "mcp"] as const)(
  "an item from %s that is held, rewritten through MCP and released",
  (source) => {
    // 保留、MCP の変更、解除を、文と時刻を変えながら繰り返し、そのたびに判断の回を流す。
    async function repeat({ repository, round }: ReturnType<typeof world>) {
      for (const [index, at] of [T1, T2, LATER].entries()) {
        const deps = { workItems: repository, clock: { now: () => at } };
        expect(createHoldWorkItem(deps)("item-a")).toEqual({ ok: true });
        editThroughMcp(repository, { description: `Rewritten ${index}` }, at);
        expect(createReleaseWorkItem(deps)("item-a")).toEqual({ ok: true });
        await round();
      }
    }

    // 選びが残らない失敗で確かめる。選びがあると、印によらず判断されないため。
    test("is judged only once, however often that is repeated", async () => {
      const made = world({ outcomes: [failed("timed_out")] });
      addItem(made.repository, "item-a", { source });

      await made.round();
      await repeat(made);

      expect(made.calls.requests).toHaveLength(1);
    });

    // 判断する前の更新は、印を書かない。解除の後に、最初の1回の判断を受ける。
    test("is judged only once when it was not judged before the hold", async () => {
      const made = world({ outcomes: [failed("timed_out")] });
      addItem(made.repository, "item-a", { source });

      await repeat(made);

      expect(made.calls.requests).toHaveLength(1);
    });

    // 人が文を直した後の判断し直しは、つないだモデルの更新では消えない。
    test("is judged once more when a human edited the text before the MCP update", async () => {
      const made = world({
        outcomes: [failed("timed_out"), failed("timed_out")],
      });
      const { repository, round, calls } = made;
      addItem(repository, "item-a", { source });
      await round();

      const deps = { workItems: repository, clock: { now: () => T1 } };
      expect(createHoldWorkItem(deps)("item-a")).toEqual({ ok: true });
      editThrough("human", repository, { description: "Edited" }, T1);
      editThroughMcp(repository, { startAfter: LATER }, T2);
      expect(createReleaseWorkItem(deps)("item-a")).toEqual({ ok: true });
      await round();
      await round();

      expect(calls.requests).toHaveLength(2);
    });
  },
);

describe("an item deleted after the judgement", () => {
  test("is not judged again when it is restored", async () => {
    const { repository, router, round, calls } = world({
      outcomes: [failed("timed_out")],
    });
    addItem(repository, "item-a");
    const deleteWorkItem = createDeleteWorkItem({
      repository,
      patternJudging: router,
      clock: { now: () => T1 },
    });

    await round();
    expect(deleteWorkItem("item-a")).toEqual({ ok: true });
    expect(repository.restore("item-a", T2)).toBe(true);
    await round();

    expect(calls.requests).toHaveLength(1);
  });
});

describe("an item deleted during the judgement", () => {
  test("drops the verdict without an error", async () => {
    const { repository, round, calls } = world({
      outcomes: [completed(LARGE)],
      during: async () => {
        repository.markDeleted("item-a", T1);
      },
    });
    addItem(repository, "item-a", { source: "mcp" });

    await round();
    repository.restore("item-a", T2);

    expect(calls.errors).toEqual([]);
    expect(judgementOf(repository, "item-a").chosenBy).toBeNull();
  });
});

// 判断の途中に割り込める操作ごとに、答えが残るか、判断し直されるかを確かめる。
// 保留、保留の解除、開始日時の変更、削除は、本物のユースケースで起こす。
// 並べ替え、中止、やり直し、復元は、保存先を直に呼び、ユースケースが頼むのと同じ書き込みで起こす。
describe.each(["github_issue", "cli"] as const)(
  "an operation during the judgement of an item from %s",
  (source) => {
    type World = ReturnType<typeof world>;
    const clock = { now: () => T1 };

    // 1回目の判断の途中で `operate` を起こす。
    function interrupted(
      operate: (made: World) => void,
      outcomes: readonly AgentOutcome[],
    ) {
      const made: World = world({
        outcomes,
        during: async (_request, index) => {
          if (index === 0) operate(made);
        },
      });
      addItem(made.repository, "item-a", { source });
      return made;
    }
    function hold({ repository }: World) {
      const holdWorkItem = createHoldWorkItem({ workItems: repository, clock });
      expect(holdWorkItem("item-a")).toEqual({ ok: true });
    }
    function release({ repository }: World) {
      const releaseWorkItem = createReleaseWorkItem({
        workItems: repository,
        clock,
      });
      expect(releaseWorkItem("item-a")).toEqual({ ok: true });
    }
    // 画面と CLI の入口は、`entry` を省いて呼ぶ。
    function remove(entry?: "mcp") {
      return ({ repository, router }: World) => {
        const deleteWorkItem = createDeleteWorkItem({
          repository,
          patternJudging: router,
          clock,
        });
        expect(deleteWorkItem("item-a", entry)).toEqual({ ok: true });
      };
    }
    function setStartAfter({ repository }: World) {
      const update = createUpdateWorkItem({
        repository,
        products: { findById: () => undefined },
        pullRequests: {
          findByWorkItem: () => undefined,
          pullRequestCancelReason: () => null,
        },
        runs: { listByWorkItem: () => [] },
        inputRequests: { findOpen: () => undefined },
        clock,
      });
      expect(update("item-a", { startAfter: LATER })).toEqual({ ok: true });
    }
    // Issue が閉じられて、ファクトリーが中止にした。着手待ちのタスクを中止にするのは、この道だけである。
    function cancel({ repository }: World) {
      repository.finish("item-a", "todo", "canceled", {
        at: T1,
        actor: "factory",
        reason: "issue_closed",
        runId: null,
      });
    }
    // 人のやり直しが、保存先に頼む変更。
    function retry(made: World) {
      retryKeepingMark(made, { resetPatternJudgement: true });
    }
    // MCP の入口のやり直しが、保存先に頼む変更。判断の印を消さない。
    function retryKeepingMark(
      { repository }: World,
      extra: { readonly resetPatternJudgement?: true } = {},
    ) {
      repository.setStatus("item-a", "canceled", "todo", {
        at: T1,
        actor: "human",
        reason: "retry",
        runId: null,
        ...extra,
      });
    }

    const CHOSEN = {
      pattern: "requirements_design_first",
      patternChosenBy: "factory",
    } as const;

    test("keeps the verdict of an item that was put on hold", async () => {
      const made = interrupted(hold, [completed(LARGE)]);

      await made.round();

      expect(made.repository.findById("item-a")).toMatchObject({
        ...CHOSEN,
        status: "on_hold",
      });
    });

    test("lets the released item start with the chosen pattern, without another judgement", async () => {
      const made = interrupted(hold, [completed(LARGE)]);

      await made.round();
      release(made);
      await made.round();

      expect(made.calls.requests).toHaveLength(1);
      expect(made.repository.listStartCandidates()).toMatchObject([
        { id: "item-a", awaitsPatternJudgement: false },
      ]);
      expect(made.repository.findById("item-a")).toMatchObject({
        ...CHOSEN,
        status: "todo",
      });
    });

    test("judges the released item once more when the usage limit stopped the judgement", async () => {
      const made = interrupted(hold, [
        USAGE_LIMITED_AFTER_LAUNCH,
        completed(LARGE),
      ]);

      await made.round();
      release(made);
      await made.round();
      await made.round();

      expect(made.calls.requests).toHaveLength(2);
      expect(made.repository.findById("item-a")).toMatchObject(CHOSEN);
    });

    test.each([
      [
        "it was put on hold and released",
        (made: World) => {
          hold(made);
          release(made);
        },
      ],
      ["its start time changed", setStartAfter],
      [
        "its start time changed and it was put on hold",
        (made: World) => {
          setStartAfter(made);
          hold(made);
        },
      ],
      [
        "it was moved in the queue",
        ({ repository }: World) => {
          addItem(repository, "item-b", { pattern: "design_first" });
          expect(repository.move("item-a", "item-b")).toBe("moved");
        },
      ],
      [
        "it was canceled and retried",
        (made: World) => {
          cancel(made);
          retry(made);
        },
      ],
      [
        "it was canceled and retried through MCP",
        (made: World) => {
          cancel(made);
          retryKeepingMark(made);
        },
      ],
      [
        "it was deleted and restored",
        (made: World) => {
          remove()(made);
          made.repository.restore("item-a", T1);
        },
      ],
    ])("keeps the verdict when %s meanwhile", async (_name, operate) => {
      const made = interrupted(operate, [completed(LARGE)]);

      await made.round();

      expect(made.repository.findById("item-a")).toMatchObject(CHOSEN);
    });

    test("judges the item once more when the usage limit came after its start time changed", async () => {
      const made = interrupted(setStartAfter, [
        USAGE_LIMITED_AFTER_LAUNCH,
        completed(LARGE),
      ]);

      await made.round();
      await made.round();

      expect(made.repository.findById("item-a")).toMatchObject(CHOSEN);
    });

    test.each([
      ["a cancellation", cancel, retry],
      [
        "a deletion",
        remove(),
        ({ repository }: World) => {
          repository.restore("item-a", T2);
        },
      ],
    ])(
      "judges the item again when it comes back after %s dropped the verdict",
      async (_name, operate, bringBack) => {
        const made = interrupted(operate, [completed(OPEN), completed(LARGE)]);

        await made.round();
        bringBack(made);
        expect(judgementOf(made.repository, "item-a").chosenBy).toBeNull();
        await made.round();

        expect(made.repository.findById("item-a")).toMatchObject(CHOSEN);
      },
    );

    test("judges the item again when its start time changed before it was canceled and retried", async () => {
      const made = interrupted(
        (current) => {
          setStartAfter(current);
          cancel(current);
          retry(current);
        },
        [completed(OPEN), completed(LARGE)],
      );

      await made.round();
      expect(judgementOf(made.repository, "item-a").chosenBy).toBeNull();
      await made.round();

      expect(made.repository.findById("item-a")).toMatchObject(CHOSEN);
    });

    test("does not judge the item again after a deletion through MCP", async () => {
      const made = interrupted(remove("mcp"), [completed(LARGE)]);

      await made.round();
      made.repository.restore("item-a", T2);
      await made.round();

      expect(made.calls.requests).toHaveLength(1);
      expect(judgementOf(made.repository, "item-a").chosenBy).toBeNull();
    });

    test.each([
      [
        "a deletion through MCP",
        remove("mcp"),
        ({ repository }: World) => {
          repository.restore("item-a", T2);
        },
      ],
      ["a cancellation retried through MCP", cancel, retryKeepingMark],
    ])(
      "does not judge the item again when the usage limit came after %s",
      async (_name, operate, bringBack) => {
        const made = interrupted(operate, [
          USAGE_LIMITED_AFTER_LAUNCH,
          completed(LARGE),
        ]);

        await made.round();
        bringBack(made);
        await made.round();

        expect(made.calls.requests).toHaveLength(1);
        expect(judgementOf(made.repository, "item-a").chosenBy).toBeNull();
      },
    );
  },
);

describe("one judgement at a time", () => {
  // 最初の起動を、`release` を呼ぶまで止める。
  function gated() {
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    return {
      release: () => release(),
      during: async (_request: AgentRequest, index: number) => {
        if (index === 0) await gate;
      },
    };
  }

  test("launches no second agent while the first one runs", async () => {
    const gate = gated();
    const { repository, round, calls } = world({ during: gate.during });
    addItem(repository, "item-a");
    addItem(repository, "item-b");

    const first = round();
    await Bun.sleep(20);
    const seen = calls.requests.length;
    gate.release();
    await first;

    expect(seen).toBe(1);
  });

  test("does not start a second round while one runs", async () => {
    const gate = gated();
    const { repository, round, calls } = world({ during: gate.during });
    addItem(repository, "item-a");

    const first = round();
    await Bun.sleep(20);
    await round();
    gate.release();
    await first;

    expect(calls.requests.length).toBe(1);
  });

  test("tells that the item is being judged while the agent runs", async () => {
    const gate = gated();
    const { repository, round, router } = world({ during: gate.during });
    addItem(repository, "item-a");

    const first = round();
    await Bun.sleep(20);
    const judging = router.isJudging("item-a");
    gate.release();
    await first;

    expect(judging).toBe(true);
  });

  test("tells that the item is judged only after the round", async () => {
    const { repository, round, router } = world();
    addItem(repository, "item-a");

    await round();

    expect(router.isJudging("item-a")).toBe(false);
  });

  test("tells that the other items are not being judged", async () => {
    const gate = gated();
    const { repository, round, router } = world({ during: gate.during });
    addItem(repository, "item-a");
    addItem(repository, "item-b");

    const first = round();
    await Bun.sleep(20);
    const judging = router.isJudging("item-b");
    gate.release();
    await first;

    expect(judging).toBe(false);
  });

  test("does not refuse the readiness check while a judgement runs", async () => {
    const gate = gated();
    const world1 = world({ during: gate.during });
    addItem(world1.repository, "item-a");
    const readiness = createReadinessForTest({
      products: { findById: () => undefined },
      runs: world1.runs,
      workItems: world1.repository,
      agent: {
        run: async () => ({
          kind: "completed",
          sessionId: "s2",
          totalCostUsd: 0.01,
          resultText: "Done.",
          structuredOutput: { missing: [] },
          durationMs: 5,
          rateLimit: null,
        }),
      },
    });

    const first = world1.round();
    await Bun.sleep(20);
    const checked = await readiness(
      {
        title: "検索を速くする",
        kind: "feature",
        description: "一覧の検索が遅い。",
        productId: null,
        repository: null,
      },
      new AbortController().signal,
    );
    gate.release();
    await first;

    expect(checked.ok).toBe(true);
  });
});

// 実装の段階で、コミットなしで失敗した実行。やり直した後のタスクは、着手待ちに戻っている。
function failedRun(
  overrides: Partial<NewRun> = {},
  changes: Parameters<
    ReturnType<typeof createSqliteRunRepository>["update"]
  >[1] = {},
) {
  return { overrides, changes };
}

function addNoCommitsRun(
  w: ReturnType<typeof world>,
  setup: ReturnType<typeof failedRun> = failedRun(),
) {
  w.runs.add({
    id: "run-1",
    workItemId: "item-a",
    attempt: 1,
    repository: "acme/web",
    branch: "feature/afk-1",
    startedAt: T1,
    extensionRepository: null,
    extensionSha: null,
    pattern: null,
    ...setup.overrides,
  });
  w.runs.update("run-1", {
    result: "failed",
    failureKind: "no_commits",
    phase: "implementing",
    finishedAt: T2,
    ...setup.changes,
  });
}

describe("the evidence of a run that made no commits", () => {
  test("chooses the requirements first pattern without launching the agent", async () => {
    const w = world();
    addItem(w.repository, "item-a");
    addNoCommitsRun(w);

    await w.round();

    expect([
      judgementOf(w.repository, "item-a").pattern,
      w.calls.requests.length,
    ]).toEqual(["requirements_first", 0]);
  });

  test("records the factory as the chooser, with no reason", async () => {
    const w = world();
    addItem(w.repository, "item-a");
    addNoCommitsRun(w);

    await w.round();

    expect(judgementOf(w.repository, "item-a")).toMatchObject({
      chosenBy: "factory",
      reason: null,
    });
  });

  test("writes no mark of its own", async () => {
    const w = world();
    addItem(w.repository, "item-a");
    addNoCommitsRun(w);

    await w.round();

    expect(judgementOf(w.repository, "item-a").judged).toBeNull();
  });

  test("does not ask the start round to hurry when the choice is refused", async () => {
    const w = world({ chooseRefused: true });
    addItem(w.repository, "item-a");
    addNoCommitsRun(w);

    await w.round();

    expect(w.calls.settled).toBe(0);
  });

  test("asks the start round to hurry", async () => {
    const w = world();
    addItem(w.repository, "item-a");
    addNoCommitsRun(w);

    await w.round();

    expect(w.calls.settled).toBe(1);
  });

  test("logs one line that names the evidence and has no text of the item", async () => {
    const w = world();
    addItem(w.repository, "item-a");
    addNoCommitsRun(w);

    await w.round();

    expect(w.calls.logs).toEqual([
      "Pattern judgement finished: outcome=run_evidence duration=0ms costUsd=unknown",
    ]);
  });

  test("accepts a run that started at the very time of the last edit of the text", async () => {
    const w = world();
    addItem(w.repository, "item-a", { updatedAt: T1, textUpdatedAt: T1 });
    addNoCommitsRun(w);

    await w.round();

    expect(judgementOf(w.repository, "item-a").pattern).toBe(
      "requirements_first",
    );
  });

  test("does not launch the agent after only the repository changed", async () => {
    const w = world();
    // 種別かリポジトリだけを直すと、更新日時は進むが、文を直した時刻は進まない。
    addItem(w.repository, "item-a", { updatedAt: T2 });
    addNoCommitsRun(w);

    await w.round();

    expect([
      judgementOf(w.repository, "item-a").pattern,
      w.calls.requests.length,
    ]).toEqual(["requirements_first", 0]);
  });

  test("launches the agent when the text was edited after the run began", async () => {
    const w = world();
    addItem(w.repository, "item-a", { updatedAt: T2, textUpdatedAt: T2 });
    addNoCommitsRun(w);

    await w.round();

    expect(w.calls.requests.length).toBe(1);
  });

  test.each<[string, ReturnType<typeof failedRun>]>([
    ["another failure", failedRun({}, { failureKind: "checks_failed" })],
    ["another phase", failedRun({}, { phase: "verifying" })],
    ["a success", failedRun({}, { result: "succeeded", failureKind: null })],
    [
      "a run of the requirements first pattern",
      failedRun({ pattern: "requirements_first" }),
    ],
  ])("launches the agent for %s", async (_case, setup) => {
    const w = world();
    addItem(w.repository, "item-a");
    addNoCommitsRun(w, setup);

    await w.round();

    expect(w.calls.requests.length).toBe(1);
  });

  test("reads the run of the default pattern that has no recorded pattern", async () => {
    const w = world();
    addItem(w.repository, "item-a");
    addNoCommitsRun(w, failedRun({ pattern: "implementation" }));

    await w.round();

    expect(judgementOf(w.repository, "item-a").pattern).toBe(
      "requirements_first",
    );
  });

  test("looks only at the latest run that makes the pull request", async () => {
    const w = world();
    addItem(w.repository, "item-a");
    addNoCommitsRun(w);
    w.runs.add({
      id: "run-2",
      workItemId: "item-a",
      attempt: 2,
      repository: "acme/web",
      branch: "feature/afk-2",
      startedAt: T2,
      extensionRepository: null,
      extensionSha: null,
      pattern: null,
    });
    w.runs.update("run-2", {
      result: "succeeded",
      phase: "reporting",
      finishedAt: LATER,
    });

    await w.round();

    expect(w.calls.requests.length).toBe(1);
  });
});

describe("the diagnosis line", () => {
  test("logs one line for a judgement", async () => {
    const w = world({ outcomes: [completed(OPEN)] });
    addItem(w.repository, "item-a");

    await w.round();

    expect(w.calls.logs).toEqual([
      "Pattern judgement finished: outcome=completed duration=0ms costUsd=0.05",
    ]);
  });

  test("logs one line for a failure", async () => {
    const w = world({ outcomes: [failed("timed_out")] });
    addItem(w.repository, "item-a");

    await w.round();

    expect(w.calls.logs).toEqual([
      "Pattern judgement finished: outcome=timed_out duration=0ms costUsd=unknown detail=detail",
    ]);
  });

  test("never logs the text that the agent wrote when it ended with an error", async () => {
    const w = world({
      outcomes: [
        {
          kind: "error",
          sessionId: null,
          totalCostUsd: null,
          detail: "the last words of the agent",
          durationMs: 1,
          rateLimit: null,
        },
      ],
    });
    addItem(w.repository, "item-a");

    await w.round();

    expect(w.calls.logs.join("\n")).not.toContain("the last words");
  });

  test("never logs the text of the item or the reason", async () => {
    const w = world({ outcomes: [completed(OPEN)] });
    addItem(w.repository, "item-a");

    await w.round();

    expect(w.calls.logs.join("\n")).not.toMatch(/item-a|決めること/);
  });
});
