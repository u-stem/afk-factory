import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  readCodexUsage,
  usedUpUntil,
} from "@/server/infrastructure/agent/codex-usage";
import { createRateLimitRecord } from "@/server/infrastructure/agent/rate-limit-record";

const SESSION = "01a2d4ba-91aa-74f2-8c17-1b71e67957db";
const RESET = 1_798_882_832;
const NOW = new Date("2027-01-02T04:49:00.000Z");

let login: string;

beforeEach(() => {
  login = mkdtempSync(join(tmpdir(), "codex-usage-"));
});

afterEach(() => {
  rmSync(login, { recursive: true, force: true });
});

function write(session: string, lines: readonly string[]): void {
  const folder = join(login, "sessions/2027/01/02");
  mkdirSync(folder, { recursive: true });
  writeFileSync(
    join(folder, `rollout-2027-01-02T13-48-47-${session}.jsonl`),
    lines.map((text) => `${text}\n`).join(""),
  );
}

const read = (launch: Partial<Parameters<typeof readCodexUsage>[1]> = {}) =>
  readCodexUsage(login, {
    sessionId: SESSION,
    startedAt: new Date("2027-01-02T04:48:00.000Z"),
    model: "gpt-6.2-sol",
    ...launch,
  });

// 記録に1行だけあるときの、利用の枠。
async function windowsIn(text: string) {
  write(SESSION, [text]);
  return (await read()).rateLimit;
}

const window = (used_percent: number, window_minutes: number) => ({
  used_percent,
  window_minutes,
  resets_at: RESET,
});

// 本物の codex 0.180.0 が書いた行から、要る所だけを写した。
const line = (
  primary: unknown,
  secondary: unknown = null,
  {
    timestamp = "2027-01-02T04:48:59.000Z",
    limit = "codex",
    info = null,
  }: {
    readonly timestamp?: string;
    readonly limit?: string;
    readonly info?: unknown;
  } = {},
) =>
  JSON.stringify({
    timestamp,
    type: "event_msg",
    payload: {
      type: "token_count",
      info,
      rate_limits: { limit_id: limit, primary, secondary },
    },
  });

describe("the windows of readCodexUsage", () => {
  test("are read by their length", async () => {
    expect(await windowsIn(line(window(1, 300), window(40, 10_080)))).toEqual({
      status: "allowed",
      resetsAt: null,
      limitType: null,
      observedAt: new Date("2027-01-02T04:48:59.000Z"),
      windows: [
        {
          key: "codex_five_hour",
          utilization: 0.01,
          resetsAt: new Date(RESET * 1000),
        },
        {
          key: "codex_seven_day",
          utilization: 0.4,
          resetsAt: new Date(RESET * 1000),
        },
      ],
    });
  });

  test("of another length are named by their minutes", async () => {
    expect((await windowsIn(line(window(1, 15))))?.windows[0]?.key).toBe(
      "codex_15_minutes",
    );
  });

  test.each([
    ["of an unknown shape", { used: 1 }],
    [
      "with a reset out of range",
      { used_percent: 1, window_minutes: 300, resets_at: 1e20 },
    ],
  ])("leave out one %s", async (_case, broken) => {
    expect(
      (await windowsIn(line(broken, window(40, 10_080))))?.windows.map(
        ({ key }) => key,
      ),
    ).toEqual(["codex_seven_day"]);
  });

  test.each([
    ["another event", JSON.stringify({ payload: { type: "agent_message" } })],
    [
      "a login without windows",
      JSON.stringify({
        timestamp: NOW.toISOString(),
        payload: { type: "token_count", rate_limits: null },
      }),
    ],
    ["a line without any window", line(null)],
    [
      "a limit that is counted apart",
      line(window(1, 300), null, { limit: "codex_other" }),
    ],
    [
      "a line that does not tell when",
      line(window(1, 300), null, { timestamp: "" }),
    ],
    ["a broken line", "{"],
  ])("are undefined for %s", async (_case, text) => {
    expect(await windowsIn(text)).toBeUndefined();
  });

  test("are the last ones of the session", async () => {
    write(SESSION, [
      line(window(1, 300)),
      line(window(2, 300)),
      line(null),
      "{}",
    ]);
    write("another", [line(window(99, 300))]);

    expect(
      (await read()).rateLimit?.windows.map(({ utilization }) => utilization),
    ).toEqual([0.02]);
  });

  // 続けた起動が、枠を受け取る前に時間切れなどで終わると、記録には、前の起動が受け取った枠だけが残る。
  test.each([
    ["has not come back yet", RESET],
    ["has come back since", 1_798_865_000],
  ])(
    "do not let a launch that was told nothing replace a newer usage with an old window that %s",
    async (_case, resetsAt) => {
      write(SESSION, [
        line({ ...window(42, 300), resets_at: resetsAt }, null, {
          timestamp: "2027-01-02T04:00:00.000Z",
        }),
      ]);
      write("another", [line(window(90, 300))]);
      const record = createRateLimitRecord({ now: () => NOW });
      for (const sessionId of ["another", SESSION]) {
        const { rateLimit } = await read({ sessionId });
        if (rateLimit !== undefined) record.recordRateLimit(rateLimit);
      }

      expect(record.lastRateLimit()?.info.windows).toEqual([
        {
          key: "codex_five_hour",
          utilization: 0.9,
          resetsAt: new Date(RESET * 1000),
        },
      ]);
    },
  );
});

