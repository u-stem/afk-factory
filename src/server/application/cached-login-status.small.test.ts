import { describe, expect, test } from "bun:test";

import {
  createCachedLoginStatus,
  LOGIN_CACHE_MS,
} from "@/server/application/cached-login-status";
import type { RateLimitInfo } from "@/server/application/ports/agent-runner";
import type {
  FactoryStatus,
  LoginStatus,
} from "@/server/application/ports/factory-status";

const START = new Date("2026-12-07T09:00:00.000Z");
const LOGGED_IN: LoginStatus = {
  loggedIn: true,
  expiresAt: new Date("2026-12-27T09:00:00.000Z"),
};
const LOGGED_OUT: LoginStatus = { loggedIn: false, expiresAt: null };
const RATE_LIMIT: RateLimitInfo = {
  status: "allowed",
  resetsAt: null,
  limitType: "five_hour",
  observedAt: new Date("2026-12-03T09:00:00.000Z"),
  windows: [],
};

// 読むたびに、次の答えを順に返す偽の状態。`held` に並べた番号(1 から数える)の読み出しは、`release` を呼ぶまで返さない。
function setUp(
  answers: readonly (LoginStatus | undefined)[],
  held: readonly number[] = [],
) {
  let nowMs = START.getTime();
  const reads: (number | undefined)[] = [];
  const recorded: RateLimitInfo[] = [];
  const gates = new Map<number, () => void>();
  const inner: FactoryStatus = {
    async login(timeoutMs) {
      reads.push(timeoutMs);
      const number = reads.length;
      const answer = answers[number - 1];
      if (held.includes(number)) {
        await new Promise<void>((resolve) => gates.set(number, resolve));
      }
      return answer;
    },
    loginCommand: () => "claude auth login",
    lastRateLimit: () => ({ info: RATE_LIMIT, recordedAt: START }),
    recordRateLimit: (info) => {
      recorded.push(info);
    },
  };
  const status = createCachedLoginStatus(inner, {
    now: () => new Date(nowMs),
  });
  return {
    status,
    reads,
    recorded,
    release: (number: number) => gates.get(number)?.(),
    advance: (ms: number) => {
      nowMs += ms;
    },
  };
}

describe("createCachedLoginStatus", () => {
  test("reads the login once within the cache period", async () => {
    const { status, reads, advance } = setUp([LOGGED_IN, LOGGED_IN]);

    await status.login();
    advance(LOGIN_CACHE_MS - 1);
    await status.login();

    expect(reads).toHaveLength(1);
  });

  test("returns the cached answer within the period", async () => {
    const { status, advance } = setUp([LOGGED_IN]);

    await status.login();
    advance(1000);

    expect(await status.login()).toEqual(LOGGED_IN);
  });

  test("reads again once the cache period has passed", async () => {
    const { status, reads, advance } = setUp([LOGGED_IN, LOGGED_IN]);

    await status.login();
    advance(LOGIN_CACHE_MS);
    await status.login();

    expect(reads).toHaveLength(2);
  });

  test("passes the timeout to the read", async () => {
    const { status, reads } = setUp([LOGGED_IN]);

    await status.login(5000);

    expect(reads).toEqual([5000]);
  });

  test.each([
    ["a logged out answer", LOGGED_OUT],
    ["an unread answer", undefined],
  ])("does not reuse %s", async (_case, answer) => {
    const { status, reads } = setUp([answer, LOGGED_IN]);

    await status.login();
    await status.login();

    expect(reads).toHaveLength(2);
  });

  test("returns the answer it read even when it does not keep it", async () => {
    const { status } = setUp([LOGGED_OUT]);

    expect(await status.login()).toEqual(LOGGED_OUT);
  });

  test("reads again once the cached login has expired", async () => {
    const expiring: LoginStatus = {
      loggedIn: true,
      expiresAt: new Date(START.getTime() + 10_000),
    };
    const { status, reads, advance } = setUp([expiring, LOGGED_IN]);

    await status.login();
    advance(10_000);
    await status.login();

    expect(reads).toHaveLength(2);
  });

  test("reads again after forgetting the login", async () => {
    const { status, reads } = setUp([LOGGED_IN, LOGGED_IN]);

    await status.login();
    status.forgetLogin();
    await status.login();

    expect(reads).toHaveLength(2);
  });

  test("does not keep an answer read before the login was forgotten", async () => {
    const { status, reads, release } = setUp([LOGGED_IN, LOGGED_IN], [1]);
    const reading = status.login();
    status.forgetLogin();
    release(1);
    await reading;

    await status.login();

    expect(reads).toHaveLength(2);
  });

  test("does not let an older read overwrite the answer of a newer read", async () => {
    // 1番目の読み出しが先に始まり、後に終わる。2番目は、ログインしていないと答えて、先に終わる。
    const { status, reads, release } = setUp([LOGGED_IN, LOGGED_OUT], [1]);
    const older = status.login();
    await status.login();
    release(1);
    await older;

    await status.login();

    expect(reads).toHaveLength(3);
  });

  test("keeps the answer of a newer read that finishes after an older one", async () => {
    const { status, reads, release } = setUp([LOGGED_OUT, LOGGED_IN], [2]);
    await status.login();
    const newer = status.login();
    release(2);
    await newer;

    await status.login();

    expect(reads).toHaveLength(2);
  });

  test("delegates the login command", () => {
    expect(setUp([]).status.loginCommand()).toBe("claude auth login");
  });

  test("delegates the last rate limit", () => {
    expect(setUp([]).status.lastRateLimit()?.info).toEqual(RATE_LIMIT);
  });

  test("delegates recording a rate limit", () => {
    const { status, recorded } = setUp([]);

    status.recordRateLimit(RATE_LIMIT);

    expect(recorded).toEqual([RATE_LIMIT]);
  });
});
