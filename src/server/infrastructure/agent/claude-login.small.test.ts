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

// ログインは読まないので、claude は動かさない。
function status() {
  return createClaudeLogin({
    command: "claude",
    loginDir: "/data/claude",
    env: {},
    clock: { now: () => RECORDED_AT },
  });
}

describe("createClaudeLogin", () => {
  test("remembers the rate limit that was recorded", () => {
    const factory = status();

    factory.recordRateLimit(RATE_LIMIT);

    expect(factory.lastRateLimit()).toEqual({
      info: RATE_LIMIT,
      recordedAt: RECORDED_AT,
    });
  });

  test("returns the command that logs in to the login folder", () => {
    expect(status().loginCommand()).toBe(
      "CLAUDE_CONFIG_DIR=/data/claude claude auth login",
    );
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
