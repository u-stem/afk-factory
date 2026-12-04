import { describe, expect, test } from "bun:test";

import { createGetFactory } from "@/server/application/get-factory";
import type { RateLimitInfo } from "@/server/application/ports/agent-runner";
import type { Run } from "@/server/application/ports/run-repository";
import { MAX_FIXES } from "@/server/application/run-work-item-verify";
import { createStartBlocks } from "@/server/application/start-blocks";
import type { StartIdleReason } from "@/server/application/start-state";
import { DEFAULT_FACTORY_SETTINGS } from "@/server/domain/factory-settings";
import type { WorkItem } from "@/server/domain/work-item";

const NOW = new Date("2026-12-03T09:00:00.000Z");
const EXPIRES_AT = new Date("2027-01-03T09:00:00.000Z");

const USAGE: RateLimitInfo = {
  status: "allowed",
  resetsAt: null,
  fiveHourUtilization: 0.4,
  fiveHourResetsAt: NOW,
};

const RUNNING: Run = {
  id: "run-1",
  workItemId: "item-1",
  attempt: 1,
  repository: "acme/web",
  branch: "feature/afk-12",
  startedAt: NOW,
  startSha: null,
  phase: "preparing",
  fixCount: 0,
  result: "running",
  failureKind: null,
  failureDetail: null,
  failedCheck: null,
  finishedAt: null,
  activeMs: 0,
  costUsd: 0,
  sessionId: null,
  prNumber: null,
  prUrl: null,
  extensions: null,
  pauseReason: null,
  pausedAt: null,
  resumeAt: null,
  resumeRequestedAt: null,
  pausedMs: 0,
  defaultBranch: null,
};

function workItem(id: string): WorkItem {
  return {
    id,
    number: 12,
    title: `Title of ${id}`,
    kind: "feature",
    description: "",
    productId: null,
    repository: null,
    status: "running",
    createdAt: NOW,
    updatedAt: NOW,
    position: 0,
    effectiveProductId: null,
  };
}

const LOGIN_TIMEOUT_MS = 5000;
const LOGIN_CACHE_MS = 30 * 1000;
const LOGIN_COMMAND = "CLAUDE_CONFIG_DIR=/data/login claude auth login";

type LoginAnswer = { loggedIn: boolean; expiresAt: Date | null } | undefined;

const LOGGED_IN: LoginAnswer = { loggedIn: true, expiresAt: EXPIRES_AT };
const LOGGED_OUT: LoginAnswer = { loggedIn: false, expiresAt: null };

type Options = {
  running?: Run;
  usage?: RateLimitInfo | null;
  idleReason?: StartIdleReason | null;
  inReview?: number;
  paused?: number;
  /** 項目がないか、消えているとき。 */
  noItem?: boolean;
};

function setUp(options: Options = {}) {
  const loginTimeouts: (number | undefined)[] = [];
  // 次のログインの読み出しが返す答え。`hold` にすると、`release` を呼ぶまで返さない。`reject` にすると、答えずに投げる。
  const login: {
    answer: LoginAnswer;
    hold: boolean;
    reject: boolean;
    release: () => void;
  } = {
    answer: LOGGED_IN,
    hold: false,
    reject: false,
    release: () => undefined,
  };
  const clock = { now: NOW };
  const usage = options.usage === undefined ? USAGE : options.usage;
  const blocks = createStartBlocks();
  blocks.set("item-2", { reason: "missing_config", sha: "a".repeat(40) });
  const getFactory = createGetFactory({
    settings: { get: () => DEFAULT_FACTORY_SETTINGS },
    status: {
      login: async (timeoutMs) => {
        loginTimeouts.push(timeoutMs);
        if (login.reject) throw new Error("login read failed");
        const answer = login.answer;
        if (login.hold) {
          await new Promise<void>((resolve) => {
            login.release = resolve;
          });
        }
        return answer;
      },
      loginCommand: () => LOGIN_COMMAND,
      lastRateLimit: () =>
        usage === null ? null : { info: usage, recordedAt: NOW },
    },
    runs: { findRunning: () => options.running },
    workItems: {
      findById: (id) => (options.noItem === true ? undefined : workItem(id)),
      countByStatus: (status) =>
        status === "in_review"
          ? (options.inReview ?? 0)
          : status === "paused"
            ? (options.paused ?? 0)
            : 0,
    },
    blocks,
    state: { lastIdleReason: () => options.idleReason ?? null },
    clock: { now: () => clock.now },
    loginTimeoutMs: LOGIN_TIMEOUT_MS,
  });
  return { getFactory, loginTimeouts, clock, login };
}

/** 答えを返した後の、後片付け(答えの記録)まで進める。 */
async function settle(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 0));
}