describe("the calls of readCodexUsage", () => {
  const TOKENS = {
    input_tokens: 1000,
    cached_input_tokens: 600,
    cache_write_input_tokens: 100,
    output_tokens: 50,
  };
  const times = (count: number) =>
    Object.fromEntries(
      Object.entries(TOKENS).map(([name, tokens]) => [name, tokens * count]),
    );
  // `count` 回目の呼び出しの後の知らせ。
  const told = (
    timestamp: string,
    count: number,
    primary: unknown = null,
    last: object = {},
  ) =>
    line(primary, null, {
      timestamp,
      info: {
        last_token_usage: { ...TOKENS, ...last },
        total_token_usage: times(count),
        model_context_window: 400_000,
      },
    });

  test("have the shape of those of claude", async () => {
    write(SESSION, [told("2027-01-02T04:48:30.000Z", 1)]);

    expect((await read()).calls).toEqual([
      {
        kind: "request",
        sequence: 0,
        occurredAt: new Date("2027-01-02T04:48:30.000Z").getTime(),
        model: "gpt-6.2-sol",
        querySource: null,
        effort: null,
        agentId: null,
        costUsdMicros: 1410,
        inputTokens: 300,
        outputTokens: 50,
        cacheReadTokens: 600,
        cacheCreationTokens: 100,
        contextWindowSize: 400_000,
        durationMs: null,
        statusCode: null,
        errorType: null,
      },
    ]);
  });

  // 続けた起動は、前の起動と同じ記録に書き足す。
  test("are only those of the launch, numbered from 0", async () => {
    write(SESSION, [
      told("2027-01-02T04:47:59.000Z", 1),
      told("2027-01-02T04:48:10.000Z", 2),
      told("2027-01-02T04:48:20.000Z", 3),
    ]);

    expect(
      (await read()).calls.map(({ sequence, occurredAt }) => [
        sequence,
        occurredAt,
      ]),
    ).toEqual([
      [0, new Date("2027-01-02T04:48:10.000Z").getTime()],
      [1, new Date("2027-01-02T04:48:20.000Z").getTime()],
    ]);
  });

  test("come with the price of the whole session", async () => {
    write(SESSION, [
      told("2027-01-02T04:47:59.000Z", 1),
      told("2027-01-02T04:48:10.000Z", 2),
    ]);

    expect((await read()).totalCostUsd).toBeCloseTo(0.00282);
  });

  // 上限で断られると、codex は、前の呼び出しの量を、もう一度載せた行を書く。
  describe("when a launch is refused at the limit", () => {
    const refused = async () => {
      write(SESSION, [
        told("2027-01-02T04:47:59.000Z", 1, window(42, 300)),
        told("2027-01-02T04:48:10.000Z", 1, window(100, 300)),
      ]);
      return read();
    };

    test("do not repeat the last one of the launch before", async () => {
      expect((await refused()).calls).toEqual([]);
    });

    test("do not add to the price of the session", async () => {
      expect((await refused()).totalCostUsd).toBeCloseTo(0.00141);
    });
  });

  // 会話を要約すると、codex は、合計を変えずに、もう一度知らせる。
  test("leave out the notice of a summary", async () => {
    write(SESSION, [
      told("2027-01-02T04:48:10.000Z", 1),
      told("2027-01-02T04:48:11.000Z", 1, null, {
        input_tokens: 0,
        cached_input_tokens: 0,
        cache_write_input_tokens: 0,
        output_tokens: 0,
      }),
      told("2027-01-02T04:48:12.000Z", 2),
    ]);

    expect((await read()).calls).toHaveLength(2);
  });

  test("leave out a line that only tells the windows", async () => {
    write(SESSION, [
      line(window(1, 300)),
      told("2027-01-02T04:48:30.000Z", 1),
      line(window(2, 300), null, { info: { last_token_usage: "?" } }),
    ]);

    expect((await read()).calls).toHaveLength(1);
  });

  test("never count fewer than no tokens outside the cache", async () => {
    write(SESSION, [
      told("2027-01-02T04:48:30.000Z", 1, null, { cached_input_tokens: 1000 }),
    ]);

    expect((await read()).calls[0]?.inputTokens).toBe(0);
  });
});

describe("usedUpUntil", () => {
  const SOON = new Date("2027-01-02T05:00:00.000Z");
  const LATE = new Date("2027-01-09T05:00:00.000Z");
  const limit = (...windows: readonly (readonly [number, Date])[]) => ({
    status: "allowed" as const,
    resetsAt: null,
    limitType: null,
    observedAt: NOW,
    windows: windows.map(([utilization, resetsAt]) => ({
      key: "codex_five_hour",
      utilization,
      resetsAt,
    })),
  });

  test.each([
    ["nothing was told", undefined, undefined],
    ["a window has some left", limit([0.99, SOON]), undefined],
    ["one is used up", limit([1, SOON], [0.5, LATE]), SOON],
    ["two are used up", limit([1, LATE], [1, SOON]), LATE],
  ] as const)("answers when %s", (_case, rateLimit, end) => {
    expect(usedUpUntil(rateLimit, NOW)).toEqual(end);
  });

  test("leaves out what an earlier launch was told", () => {
    expect(
      usedUpUntil(limit([1, SOON]), new Date(NOW.getTime() + 1)),
    ).toBeUndefined();
  });
});

test.each([
  ["the session told nothing", () => write(SESSION, ["{}"])],
  ["the session has no record", () => write("another", ["{}"])],
  ["codex never kept a session", () => {}],
])("readCodexUsage finds nothing when %s", async (_case, prepare) => {
  prepare();

  expect(await read()).toEqual({
    rateLimit: undefined,
    calls: [],
    totalCostUsd: null,
  });
});
