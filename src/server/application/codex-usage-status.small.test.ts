import { describe, expect, test } from "bun:test";

import { createCodexUsageStatus } from "@/server/application/codex-usage-status";
import type { RateLimitInfo } from "@/server/application/ports/agent-runner";
import type { CodexUsage } from "@/server/application/ports/codex-usage";
import type { FactoryStatus } from "@/server/application/ports/factory-status";
import {
  DEFAULT_FACTORY_SETTINGS,
  type FactorySettings,
} from "@/server/domain/factory-settings";

const NOW = new Date("2027-01-02T04:49:00.000Z");
const BEFORE = new Date("2027-01-02T04:40:00.000Z");
const LATER = new Date("2027-01-02T09:00:00.000Z");

const CLAUDE_WINDOW = { key: "five_hour", utilization: 0.3, resetsAt: LATER };
const CODEX_WINDOW = {
  key: "codex_five_hour",
  utilization: 1,
  resetsAt: LATER,
};
const CLAUDE = {
  info: {
    status: "allowed_warning",
    resetsAt: LATER,
    limitType: "five_hour",
    observedAt: BEFORE,
    windows: [CLAUDE_WINDOW],
  },
  recordedAt: BEFORE,
} satisfies ReturnType<FactoryStatus["lastRateLimit"]>;
const CODEX = { windows: [CODEX_WINDOW], recordedAt: NOW };
const WITH_CODEX = { agentModel: "opus", reviewModel: "gpt-6-luna" } as const;

function setUp(options: {
  claude?: ReturnType<FactoryStatus["lastRateLimit"]>;
  codex?: ReturnType<CodexUsage["last"]>;
  settings?: Partial<FactorySettings>;
}) {
  const recorded: RateLimitInfo[] = [];
  const timeouts: (number | undefined)[] = [];
  const status = createCodexUsageStatus(
    {
      login: async (timeoutMs) => {
        timeouts.push(timeoutMs);
        return { loggedIn: true, expiresAt: LATER };
      },
      loginCommand: () => "claude auth login",
      lastRateLimit: () => options.claude ?? null,
      recordRateLimit: (info) => recorded.push(info),
    },
    { last: () => options.codex ?? null },
    {
      get: () => ({
        ...DEFAULT_FACTORY_SETTINGS,
        ...(options.settings ?? WITH_CODEX),
      }),
    },
  );
  return { status, recorded, timeouts };
}

describe("createCodexUsageStatus", () => {
  test("puts the windows of codex after those of claude, and keeps the state of claude", () => {
    const { status } = setUp({ claude: CLAUDE, codex: CODEX });

    expect(status.lastRateLimit()).toEqual({
      ...CLAUDE,
      info: { ...CLAUDE.info, windows: [CLAUDE_WINDOW, CODEX_WINDOW] },
    });
  });

  // 使い切った codex の枠を、上限に達した状態にすると、claude で動く作業まで一時停止のままになる。
  test("is not at the limit when only codex used up its window", () => {
    const { status } = setUp({ codex: CODEX });

    expect(status.lastRateLimit()).toEqual({
      info: {
        status: "allowed",
        resetsAt: null,
        limitType: null,
        observedAt: NOW,
        windows: [CODEX_WINDOW],
      },
      recordedAt: NOW,
    });
  });

  test.each([
    [
      "the settings choose only models of claude",
      { codex: CODEX, settings: {} },
    ],
    ["codex told nothing yet", {}],
  ])("leaves the state of claude as it is when %s", (_case, options) => {
    const { status } = setUp({ claude: CLAUDE, ...options });

    expect(status.lastRateLimit()).toBe(CLAUDE);
  });

  test("hands the rest to the status of claude", async () => {
    const { status, recorded, timeouts } = setUp({});

    status.recordRateLimit(CLAUDE.info);

    expect([await status.login(5), status.loginCommand()]).toEqual([
      { loggedIn: true, expiresAt: LATER },
      "claude auth login",
    ]);
    expect([recorded, timeouts]).toEqual([[CLAUDE.info], [5]]);
  });
});
