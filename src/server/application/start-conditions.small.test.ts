import { describe, expect, test } from "bun:test";

import type { RateLimitInfo } from "@/server/application/ports/agent-runner";
import {
  automatedWorkIdle,
  queuedRequestWillStart,
  usageIdle,
} from "@/server/application/start-conditions";
import { DEFAULT_FACTORY_SETTINGS } from "@/server/domain/factory-settings";

const NOW = new Date("2026-12-10T09:00:00.000Z");
const LATER = new Date("2026-12-10T12:00:00.000Z");

const SETTINGS = { ...DEFAULT_FACTORY_SETTINGS, autoRun: true };

// 週の枠が、新しく着手しない使用率を超えている。
const OVER_THRESHOLD: RateLimitInfo = {
  status: "allowed_warning",
  resetsAt: null,
  limitType: "seven_day",
  windows: [{ key: "seven_day", utilization: 0.99, resetsAt: LATER }],
};

// 利用の上限に達して、解除の時刻がまだ来ていない。
const LIMITED: RateLimitInfo = {
  status: "rejected",
  resetsAt: LATER,
  limitType: "seven_day",
  windows: [{ key: "seven_day", utilization: 1, resetsAt: LATER }],
};

function recorded(info: RateLimitInfo | null) {
  return info === null ? null : { info, recordedAt: NOW };
}

describe("usageIdle", () => {
  test("is nothing without a recorded limit", () => {
    expect(
      usageIdle({
        rateLimit: null,
        settings: SETTINGS,
        paused: [],
        human: false,
        now: NOW,
      }),
    ).toBeUndefined();
  });

  test("holds back work that nobody asked for above the threshold", () => {
    expect(
      usageIdle({
        rateLimit: recorded(OVER_THRESHOLD),
        settings: SETTINGS,
        paused: [],
        human: false,
        now: NOW,
      }),
    ).toBe("usage_threshold");
  });

  test("does not hold back the work of a human above the threshold", () => {
    expect(
      usageIdle({
        rateLimit: recorded(OVER_THRESHOLD),
        settings: SETTINGS,
        paused: [],
        human: true,
        now: NOW,
      }),
    ).toBeUndefined();
  });

  test("holds back every kind of work while the usage limit holds", () => {
    expect(
      usageIdle({
        rateLimit: recorded(LIMITED),
        settings: SETTINGS,
        paused: [],
        human: true,
        now: NOW,
      }),
    ).toBe("usage_limited");
  });
});

describe("automatedWorkIdle", () => {
  const OPEN = {
    rateLimit: null,
    settings: SETTINGS,
    paused: [],
    now: NOW,
  } as const;

  test("is nothing when auto run is on and the usage allows", () => {
    expect(automatedWorkIdle(OPEN)).toBeUndefined();
  });

  test("tells that auto run is off, before the usage", () => {
    expect(
      automatedWorkIdle({
        ...OPEN,
        settings: { ...SETTINGS, autoRun: false },
        rateLimit: recorded(OVER_THRESHOLD),
      }),
    ).toBe("auto_run_off");
  });

  test("tells that the usage threshold is reached", () => {
    expect(
      automatedWorkIdle({ ...OPEN, rateLimit: recorded(OVER_THRESHOLD) }),
    ).toBe("usage_threshold");
  });

  test("tells that the usage limit holds", () => {
    expect(automatedWorkIdle({ ...OPEN, rateLimit: recorded(LIMITED) })).toBe(
      "usage_limited",
    );
  });
});

describe("queuedRequestWillStart", () => {
  const AUTO = [{ kind: "auto_conflict" }] as const;

  test("starts a request of the factory when nothing holds it", () => {
    expect(
      queuedRequestWillStart({
        entries: AUTO,
        automatedIdle: undefined,
        accessBlocked: false,
      }),
    ).toBe(true);
  });

  test.each(["auto_run_off", "usage_limited", "usage_threshold"] as const)(
    "does not start a request of the factory while %s",
    (automatedIdle) => {
      expect(
        queuedRequestWillStart({
          entries: AUTO,
          automatedIdle,
          accessBlocked: false,
        }),
      ).toBe(false);
    },
  );

  test("does not start a request of the factory while the repository cannot be used", () => {
    expect(
      queuedRequestWillStart({
        entries: AUTO,
        automatedIdle: undefined,
        accessBlocked: true,
      }),
    ).toBe(false);
  });

  test("does not start a request of GitHub comments while auto run is off", () => {
    expect(
      queuedRequestWillStart({
        entries: [{ kind: "issue_comment" }],
        automatedIdle: "auto_run_off",
        accessBlocked: false,
      }),
    ).toBe(false);
  });

  test("starts a request of review findings when nothing holds it", () => {
    expect(
      queuedRequestWillStart({
        entries: [{ kind: "review_finding" }],
        automatedIdle: undefined,
        accessBlocked: false,
      }),
    ).toBe(true);
  });

  test.each(["auto_run_off", "usage_limited", "usage_threshold"] as const)(
    "does not start a request of review findings while %s",
    (automatedIdle) => {
      expect(
        queuedRequestWillStart({
          entries: [{ kind: "review_finding" }, { kind: "review_finding" }],
          automatedIdle,
          accessBlocked: false,
        }),
      ).toBe(false);
    },
  );

  test.each(["screen", "conflict"] as const)(
    "starts a request that holds an entry %s whatever holds the automatic work",
    (kind) => {
      expect(
        queuedRequestWillStart({
          entries: [...AUTO, { kind }],
          automatedIdle: "usage_threshold",
          accessBlocked: false,
        }),
      ).toBe(true);
    },
  );

  test.each(["screen", "conflict"] as const)(
    "does not start a request that holds an entry %s while the repository cannot be used",
    (kind) => {
      expect(
        queuedRequestWillStart({
          entries: [{ kind }],
          automatedIdle: undefined,
          accessBlocked: true,
        }),
      ).toBe(false);
    },
  );
});
