import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  parseCodexUsageLine,
  readCodexUsage,
} from "@/server/infrastructure/agent/codex-usage";
import { createRateLimitRecord } from "@/server/infrastructure/agent/rate-limit-record";

const SESSION = "01a2d4ba-91aa-74f2-8c17-1b71e67957db";
const RESET = 1_798_882_832;
const NOW = new Date("2027-01-02T04:49:00.000Z");

const window = (used_percent: number, window_minutes: number) => ({
  used_percent,
  window_minutes,
  resets_at: RESET,
});

// 本物の codex 0.180.0 が書いた行から、要る所だけを写した。
const line = (
  primary: unknown,
  secondary: unknown = null,
  { timestamp = "2027-01-02T04:48:59.000Z", limit = "codex" } = {},
) =>
  JSON.stringify({
    timestamp,
    type: "event_msg",
    payload: {
      type: "token_count",
      info: null,
      rate_limits: { limit_id: limit, primary, secondary },
    },
  });

describe("parseCodexUsageLine", () => {
  test("reads both windows by their length", () => {
    expect(
      parseCodexUsageLine(line(window(1, 300), window(40, 10_080))),
    ).toEqual({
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

  test("names a window of another length by its minutes", () => {
    expect(parseCodexUsageLine(line(window(1, 15)))?.windows[0]?.key).toBe(
      "codex_15_minutes",
    );
  });

  test.each([
    ["of an unknown shape", { used: 1 }],
    [
      "with a reset out of range",
      { used_percent: 1, window_minutes: 300, resets_at: 1e20 },
    ],
  ])("leaves out a window %s", (_case, broken) => {
    expect(
      parseCodexUsageLine(line(broken, window(40, 10_080)))?.windows.map(
        ({ key }) => key,
      ),
    ).toEqual(["codex_seven_day"]);
  });

  test.each([
    ["another event", JSON.stringify({ payload: { type: "agent_message" } })],
    [
      "a login without windows",
      JSON.stringify({ payload: { type: "token_count", rate_limits: null } }),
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
  ])("is no answer for %s", (_case, text) => {
    expect(parseCodexUsageLine(text)).toBeUndefined();
  });
});

describe("readCodexUsage", () => {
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

  test("reads the last windows of the session", async () => {
    write(SESSION, [
      line(window(1, 300)),
      line(window(2, 300)),
      line(null),
      "{}",
    ]);
    write("another", [line(window(99, 300))]);

    expect(
      (await readCodexUsage(login, SESSION))?.windows.map(
        ({ utilization }) => utilization,
      ),
    ).toEqual([0.02]);
  });

  // 続けた起動が、枠を受け取る前に時間切れなどで終わると、記録には、前の起動が受け取った枠だけが残る。
  test.each([
    ["has not come back yet", RESET],
    ["has come back since", 1_798_865_000],
  ])(
    "does not let a launch that was told nothing replace a newer usage with an old window that %s",
    async (_case, resetsAt) => {
      write(SESSION, [
        line({ ...window(42, 300), resets_at: resetsAt }, null, {
          timestamp: "2027-01-02T04:00:00.000Z",
        }),
      ]);
      write("another", [line(window(90, 300))]);
      const record = createRateLimitRecord({ now: () => NOW });
      for (const session of ["another", SESSION]) {
        const usage = await readCodexUsage(login, session);
        if (usage !== undefined) record.recordRateLimit(usage);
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

  test.each([
    ["the session told nothing", () => write(SESSION, ["{}"])],
    ["the session has no record", () => write("another", ["{}"])],
    ["codex never kept a session", () => {}],
  ])("is undefined when %s", async (_case, prepare) => {
    prepare();

    expect(await readCodexUsage(login, SESSION)).toBeUndefined();
  });
});
