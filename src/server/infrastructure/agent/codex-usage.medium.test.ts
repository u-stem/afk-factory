import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  createCodexUsage,
  parseCodexUsageLine,
  readCodexUsage,
} from "@/server/infrastructure/agent/codex-usage";

const SESSION = "01a2d4ba-91aa-74f2-8c17-1b71e67957db";
const RESET = 1_798_882_832;
const NOW = new Date("2027-01-02T04:49:00.000Z");

const window = (used_percent: number, window_minutes: number) => ({
  used_percent,
  window_minutes,
  resets_at: RESET,
});

// 本物の codex 0.180.0 が書いた行から、要る所だけを写した。
const line = (primary: unknown, secondary: unknown = null) =>
  JSON.stringify({
    timestamp: "2027-01-02T04:48:59.000Z",
    type: "event_msg",
    payload: {
      type: "token_count",
      info: null,
      rate_limits: { limit_id: "codex", primary, secondary },
    },
  });

describe("parseCodexUsageLine", () => {
  test("reads both windows by their length", () => {
    expect(
      parseCodexUsageLine(line(window(1, 300), window(40, 10_080))),
    ).toEqual([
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
    ]);
  });

  test("names a window of another length by its minutes", () => {
    expect(parseCodexUsageLine(line(window(1, 15)))?.[0]?.key).toBe(
      "codex_15_minutes",
    );
  });

  test.each([
    ["a window of an unknown shape", line({ used: 1 })],
    ["no window", line(null)],
    [
      "a reset out of range",
      line({ used_percent: 1, window_minutes: 300, resets_at: 1e20 }),
    ],
  ])("leaves out %s", (_case, text) => {
    expect(parseCodexUsageLine(text)).toEqual([]);
  });

  test.each([
    ["another event", JSON.stringify({ payload: { type: "agent_message" } })],
    [
      "a login without windows",
      JSON.stringify({ payload: { type: "token_count", rate_limits: null } }),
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
    write(SESSION, [line(window(1, 300)), line(window(2, 300)), "{}"]);
    write("another", [line(window(99, 300))]);

    expect(
      (await readCodexUsage(login, SESSION)).map((each) => each.utilization),
    ).toEqual([0.02]);
  });

  test.each([
    ["the session told nothing", () => write(SESSION, ["{}"])],
    ["the session has no record", () => write("another", ["{}"])],
    ["codex never kept a session", () => {}],
  ])("is empty when %s", async (_case, prepare) => {
    prepare();

    expect(await readCodexUsage(login, SESSION)).toEqual([]);
  });
});

describe("createCodexUsage", () => {
  const known = (key: string, utilization: number, resetsAt: Date) => ({
    key,
    utilization,
    resetsAt,
  });
  const LATER = new Date(NOW.getTime() + 60_000);

  test("knows nothing at first", () => {
    expect(createCodexUsage({ now: () => NOW }).last()).toBeNull();
  });

  test("keeps a window that the next record leaves out", () => {
    const usage = createCodexUsage({ now: () => NOW });
    usage.record([known("codex_seven_day", 0.4, LATER)]);

    usage.record([known("codex_five_hour", 0.1, LATER)]);

    expect(usage.last()).toEqual({
      windows: [
        known("codex_seven_day", 0.4, LATER),
        known("codex_five_hour", 0.1, LATER),
      ],
      recordedAt: NOW,
    });
  });

  test("changes nothing for a record without windows", () => {
    const usage = createCodexUsage({ now: () => NOW });

    usage.record([]);

    expect(usage.last()).toBeNull();
  });
});
