import { describe, expect, test } from "bun:test";

import type { RateLimitInfo } from "@/server/application/ports/agent-runner";
import { createClaudeLogin } from "@/server/infrastructure/agent/claude-login";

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

  test("keeps the time the rate limit was recorded", () => {
    const factory = status();

    factory.recordRateLimit(RATE_LIMIT);

    expect(factory.lastRateLimit()?.recordedAt).toEqual(RECORDED_AT);
  });
});
