import { describe, expect, test } from "bun:test";

import type { RateLimitInfo } from "@/server/application/ports/agent-runner";
import {
  createClaudeLogin,
  loginCommandLine,
} from "@/server/infrastructure/agent/claude-login";

const RATE_LIMIT: RateLimitInfo = {
  status: "allowed",
  resetsAt: new Date(1_800_000_000_000),
  fiveHourUtilization: 0.34,
  fiveHourResetsAt: new Date(1_800_000_000_000),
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
