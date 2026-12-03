import { describe, expect, test } from "bun:test";

import { createGetFactory } from "@/server/application/get-factory";
import type { RateLimitInfo } from "@/server/application/ports/agent-runner";
import type { Run } from "@/server/application/ports/run-repository";
import { createStartBlocks } from "@/server/application/start-blocks";
import { DEFAULT_FACTORY_SETTINGS } from "@/server/domain/factory-settings";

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

const LOGIN_TIMEOUT_MS = 5000;

function setUp(
  running: Run | undefined,
  usage: RateLimitInfo | null = USAGE,
  loginTimeouts: (number | undefined)[] = [],
) {
  const blocks = createStartBlocks();
  blocks.set("item-2", { reason: "missing_config", sha: "a".repeat(40) });
  return createGetFactory({
    settings: { get: () => DEFAULT_FACTORY_SETTINGS },
    status: {
      login: async (timeoutMs) => {
        loginTimeouts.push(timeoutMs);
        return { loggedIn: true, expiresAt: EXPIRES_AT };
      },
      lastRateLimit: () =>
        usage === null ? null : { info: usage, recordedAt: NOW },
    },
    runs: { findRunning: () => running },
    blocks,
    loginTimeoutMs: LOGIN_TIMEOUT_MS,
  });
}

describe("createGetFactory", () => {
  test("returns the state of the factory", async () => {
    const getFactory = setUp(RUNNING);

    expect(await getFactory()).toEqual({
      settings: DEFAULT_FACTORY_SETTINGS,
      login: { loggedIn: true, expiresAt: EXPIRES_AT },
      usage: USAGE,
      runningWorkItemId: "item-1",
      blocked: [{ workItemId: "item-2", reason: "missing_config" }],
    });
  });

  test("returns no running work item without a running run", async () => {
    const getFactory = setUp(undefined);

    expect((await getFactory()).runningWorkItemId).toBeNull();
  });

  test("returns no usage before a rate limit is recorded", async () => {
    const getFactory = setUp(RUNNING, null);

    expect((await getFactory()).usage).toBeNull();
  });

  test("reads the login within the time limit for the answer", async () => {
    const timeouts: (number | undefined)[] = [];
    const getFactory = setUp(RUNNING, USAGE, timeouts);

    await getFactory();

    expect(timeouts).toEqual([LOGIN_TIMEOUT_MS]);
  });
});
