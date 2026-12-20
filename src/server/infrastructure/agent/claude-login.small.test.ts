import { describe, expect, test } from "bun:test";

import type { RateLimitInfo } from "@/server/application/ports/agent-runner";
import {
  createClaudeLogin,
  loginCommandLine,
} from "@/server/infrastructure/agent/claude-login";

const RATE_LIMIT: RateLimitInfo = {
  status: "allowed",
  resetsAt: new Date(1_800_000_000_000),
  limitType: "five_hour",
  observedAt: new Date("2026-12-03T08:59:00.000Z"),
  windows: [
    {
      key: "five_hour",
      utilization: 0.34,
      resetsAt: new Date(1_800_000_000_000),
    },
  ],
};

const RECORDED_AT = new Date("2026-12-03T09:00:00.000Z");

// 利用の上限の記録はメモリだけで扱うので、claude は動かさない。
function status() {
  return createClaudeLogin({
    command: "claude",
    loginDir: "/data/claude",
    env: {},
    clock: { now: () => RECORDED_AT },
  });
}

describe("createClaudeLogin", () => {
  test("has no rate limit before one is recorded", () => {
    expect(status().lastRateLimit()).toBeNull();
  });

  test("returns the last recorded rate limit", () => {
    const factory = status();
    factory.recordRateLimit({ ...RATE_LIMIT, status: "rejected" });

    factory.recordRateLimit(RATE_LIMIT);

    expect(factory.lastRateLimit()?.info).toEqual(RATE_LIMIT);
  });

  test("ignores a record that was observed before the one it would replace", () => {
    const factory = status();
    factory.recordRateLimit({ ...RATE_LIMIT, status: "rejected" });

    factory.recordRateLimit({
      ...RATE_LIMIT,
      observedAt: new Date(RATE_LIMIT.observedAt.getTime() - 1),
    });

    expect(factory.lastRateLimit()?.info.status).toBe("rejected");
  });

  test("replaces the record with one that was observed later", () => {
    const factory = status();
    factory.recordRateLimit({ ...RATE_LIMIT, status: "rejected" });

    factory.recordRateLimit({
      ...RATE_LIMIT,
      observedAt: new Date(RATE_LIMIT.observedAt.getTime() + 1),
    });

    expect(factory.lastRateLimit()?.info.status).toBe("allowed");
  });

  test("takes the record that is written later when both were observed at the same time", () => {
    const factory = status();
    factory.recordRateLimit(RATE_LIMIT);

    factory.recordRateLimit({ ...RATE_LIMIT, status: "allowed_warning" });

    expect(factory.lastRateLimit()?.info.status).toBe("allowed_warning");
  });

  test("keeps the window of the newer record when an older record has the same window", () => {
    const factory = status();
    factory.recordRateLimit(RATE_LIMIT);
    const older = {
      key: "five_hour",
      utilization: 0.9,
      resetsAt: new Date(1_800_000_000_000),
    };

    factory.recordRateLimit({
      ...RATE_LIMIT,
      observedAt: new Date(RATE_LIMIT.observedAt.getTime() - 1),
      windows: [older],
    });

    expect(factory.lastRateLimit()?.info.windows).toEqual(RATE_LIMIT.windows);
  });

  test("keeps a window that only the older record reports", () => {
    const factory = status();
    factory.recordRateLimit(RATE_LIMIT);
    const weekly = {
      key: "seven_day",
      utilization: 0.9,
      resetsAt: new Date(1_800_500_000_000),
    };

    factory.recordRateLimit({
      ...RATE_LIMIT,
      observedAt: new Date(RATE_LIMIT.observedAt.getTime() - 1),
      windows: [weekly],
    });

    expect(factory.lastRateLimit()?.info.windows).toEqual([
      weekly,
      ...RATE_LIMIT.windows,
    ]);
  });

  test("drops a window of the older record whose reset time has passed", () => {
    const factory = status();
    factory.recordRateLimit(RATE_LIMIT);
    const past = {
      key: "seven_day",
      utilization: 0.9,
      resetsAt: new Date(RECORDED_AT.getTime() - 1),
    };

    factory.recordRateLimit({
      ...RATE_LIMIT,
      observedAt: new Date(RATE_LIMIT.observedAt.getTime() - 1),
      windows: [past],
    });

    expect(factory.lastRateLimit()?.info.windows).toEqual(RATE_LIMIT.windows);
  });

  test("keeps the time the recorded one was recorded when an older record arrives", () => {
    const factory = status();
    factory.recordRateLimit(RATE_LIMIT);

    factory.recordRateLimit({
      ...RATE_LIMIT,
      observedAt: new Date(RATE_LIMIT.observedAt.getTime() - 1),
    });

    expect(factory.lastRateLimit()?.recordedAt).toEqual(RECORDED_AT);
  });

  describe("when the clock moved back", () => {
    // 時計を、記録した時刻より前に戻してから、受け取った時刻が古い知らせを記録する。
    function recordedAfterClockMovedBack() {
      let now = RECORDED_AT;
      const factory = createClaudeLogin({
        command: "claude",
        loginDir: "/data/claude",
        env: {},
        clock: { now: () => now },
      });
      factory.recordRateLimit({ ...RATE_LIMIT, status: "rejected" });
      now = new Date(RECORDED_AT.getTime() - 60_000);
      factory.recordRateLimit({
        ...RATE_LIMIT,
        observedAt: new Date(RATE_LIMIT.observedAt.getTime() - 60_000),
      });
      return factory;
    }

    test("takes an observation that looks older than the recorded one", () => {
      expect(recordedAfterClockMovedBack().lastRateLimit()?.info.status).toBe(
        "allowed",
      );
    });

    test("records the time of the moved clock", () => {
      expect(recordedAfterClockMovedBack().lastRateLimit()?.recordedAt).toEqual(
        new Date(RECORDED_AT.getTime() - 60_000),
      );
    });
  });

  test("keeps a window that the next record does not carry", () => {
    const factory = status();
    factory.recordRateLimit(RATE_LIMIT);
    const weekly = {
      key: "seven_day",
      utilization: 0.2,
      resetsAt: new Date(1_800_500_000_000),
    };

    factory.recordRateLimit({
      ...RATE_LIMIT,
      status: "allowed_warning",
      limitType: "seven_day",
      windows: [weekly],
    });

    expect(factory.lastRateLimit()?.info).toEqual({
      ...RATE_LIMIT,
      status: "allowed_warning",
      limitType: "seven_day",
      windows: [...RATE_LIMIT.windows, weekly],
    });
  });

  test("drops a kept window once its reset time has passed", () => {
    const factory = status();
    const past = {
      key: "five_hour",
      utilization: 0.9,
      resetsAt: new Date(RECORDED_AT.getTime() - 1),
    };
    factory.recordRateLimit({ ...RATE_LIMIT, windows: [past] });

    factory.recordRateLimit({ ...RATE_LIMIT, windows: [] });

    expect(factory.lastRateLimit()?.info.windows).toEqual([]);
  });

  test("replaces a window that arrives again", () => {
    const factory = status();
    factory.recordRateLimit(RATE_LIMIT);
    const again = {
      key: "five_hour",
      utilization: 0.1,
      resetsAt: new Date(1_800_000_000_000),
    };

    factory.recordRateLimit({ ...RATE_LIMIT, windows: [again] });

    expect(factory.lastRateLimit()?.info.windows).toEqual([again]);
  });

  test("returns the command that logs in to the login folder", () => {
    expect(status().loginCommand()).toBe(
      "CLAUDE_CONFIG_DIR=/data/claude claude auth login",
    );
  });

  test("keeps the time the rate limit was recorded", () => {
    const factory = status();

    factory.recordRateLimit(RATE_LIMIT);

    expect(factory.lastRateLimit()?.recordedAt).toEqual(RECORDED_AT);
  });
});

describe("loginCommandLine", () => {
  test.each([
    [
      "plain path",
      "/data/claude",
      "CLAUDE_CONFIG_DIR=/data/claude claude auth login",
    ],
    [
      "path with a space",
      "/Users/a b/claude",
      "CLAUDE_CONFIG_DIR='/Users/a b/claude' claude auth login",
    ],
    [
      "path with a shell special character",
      "/data/$HOME/claude",
      "CLAUDE_CONFIG_DIR='/data/$HOME/claude' claude auth login",
    ],
    [
      "path with a single quote",
      "/data/it's/claude",
      "CLAUDE_CONFIG_DIR='/data/it'\\''s/claude' claude auth login",
    ],
    ["empty path", "", "CLAUDE_CONFIG_DIR='' claude auth login"],
  ])("builds the command (%s)", (_case, loginDir, expected) => {
    expect(loginCommandLine(loginDir)).toBe(expected);
  });
});
