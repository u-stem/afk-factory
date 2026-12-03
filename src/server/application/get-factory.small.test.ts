import { describe, expect, test } from "bun:test";

import { createGetFactory } from "@/server/application/get-factory";
import type { RateLimitInfo } from "@/server/application/ports/agent-runner";
import type { Run } from "@/server/application/ports/run-repository";
import { MAX_FIXES } from "@/server/application/run-work-item-verify";
import { createStartBlocks } from "@/server/application/start-blocks";
import type { StartIdleReason } from "@/server/application/start-next-work-item";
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

type Options = {
  running?: Run;
  usage?: RateLimitInfo | null;
  idleReason?: StartIdleReason | null;
  inReview?: number;
  /** 項目がないか、消えているとき。 */
  noItem?: boolean;
};

function setUp(options: Options = {}) {
  const loginTimeouts: (number | undefined)[] = [];
  const clock = { now: NOW };
  const usage = options.usage === undefined ? USAGE : options.usage;
  const blocks = createStartBlocks();
  blocks.set("item-2", { reason: "missing_config", sha: "a".repeat(40) });
  const getFactory = createGetFactory({
    settings: { get: () => DEFAULT_FACTORY_SETTINGS },
    status: {
      login: async (timeoutMs) => {
        loginTimeouts.push(timeoutMs);
        return { loggedIn: true, expiresAt: EXPIRES_AT };
      },
      loginCommand: () => LOGIN_COMMAND,
      lastRateLimit: () =>
        usage === null ? null : { info: usage, recordedAt: NOW },
    },
    runs: { findRunning: () => options.running },
    workItems: {
      findById: (id) => (options.noItem === true ? undefined : workItem(id)),
      countByStatus: (status) =>
        status === "in_review" ? (options.inReview ?? 0) : 0,
    },
    blocks,
    state: { lastIdleReason: () => options.idleReason ?? null },
    clock: { now: () => clock.now },
    loginTimeoutMs: LOGIN_TIMEOUT_MS,
  });
  return { getFactory, loginTimeouts, clock };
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
      fixLimit: MAX_FIXES,
      blocked: [{ workItemId: "item-2", reason: "missing_config" }],
    });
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
});
