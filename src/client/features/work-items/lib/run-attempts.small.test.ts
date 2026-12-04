import { describe, expect, test } from "bun:test";

import type { RunResult } from "@/client/features/work-items/api/work-items-api";
import {
  attemptFigures,
  isAttemptExpandable,
  isAttemptOpen,
} from "@/client/features/work-items/lib/run-attempts";

const MINUTE_MS = 60_000;

describe("isAttemptOpen", () => {
  test.each<[string, string, boolean]>([
    ["the newest attempt", "run-2", true],
    ["an older attempt", "run-1", false],
  ])("opens only the newest attempt by default (%s)", (_case, id, expected) => {
    expect(isAttemptOpen(id, "run-2", new Map())).toBe(expected);
  });

  test.each<[string, string, boolean]>([
    ["closed newest attempt", "run-2", false],
    ["opened older attempt", "run-1", true],
  ])("follows what the person chose (%s)", (_case, id, chosen) => {
    expect(isAttemptOpen(id, "run-2", new Map([[id, chosen]]))).toBe(chosen);
  });
});

describe("isAttemptExpandable", () => {
  test.each<[RunResult, boolean]>([
    ["running", true],
    ["failed", true],
    ["succeeded", false],
  ])("has a body to open unless it succeeded (%s)", (result, expected) => {
    expect(isAttemptExpandable(result)).toBe(expected);
  });
});

describe("attemptFigures", () => {
  test("writes the active time and the cost of a finished attempt", () => {
    const run = {
      result: "failed" as const,
      startedAt: "2026-12-04T01:00:00.000Z",
      activeMs: 8 * MINUTE_MS,
      pausedMs: 0,
      costUsd: 0.756,
    };

    const figures = attemptFigures(run, Date.parse("2026-12-04T03:00:00.000Z"));

    expect(figures).toBe("8 分 · $0.76");
  });

  test("counts a running attempt from its start", () => {
    const run = {
      result: "running" as const,
      startedAt: "2026-12-04T01:00:00.000Z",
      activeMs: 0,
      pausedMs: 0,
      costUsd: 0.1,
    };

    const figures = attemptFigures(run, Date.parse("2026-12-04T01:12:00.000Z"));

    expect(figures).toBe("12 分 · $0.10");
  });
});
