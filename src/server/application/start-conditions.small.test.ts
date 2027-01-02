import { describe, expect, test } from "bun:test";

import { toPausedRuns } from "@/server/application/paused-run.test-support";
import type { RateLimitInfo } from "@/server/application/ports/agent-runner";
import { createRunFixture } from "@/server/application/run-fixture.test-support";
import {
  automatedWorkIdle,
  automaticStartRoute,
  autoRunIdle,
  humanWorkRoute,
  idleWhileRunning,
  loginIdle,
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
  observedAt: new Date("2026-12-03T09:00:00.000Z"),
  windows: [{ key: "seven_day", utilization: 0.99, resetsAt: LATER }],
};

// 利用の上限に達して、解除の時刻がまだ来ていない。
const LIMITED: RateLimitInfo = {
  status: "rejected",
  resetsAt: LATER,
  limitType: "seven_day",
  observedAt: new Date("2026-12-03T09:00:00.000Z"),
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

  test.each([
    ["GPT is chosen", "gpt-6-luna", "usage_limited"],
    ["only Claude is used", null, undefined],
  ] as const)(
    "waits for the limit of codex only while %s",
    (_case, reviewModel, expected) => {
      const paused = toPausedRuns([
        {
          ...createRunFixture(NOW)(),
          result: "paused",
          pauseReason: "usage_limit",
          pausedAt: NOW,
          resumeAt: LATER,
          lastRequestedModel: "gpt-6-luna",
        },
      ]);
      expect(
        usageIdle({
          rateLimit: null,
          settings: { ...SETTINGS, agentModel: "opus", reviewModel },
          paused,
          human: true,
          now: NOW,
        }),
      ).toBe(expected);
    },
  );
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

describe("autoRunIdle", () => {
  test.each([
    [false, false, "auto_run_off"],
    [false, true, undefined],
    [true, false, undefined],
    [true, true, undefined],
  ] as const)(
    "autoRun %p, humanWork %p gives %p",
    (autoRun, humanWork, expected) => {
      expect(autoRunIdle({ autoRun, humanWork })).toBe(expected);
    },
  );
});

describe("idleWhileRunning", () => {
  test.each([
    ["auto run off and no human work", false, false, "auto_run_off"],
    ["auto run off and human work", false, true, "busy"],
    ["auto run on and no human work", true, false, "busy"],
    ["auto run on and human work", true, true, "busy"],
  ] as const)(
    "gives the reason of a full slot (%s)",
    (_case, autoRun, humanWork, expected) => {
      expect(
        idleWhileRunning({
          autoRun,
          humanWork,
          updatePending: false,
          workWaiting: true,
        }),
      ).toBe(expected);
    },
  );

  test.each([
    ["auto run off and no human work", false, false, "auto_run_off"],
    ["auto run off and human work", false, true, "update_pending"],
    ["auto run on and no human work", true, false, "update_pending"],
    ["auto run on and human work", true, true, "update_pending"],
  ] as const)(
    "gives update_pending while an automatic update can be reserved (%s)",
    (_case, autoRun, humanWork, expected) => {
      expect(
        idleWhileRunning({
          autoRun,
          humanWork,
          updatePending: true,
          workWaiting: true,
        }),
      ).toBe(expected);
    },
  );

  test.each([
    ["auto run off and human work", false, true],
    ["auto run on and no human work", true, false],
  ] as const)(
    "gives busy while an update could be reserved but nothing waits to start (%s)",
    (_case, autoRun, humanWork) => {
      expect(
        idleWhileRunning({
          autoRun,
          humanWork,
          updatePending: true,
          workWaiting: false,
        }),
      ).toBe("busy");
    },
  );
});

describe("loginIdle", () => {
  const EXPIRED = new Date(NOW.getTime() - 1);
  const VALID = new Date(NOW.getTime() + 1);

  test.each([
    ["unreadable", undefined, "not_logged_in"],
    ["logged out", { loggedIn: false, expiresAt: null }, "not_logged_in"],
    [
      "logged out with an expiry",
      { loggedIn: false, expiresAt: VALID },
      "not_logged_in",
    ],
    ["without an expiry", { loggedIn: true, expiresAt: null }, undefined],
    ["before the expiry", { loggedIn: true, expiresAt: VALID }, undefined],
    [
      "after the expiry",
      { loggedIn: true, expiresAt: EXPIRED },
      "login_expired",
    ],
    ["at the expiry", { loggedIn: true, expiresAt: NOW }, "login_expired"],
  ] as const)("%s gives %p", (_name, login, expected) => {
    expect(loginIdle({ login, now: NOW })).toBe(expected);
  });
});

describe("humanWorkRoute", () => {
  // humanWork, automatedRevisionWaiting, usage, 期待する決め
  const TABLE = [
    [false, false, undefined, { route: "automatic" }],
    [false, false, "usage_limited", { route: "automatic" }],
    [false, false, "usage_threshold", { route: "automatic" }],
    [true, false, undefined, { route: "human_work" }],
    [false, true, undefined, { route: "human_work" }],
    [true, true, undefined, { route: "human_work" }],
    [true, false, "usage_limited", { route: "idle", reason: "usage_limited" }],
    [false, true, "usage_limited", { route: "idle", reason: "usage_limited" }],
    [
      true,
      true,
      "usage_threshold",
      { route: "idle", reason: "usage_threshold" },
    ],
  ] as const;

  test.each(TABLE)(
    "humanWork %p, automatedRevisionWaiting %p, usage %p gives %p",
    (humanWork, automatedRevisionWaiting, usage, expected) => {
      expect(
        humanWorkRoute({ humanWork, automatedRevisionWaiting, usage }),
      ).toEqual(expected);
    },
  );
});

describe("automaticStartRoute", () => {
  const OPEN = {
    openPullRequests: 0,
    unansweredInputs: 0,
    gateReviews: 0,
    reviewBacklogLimit: 3,
    resultFlowToStart: () => false,
    usage: undefined,
  } as const;

  test("goes on to the candidates below the limit", () => {
    expect(automaticStartRoute({ ...OPEN, openPullRequests: 2 })).toEqual({
      route: "candidates",
      backlogFull: false,
    });
  });

  test("counts the three kinds of waiting for a person together", () => {
    expect(
      automaticStartRoute({
        ...OPEN,
        openPullRequests: 1,
        unansweredInputs: 1,
        gateReviews: 1,
      }),
    ).toEqual({ route: "idle", reason: "review_backlog" });
  });

  test("holds back at the limit exactly", () => {
    expect(automaticStartRoute({ ...OPEN, openPullRequests: 3 })).toEqual({
      route: "idle",
      reason: "review_backlog",
    });
  });

  test("goes on above the limit when a result flow can start", () => {
    expect(
      automaticStartRoute({
        ...OPEN,
        openPullRequests: 5,
        resultFlowToStart: () => true,
      }),
    ).toEqual({ route: "candidates", backlogFull: true });
  });

  test("tells the usage when nothing waits for review", () => {
    expect(automaticStartRoute({ ...OPEN, usage: "usage_threshold" })).toEqual({
      route: "idle",
      reason: "usage_threshold",
    });
  });

  test("does not look for a result flow below the limit", () => {
    let looked = false;
    automaticStartRoute({
      ...OPEN,
      usage: "usage_limited",
      resultFlowToStart: () => {
        looked = true;
        return false;
      },
    });
    expect(looked).toBe(false);
  });

  test("looks for a result flow at the limit", () => {
    let looked = false;
    automaticStartRoute({
      ...OPEN,
      openPullRequests: 3,
      resultFlowToStart: () => {
        looked = true;
        return false;
      },
    });
    expect(looked).toBe(true);
  });

  test("tells the backlog before the usage when both hold", () => {
    expect(
      automaticStartRoute({
        ...OPEN,
        openPullRequests: 3,
        usage: "usage_limited",
      }),
    ).toEqual({ route: "idle", reason: "review_backlog" });
  });

  test("tells the usage at the limit when a result flow can start", () => {
    expect(
      automaticStartRoute({
        ...OPEN,
        openPullRequests: 3,
        resultFlowToStart: () => true,
        usage: "usage_limited",
      }),
    ).toEqual({ route: "idle", reason: "usage_limited" });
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