describe("createGetFactory", () => {
  test("returns the state of the factory", async () => {
    const { getFactory } = setUp({
      running: RUNNING,
      idleReason: "busy",
      inReview: 2,
    });

    expect(await getFactory()).toEqual({
      settings: DEFAULT_FACTORY_SETTINGS,
      login: {
        loggedIn: true,
        expiresAt: EXPIRES_AT,
        command: LOGIN_COMMAND,
      },
      usage: USAGE,
      running: { id: "item-1", number: 12, title: "Title of item-1" },
      idleReason: "busy",
      inReviewCount: 2,
      pausedCount: 0,
      fixLimit: MAX_FIXES,
      blocked: [{ workItemId: "item-2", reason: "missing_config" }],
    });
  });

  test("counts the paused items", async () => {
    const { getFactory } = setUp({ paused: 2 });

    expect((await getFactory()).pausedCount).toBe(2);
  });

  test("returns no running work item without a running run", async () => {
    const { getFactory } = setUp();

    expect((await getFactory()).running).toBeNull();
  });

  test("returns no running work item when the item is gone", async () => {
    const { getFactory } = setUp({ running: RUNNING, noItem: true });

    expect((await getFactory()).running).toBeNull();
  });

  test("returns no usage before a rate limit is recorded", async () => {
    const { getFactory } = setUp({ usage: null });

    expect((await getFactory()).usage).toBeNull();
  });

  test("returns no idle reason when the last check started", async () => {
    const { getFactory } = setUp({ idleReason: null });

    expect((await getFactory()).idleReason).toBeNull();
  });

  test("reads the login within the time limit for the answer", async () => {
    const { getFactory, loginTimeouts } = setUp();

    await getFactory();

    expect(loginTimeouts).toEqual([LOGIN_TIMEOUT_MS]);
  });

  test("reuses the login answer within the cache time", async () => {
    const { getFactory, loginTimeouts, clock } = setUp();
    await getFactory();
    clock.now = new Date(NOW.getTime() + LOGIN_CACHE_MS - 1);

    await getFactory();

    expect(loginTimeouts).toHaveLength(1);
  });

  test("reads the login again once the cache time has passed", async () => {
    const { getFactory, loginTimeouts, clock } = setUp();
    await getFactory();
    clock.now = new Date(NOW.getTime() + LOGIN_CACHE_MS);

    await getFactory();

    expect(loginTimeouts).toHaveLength(2);
  });

  test("reads the login once for calls that overlap", async () => {
    const { getFactory, loginTimeouts } = setUp();

    await Promise.all([getFactory(), getFactory()]);

    expect(loginTimeouts).toHaveLength(1);
  });

  test("answers with the last login while it reads the login again", async () => {
    const { getFactory, clock, login } = setUp();
    await getFactory();
    clock.now = new Date(NOW.getTime() + LOGIN_CACHE_MS);
    login.answer = LOGGED_OUT;
    login.hold = true;

    const factory = await getFactory();

    expect(factory.login.loggedIn).toBe(true);
  });

  test("answers with the new login once the read again finishes", async () => {
    const { getFactory, clock, login } = setUp();
    await getFactory();
    clock.now = new Date(NOW.getTime() + LOGIN_CACHE_MS);
    login.answer = LOGGED_OUT;
    await getFactory();
    await settle();

    const factory = await getFactory();

    expect(factory.login.loggedIn).toBe(false);
  });

  test("keeps the last login when a read again cannot read it", async () => {
    const { getFactory, clock, login } = setUp();
    await getFactory();
    clock.now = new Date(NOW.getTime() + LOGIN_CACHE_MS);
    login.answer = undefined;
    await getFactory();
    await settle();

    const factory = await getFactory();

    expect(factory.login.loggedIn).toBe(true);
  });

  test("keeps the last login when a read again rejects", async () => {
    const { getFactory, clock, login } = setUp();
    await getFactory();
    clock.now = new Date(NOW.getTime() + LOGIN_CACHE_MS);
    login.reject = true;
    await getFactory();
    await settle();

    const factory = await getFactory();

    expect(factory.login.loggedIn).toBe(true);
  });

  test("reads the login again after a read rejects", async () => {
    const { getFactory, clock, login, loginTimeouts } = setUp();
    await getFactory();
    clock.now = new Date(NOW.getTime() + LOGIN_CACHE_MS);
    login.reject = true;
    await getFactory();
    await settle();
    login.reject = false;
    clock.now = new Date(NOW.getTime() + 2 * LOGIN_CACHE_MS);

    await getFactory();

    expect(loginTimeouts).toHaveLength(3);
  });

  test("answers logged out when the first read rejects", async () => {
    const { getFactory, login } = setUp();
    login.reject = true;

    const factory = await getFactory();

    expect(factory.login.loggedIn).toBe(false);
  });

  test("answers logged out when the first read cannot read the login", async () => {
    const { getFactory, login } = setUp();
    login.answer = undefined;

    const factory = await getFactory();

    expect(factory.login.loggedIn).toBe(false);
  });

  test("waits for the read again when no login has been read yet", async () => {
    const { getFactory, clock, login } = setUp();
    login.answer = undefined;
    await getFactory();
    clock.now = new Date(NOW.getTime() + LOGIN_CACHE_MS);
    login.answer = LOGGED_IN;

    const factory = await getFactory();

    expect(factory.login.loggedIn).toBe(true);
  });
});
