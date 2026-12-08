import { describe, expect, test } from "bun:test";

import type { ConfigDraft } from "@/server/domain/config-draft";
import {
  canApprove,
  canCancelVerification,
  canDismiss,
  canRedraft,
  canRequeueAfterCi,
  closesWhenConfigFound,
  compareByAge,
  DETAIL_CUT_MARK,
  interruptionPlan,
  isQueued,
  itemPreparation,
  MAX_FAILURE_DETAIL_LENGTH,
  newAttempt,
  type Preparation,
  preparationView,
  previousAttempt,
  previousDraft,
  shownDraft,
} from "@/server/domain/repository-preparation";

const NOW = new Date("2026-12-07T09:00:00.000Z");
const WEB = { githubId: "R_1", fullName: "acme/web" };
const API = { githubId: "R_2", fullName: "acme/api" };
const DRAFT: ConfigDraft = {
  setup: [],
  checks: [{ name: "test", run: "bun test", source: null, reason: "tests" }],
  prTemplate: null,
  protectedPaths: [],
  excluded: [],
  removedChecks: [],
  reviewPoints: [],
  claudeMd: null,
};

function attempt(
  id: string,
  overrides: Partial<Preparation> = {},
): Preparation {
  return {
    ...newAttempt({
      id,
      repository: WEB,
      trigger: "auto",
      baseSha: "a".repeat(40),
      now: NOW,
    }),
    ...overrides,
  };
}

describe("newAttempt", () => {
  test("starts a queued attempt without a base commit", () => {
    expect(
      newAttempt({
        id: "p1",
        repository: WEB,
        trigger: "human",
        baseSha: null,
        now: NOW,
      }),
    ).toEqual({
      id: "p1",
      githubId: "R_1",
      fullName: "acme/web",
      trigger: "human",
      state: "drafting",
      version: 0,
      draft: null,
      baseSha: null,
      sessionId: null,
      costUsd: null,
      activeMs: 0,
      failureKind: null,
      failureDetail: null,
      approval: null,
      approvalClaudeMd: false,
      verifiedSha: null,
      commitSha: null,
      verification: null,
      notice: null,
      branch: null,
      prNumber: null,
      prUrl: null,
      createdAt: NOW,
      updatedAt: NOW,
      finishedAt: null,
    });
  });
});

describe("isQueued", () => {
  test.each([
    ["drafting without a base commit", attempt("p", { baseSha: null }), true],
    ["drafting with a base commit", attempt("p"), false],
    [
      "failed without a base commit",
      attempt("p", { baseSha: null, state: "failed" }),
      false,
    ],
  ])("tells a queued attempt (%s)", (_case, preparation, queued) => {
    expect(isQueued(preparation)).toBe(queued);
  });
});

describe("compareByAge", () => {
  const LATER = new Date("2026-12-07T09:00:00.001Z");

  test.each([
    ["created earlier", attempt("p9"), attempt("p1", { createdAt: LATER }), -1],
    ["created later", attempt("p1", { createdAt: LATER }), attempt("p9"), 1],
    ["same time, smaller ID", attempt("p1"), attempt("p2"), -1],
    ["same time, larger ID", attempt("p2"), attempt("p1"), 1],
    ["the same attempt", attempt("p1"), attempt("p1"), 0],
  ])("orders attempts by age (%s)", (_case, a, b, sign) => {
    expect(Math.sign(compareByAge(a, b))).toBe(sign);
  });
});

describe("previousDraft", () => {
  test("picks the newest draft of the repository", () => {
    const rows = [
      attempt("p1", { draft: DRAFT }),
      attempt("p2", { state: "failed" }),
    ];
    expect(previousDraft(WEB, rows)).toEqual(DRAFT);
  });

  test("is null when no attempt has a draft", () => {
    expect(previousDraft(WEB, [attempt("p1")])).toBeNull();
  });

  test("skips the draft of a failed attempt", () => {
    const rows = [
      attempt("p1", { draft: DRAFT }),
      attempt("p2", {
        state: "failed",
        failureKind: "no_checks",
        draft: { ...DRAFT, checks: [] },
      }),
    ];
    expect(previousDraft(WEB, rows)).toEqual(DRAFT);
  });

  test("skips the draft of a failed attempt that was later marked done", () => {
    const rows = [
      attempt("p1", { draft: DRAFT }),
      attempt("p2", {
        state: "done",
        failureKind: "no_checks",
        draft: { ...DRAFT, checks: [] },
      }),
    ];
    expect(previousDraft(WEB, rows)).toEqual(DRAFT);
  });
});

describe("previousAttempt", () => {
  test("picks the attempt right before the started one", () => {
    const started = attempt("p3");
    const rows = [attempt("p1"), attempt("p2"), started];
    expect(previousAttempt(started, rows)?.id).toBe("p2");
  });

  test("skips attempts of other repositories", () => {
    const started = attempt("p3");
    const rows = [
      attempt("p1"),
      attempt("p2", { githubId: API.githubId, fullName: API.fullName }),
      started,
    ];
    expect(previousAttempt(started, rows)?.id).toBe("p1");
  });

  test("ignores attempts after the started one", () => {
    const started = attempt("p1");
    expect(previousAttempt(started, [started, attempt("p2")])).toBeUndefined();
  });

  test("is undefined when the started attempt is not in rows", () => {
    expect(previousAttempt(attempt("p2"), [attempt("p1")])).toBeUndefined();
  });
});

describe("interruptionPlan", () => {
  test.each([
    [0, "restart"],
    [2, "restart"],
    [3, "fail"],
  ] as const)("restarts until the cap (%i discarded before)", (count, plan) => {
    const discarded = Array.from({ length: count }, (_, index) =>
      attempt(`d${index}`, { state: "discarded" }),
    );
    const interrupted = attempt("now");
    expect(
      interruptionPlan(interrupted, [
        attempt("old", { state: "failed" }),
        ...discarded,
        interrupted,
      ]),
    ).toBe(plan);
  });

  test("fails when only discarded attempts come before it", () => {
    const interrupted = attempt("now");
    const rows = [
      attempt("d1", { state: "discarded" }),
      attempt("d2", { state: "discarded" }),
      attempt("d3", { state: "discarded" }),
      interrupted,
    ];
    expect(interruptionPlan(interrupted, rows)).toBe("fail");
  });

  test("counts only the discarded attempts right before it", () => {
    const interrupted = attempt("now");
    const rows = [
      attempt("d1", { state: "discarded" }),
      attempt("d2", { state: "discarded" }),
      attempt("d3", { state: "discarded" }),
      attempt("f", { state: "dismissed" }),
      interrupted,
    ];
    expect(interruptionPlan(interrupted, rows)).toBe("restart");
  });

  test("throws when the interrupted attempt is not in the rows", () => {
    expect(() => interruptionPlan(attempt("now"), [attempt("other")])).toThrow(
      "Interrupted attempt now is not in rows",
    );
  });

  test("ignores the attempts of other repositories", () => {
    const interrupted = attempt("now");
    const rows = [
      attempt("a1", { ...API, state: "discarded" }),
      attempt("a2", { ...API, state: "discarded" }),
      attempt("a3", { ...API, state: "discarded" }),
      interrupted,
    ];
    expect(interruptionPlan(interrupted, rows)).toBe("restart");
  });
});

describe("closesWhenConfigFound", () => {
  test.each([
    ["awaiting approval", attempt("p", { state: "awaiting_approval" }), true],
    ["queued", attempt("p", { baseSha: null }), true],
    ["dismissed", attempt("p", { state: "dismissed" }), true],
    ["failed", attempt("p", { state: "failed" }), true],
    ["drafting", attempt("p"), false],
    ["done", attempt("p", { state: "done" }), false],
    ["discarded", attempt("p", { state: "discarded" }), false],
  ])(
    "closes only attempts that no agent is working on and are not closed (%s)",
    (_case, latest, closes) => {
      expect(closesWhenConfigFound(latest)).toBe(closes);
    },
  );
});

describe("canRedraft", () => {
  test.each([
    ["awaiting approval", "awaiting_approval", true],
    ["dismissed", "dismissed", true],
    ["failed", "failed", true],
    ["drafting", "drafting", false],
    ["done", "done", false],
    ["in review", "in_review", false],
  ] as const)(
    "allows a redraft from a settled attempt (%s)",
    (_case, state, allowed) => {
      expect(
        canRedraft(
          attempt("p", { state, version: 1 }),
          { preparationId: "p", version: 1 },
          false,
        ),
      ).toBe(allowed);
    },
  );

  test.each([
    ["done", true, true],
    ["done", false, false],
    ["in_review", true, false],
  ] as const)(
    "allows a redraft from %s only when the config file is missing (missing: %s)",
    (state, configMissing, allowed) => {
      expect(
        canRedraft(
          attempt("p", { state, version: 1 }),
          { preparationId: "p", version: 1 },
          configMissing,
        ),
      ).toBe(allowed);
    },
  );

  test("refuses an attempt that the screen did not show", () => {
    expect(
      canRedraft(
        attempt("p", { state: "failed", version: 2 }),
        { preparationId: "p", version: 1 },
        false,
      ),
    ).toBe(false);
  });
});

describe("canDismiss", () => {
  test("allows dismissing the shown draft", () => {
    expect(
      canDismiss(attempt("p", { state: "awaiting_approval", version: 1 }), {
        preparationId: "p",
        version: 1,
      }),
    ).toBe(true);
  });

  test("refuses another attempt", () => {
    expect(
      canDismiss(attempt("p", { state: "awaiting_approval", version: 1 }), {
        preparationId: "q",
        version: 1,
      }),
    ).toBe(false);
  });

  test("refuses an attempt that is not awaiting approval", () => {
    expect(
      canDismiss(attempt("p", { state: "failed", version: 1 }), {
        preparationId: "p",
        version: 1,
      }),
    ).toBe(false);
  });
});

describe("preparationView", () => {
  test.each([
    ["no attempt", undefined, null],
    ["drafting", attempt("p"), { kind: "drafting", queued: false }],
    [
      "queued",
      attempt("p", { baseSha: null }),
      { kind: "drafting", queued: true },
    ],
    [
      "awaiting approval",
      attempt("p", { state: "awaiting_approval", version: 1, draft: DRAFT }),
      {
        kind: "awaiting_approval",
        id: "p",
        version: 1,
        draft: shownDraft(DRAFT, null, false),
        approval: null,
        notice: null,
      },
    ],
    [
      "dismissed",
      attempt("p", { state: "dismissed", version: 1 }),
      { kind: "dismissed", id: "p", version: 1 },
    ],
    [
      "failed",
      attempt("p", { state: "failed", failureKind: "timed_out" }),
      {
        kind: "failed",
        id: "p",
        version: 0,
        failureKind: "timed_out",
        excluded: [],
        detail: null,
        usage: null,
      },
    ],
    ["done", attempt("p", { state: "done" }), null],
    ["discarded", attempt("p", { state: "discarded" }), null],
  ] as const)("shows the latest attempt (%s)", (_case, latest, view) => {
    expect(preparationView(latest, false)).toEqual(view);
  });

  test("shows a failed attempt without a kind as an unexpected error", () => {
    expect(preparationView(attempt("p", { state: "failed" }), false)).toEqual({
      kind: "failed",
      id: "p",
      version: 0,
      failureKind: "unexpected_error",
      excluded: [],
      detail: null,
      usage: null,
    });
  });

  test("shows the commands left out of a failed draft", () => {
    const excluded: ConfigDraft["excluded"] = [
      {
        by: "factory",
        rule: "no_op",
        run: "git diff --check HEAD",
        reason: "whitespace",
      },
    ];
    const latest = attempt("p", {
      state: "failed",
      failureKind: "no_checks",
      draft: { ...DRAFT, checks: [], excluded },
    });

    expect(preparationView(latest, false)).toMatchObject({ excluded });
  });

  test.each([
    "agent_error",
    "extension_mismatch",
    "worktree_changed",
    "worktree_unavailable",
    "invalid_draft",
  ] as const)("shows the detail of a failed attempt (%s)", (failureKind) => {
    const latest = attempt("p", {
      state: "failed",
      failureKind,
      failureDetail: "the agent said no",
    });

    expect(preparationView(latest, false)).toMatchObject({
      detail: "the agent said no",
    });
  });

  test.each([
    "timed_out",
    "budget_exceeded",
    "access_no_push",
    "no_checks",
    "interrupted",
    "unexpected_error",
  ] as const)(
    "keeps the detail of a failed attempt back (%s)",
    (failureKind) => {
      const latest = attempt("p", {
        state: "failed",
        failureKind,
        failureDetail: "internal detail",
      });

      expect(preparationView(latest, false)).toMatchObject({ detail: null });
    },
  );

  test("cuts a long detail and marks the cut", () => {
    const latest = attempt("p", {
      state: "failed",
      failureKind: "agent_error",
      failureDetail: "x".repeat(MAX_FAILURE_DETAIL_LENGTH + 5),
    });

    expect(preparationView(latest, false)).toMatchObject({
      detail: `${"x".repeat(MAX_FAILURE_DETAIL_LENGTH)}${DETAIL_CUT_MARK}`,
    });
  });

  test("does not mark a detail of exactly the limit", () => {
    const latest = attempt("p", {
      state: "failed",
      failureKind: "agent_error",
      failureDetail: "x".repeat(MAX_FAILURE_DETAIL_LENGTH),
    });

    expect(preparationView(latest, false)).toMatchObject({
      detail: "x".repeat(MAX_FAILURE_DETAIL_LENGTH),
    });
  });

  test("cuts between characters, not inside a surrogate pair", () => {
    const latest = attempt("p", {
      state: "failed",
      failureKind: "agent_error",
      failureDetail: `${"x".repeat(MAX_FAILURE_DETAIL_LENGTH - 1)}😀😀`,
    });

    expect(preparationView(latest, false)).toMatchObject({
      detail: `${"x".repeat(MAX_FAILURE_DETAIL_LENGTH - 1)}😀${DETAIL_CUT_MARK}`,
    });
  });

  test.each([
    ["no detail", { failureDetail: null }],
    ["a blank detail", { failureDetail: " \n" }],
  ])("shows no detail for %s", (_case, change) => {
    const latest = attempt("p", {
      state: "failed",
      failureKind: "agent_error",
      ...change,
    });

    expect(preparationView(latest, false)).toMatchObject({ detail: null });
  });

  test.each([
    ["time and cost", { activeMs: 240_000, costUsd: 0.31 }, 240_000, 0.31],
    ["only time", { activeMs: 5_000, costUsd: null }, 5_000, null],
    ["only cost", { activeMs: 0, costUsd: 0.1 }, 0, 0.1],
  ])(
    "shows the usage of a failed attempt (%s)",
    (_case, used, activeMs, costUsd) => {
      const latest = attempt("p", { state: "failed", ...used });

      expect(preparationView(latest, false)).toMatchObject({
        usage: { activeMs, costUsd },
      });
    },
  );

  test("shows no usage for an attempt that did not run the agent", () => {
    const latest = attempt("p", {
      state: "failed",
      activeMs: 0,
      costUsd: null,
    });

    expect(preparationView(latest, false)).toMatchObject({ usage: null });
  });

  test("shows the pull request that brought the config in after done", () => {
    const latest = attempt("p", {
      state: "done",
      prNumber: 12,
      prUrl: "https://github.com/acme/web/pull/12",
      activeMs: 60_000,
      costUsd: 0.5,
    });

    expect(preparationView(latest, false)).toEqual({
      kind: "done",
      prNumber: 12,
      prUrl: "https://github.com/acme/web/pull/12",
    });
  });

  test("shows a missing config file after done instead of the pull request", () => {
    const latest = attempt("p", {
      state: "done",
      prNumber: 12,
      prUrl: "https://github.com/acme/web/pull/12",
    });

    expect(preparationView(latest, true)).toMatchObject({
      kind: "config_missing",
    });
  });

  test.each([
    ["without a number", { prNumber: null, prUrl: "https://x/1" }],
    ["without a url", { prNumber: 1, prUrl: null }],
  ] as const)("shows nothing after done %s", (_case, change) => {
    expect(
      preparationView(attempt("p", { state: "done", ...change }), false),
    ).toBeNull();
  });

  test("shows a missing config file when there is no attempt", () => {
    expect(preparationView(undefined, true)).toEqual({ kind: "no_draft" });
  });

  test("shows nothing without an attempt when the config file may exist", () => {
    expect(preparationView(undefined, false)).toBeNull();
  });

  test("shows nothing for an awaiting attempt without a draft", () => {
    expect(
      preparationView(attempt("p", { state: "awaiting_approval" }), false),
    ).toBeNull();
  });
});

describe("itemPreparation", () => {
  test.each([
    ["no view", null, null],
    [
      "drafting",
      { kind: "drafting", queued: false },
      { kind: "drafting", queued: false },
    ],
    [
      "queued",
      { kind: "drafting", queued: true },
      { kind: "drafting", queued: true },
    ],
    [
      "verify queued",
      { kind: "verify_queued", id: "p", version: 1 },
      { kind: "verify_queued" },
    ],
    ["verifying", { kind: "verifying" }, { kind: "verifying" }],
    [
      "in review",
      {
        kind: "in_review",
        prNumber: 12,
        prUrl: "https://github.com/acme/web/pull/12",
      },
      { kind: "in_review", prNumber: 12 },
    ],
    [
      "dismissed",
      { kind: "dismissed", id: "p", version: 1 },
      { kind: "dismissed" },
    ],
    [
      "failed",
      {
        kind: "failed",
        id: "p",
        version: 1,
        failureKind: "timed_out",
        excluded: [],
        detail: null,
        usage: null,
      },
      { kind: "failed" },
    ],
    [
      "config missing",
      { kind: "config_missing", id: "p", version: 1 },
      { kind: "config_missing" },
    ],
    ["no draft", { kind: "no_draft" }, { kind: "config_missing" }],
    [
      "done",
      {
        kind: "done",
        prNumber: 12,
        prUrl: "https://github.com/acme/web/pull/12",
        usage: null,
      },
      null,
    ],
  ] as const)("keeps only what an item needs (%s)", (_case, view, detail) => {
    expect(itemPreparation(view)).toEqual(detail);
  });

  test("leaves an awaiting draft to the start blocker", () => {
    const view = preparationView(
      attempt("p", { state: "awaiting_approval", draft: DRAFT }),
      false,
    );

    expect(itemPreparation(view)).toBeNull();
  });
});

describe("canApprove", () => {
  const shown = { preparationId: "p1", version: 1 };

  test.each([
    ["awaiting approval, same version", { state: "awaiting_approval" }, true],
    ["drafting", { state: "drafting" }, false],
    ["verify queued", { state: "verify_queued" }, false],
    ["other version", { state: "awaiting_approval", version: 2 }, false],
    ["other attempt", { state: "awaiting_approval", id: "p2" }, false],
  ] as const)("tells whether it can approve (%s)", (_case, change, can) => {
    expect(canApprove(attempt("p1", { version: 1, ...change }), shown)).toBe(
      can,
    );
  });
});

describe("canRequeueAfterCi", () => {
  const RETRYABLE: Partial<Preparation> = {
    state: "awaiting_approval",
    notice: { kind: "publish_failed", reason: "ci_blocked", detail: null },
    approval: { setup: [], checks: [], prTemplate: null, protectedPaths: [] },
    verifiedSha: "b".repeat(40),
    commitSha: "c".repeat(40),
    verification: { commands: [], claudeMd: { kind: "none" } },
  };

  test("accepts an attempt that stopped before the pull request because of the CI", () => {
    expect(canRequeueAfterCi(attempt("p", RETRYABLE))).toBe(true);
  });

  test.each([
    ["another state", { state: "verifying" }],
    ["no notice", { notice: null }],
    ["another notice", { notice: { kind: "unsynced" } }],
    [
      "another publish failure",
      {
        notice: { kind: "publish_failed", reason: "push_failed", detail: null },
      },
    ],
    [
      "a CI check that could not be read",
      {
        notice: {
          kind: "publish_failed",
          reason: "ci_blocked",
          detail: "could not check the CI: rate_limited",
        },
      },
    ],
    ["no approval", { approval: null }],
    ["no verified commit", { verifiedSha: null }],
    ["no commit", { commitSha: null }],
    ["no verification result", { verification: null }],
  ] as const)("refuses an attempt with %s", (_case, change) => {
    expect(canRequeueAfterCi(attempt("p", { ...RETRYABLE, ...change }))).toBe(
      false,
    );
  });
});

describe("canCancelVerification", () => {
  const shown = { preparationId: "p1", version: 1 };

  test.each([
    ["verify queued, same version", { state: "verify_queued" }, true],
    ["verifying", { state: "verifying" }, false],
    ["awaiting approval", { state: "awaiting_approval" }, false],
    ["other version", { state: "verify_queued", version: 2 }, false],
  ] as const)("tells whether it can cancel (%s)", (_case, change, can) => {
    expect(
      canCancelVerification(attempt("p1", { version: 1, ...change }), shown),
    ).toBe(can);
  });
});

describe("closesWhenConfigFound for verification states", () => {
  test.each([
    ["verify_queued", true],
    ["verifying", false],
    ["in_review", false],
  ] as const)("%s closes: %s", (state, closes) => {
    expect(closesWhenConfigFound(attempt("p", { state }))).toBe(closes);
  });
});

describe("preparationView for approval, verification and pull request states", () => {
  const APPROVAL = {
    setup: [],
    checks: [{ name: "test", run: "bun test --bail" }],
    prTemplate: null,
    protectedPaths: [],
  };
  const NOTICE = {
    kind: "leftover",
    phase: "setup",
    paths: ["a.txt"],
    truncated: false,
  } as const;

  test("shows the approval and the notice with the draft", () => {
    expect(
      preparationView(
        attempt("p", {
          state: "awaiting_approval",
          version: 2,
          draft: DRAFT,
          approval: APPROVAL,
          notice: NOTICE,
        }),
        false,
      ),
    ).toEqual({
      kind: "awaiting_approval",
      id: "p",
      version: 2,
      draft: shownDraft(DRAFT, APPROVAL, false),
      approval: APPROVAL,
      notice: NOTICE,
    });
  });

  test("shows the CLAUDE.md as included when the approval kept it", () => {
    const view = preparationView(
      attempt("p", {
        state: "awaiting_approval",
        version: 2,
        draft: { ...DRAFT, claudeMd: "# web\n" },
        approval: APPROVAL,
        approvalClaudeMd: true,
      }),
      false,
    );

    expect(
      view?.kind === "awaiting_approval" ? view.draft.claudeMd : undefined,
    ).toEqual({ text: "# web\n", included: true });
  });

  test("shows a queued verification with the attempt and version", () => {
    expect(
      preparationView(
        attempt("p", { state: "verify_queued", version: 3 }),
        false,
      ),
    ).toEqual({ kind: "verify_queued", id: "p", version: 3 });
  });

  test("shows a running verification", () => {
    expect(
      preparationView(attempt("p", { state: "verifying" }), false),
    ).toEqual({ kind: "verifying" });
  });

  test("shows the pull request in review", () => {
    expect(
      preparationView(
        attempt("p", {
          state: "in_review",
          prNumber: 7,
          prUrl: "https://github.com/acme/web/pull/7",
        }),
        false,
      ),
    ).toEqual({
      kind: "in_review",
      prNumber: 7,
      prUrl: "https://github.com/acme/web/pull/7",
    });
  });

  test.each([
    ["without a number", { prNumber: null, prUrl: "https://x/1" }],
    ["without a url", { prNumber: 1, prUrl: null }],
  ] as const)("shows nothing for a review %s", (_case, change) => {
    expect(
      preparationView(attempt("p", { state: "in_review", ...change }), false),
    ).toBeNull();
  });

  test("shows a missing config file after done", () => {
    expect(
      preparationView(attempt("p", { state: "done", version: 1 }), true),
    ).toEqual({ kind: "config_missing", id: "p", version: 1 });
  });

  test("shows nothing after done when the config file exists or is unknown", () => {
    expect(preparationView(attempt("p", { state: "done" }), false)).toBeNull();
  });
});

describe("shownDraft", () => {
  const SOURCE = { path: "package.json", key: "scripts.test" };
  const BASE: ConfigDraft = {
    setup: [{ run: "bun install", source: SOURCE, reason: "deps" }],
    checks: [
      { name: "test", run: "bun test", source: SOURCE, reason: "tests" },
    ],
    prTemplate: null,
    protectedPaths: [],
    excluded: [{ by: "agent", run: "rm -rf x", reason: "unsafe" }],
    removedChecks: ["lint"],
    reviewPoints: [],
    claudeMd: null,
  };
  const APPROVAL = {
    setup: [],
    checks: [],
    prTemplate: null,
    protectedPaths: [],
  };

  test("shows no CLAUDE.md when the draft has none", () => {
    expect(shownDraft(BASE, null, false).claudeMd).toBeNull();
  });

  test("shows the CLAUDE.md of the draft as included without an approval", () => {
    expect(
      shownDraft({ ...BASE, claudeMd: "# store\n" }, null, false).claudeMd,
    ).toEqual({ text: "# store\n", included: true });
  });

  test("shows the CLAUDE.md of the draft as included when the approval kept it", () => {
    expect(
      shownDraft({ ...BASE, claudeMd: "# store\n" }, APPROVAL, true).claudeMd,
    ).toEqual({ text: "# store\n", included: true });
  });

  test("shows the CLAUDE.md of the draft as not included when the approval dropped it", () => {
    expect(
      shownDraft({ ...BASE, claudeMd: "# store\n" }, APPROVAL, false).claudeMd,
    ).toEqual({ text: "# store\n", included: false });
  });

  test("ignores the stored flag without an approval", () => {
    expect(
      shownDraft({ ...BASE, claudeMd: "# store\n" }, null, false).claudeMd,
    ).toEqual({ text: "# store\n", included: true });
  });

  test("shows the draft as it is without an approval", () => {
    expect(shownDraft(BASE, null, false).checks).toEqual([
      {
        name: "test",
        run: "bun test",
        source: SOURCE,
        reason: "tests",
        edited: false,
      },
    ]);
  });

  test("keeps the reason and source of an approved command that the draft has", () => {
    expect(
      shownDraft(
        BASE,
        {
          setup: ["bun install"],
          checks: [{ name: "test", run: "bun test" }],
          prTemplate: null,
          protectedPaths: [],
        },
        false,
      ).setup,
    ).toEqual([
      { run: "bun install", source: SOURCE, reason: "deps", edited: false },
    ]);
  });

  test("marks a setup command that the draft does not have as edited", () => {
    expect(
      shownDraft(
        BASE,
        {
          setup: ["bun install --frozen-lockfile"],
          checks: [],
          prTemplate: null,
          protectedPaths: [],
        },
        false,
      ).setup,
    ).toEqual([
      {
        run: "bun install --frozen-lockfile",
        source: null,
        reason: null,
        edited: true,
      },
    ]);
  });

  test.each([
    ["another run", { name: "test", run: "bun test --bail" }],
    ["another name", { name: "unit", run: "bun test" }],
  ] as const)("marks a check with %s as edited", (_case, check) => {
    expect(
      shownDraft(
        BASE,
        {
          setup: [],
          checks: [check],
          prTemplate: null,
          protectedPaths: [],
        },
        false,
      ).checks,
    ).toEqual([{ ...check, source: null, reason: null, edited: true }]);
  });

  test("takes the template and the protected paths from the approval", () => {
    const shown = shownDraft(
      BASE,
      {
        setup: [],
        checks: [],
        prTemplate: ".github/pr.md",
        protectedPaths: ["infra/**"],
      },
      false,
    );

    expect([shown.prTemplate, shown.protectedPaths]).toEqual([
      ".github/pr.md",
      ["infra/**"],
    ]);
  });

  test("keeps the excluded commands and the removed checks of the draft", () => {
    const shown = shownDraft(
      BASE,
      {
        setup: [],
        checks: [],
        prTemplate: null,
        protectedPaths: [],
      },
      false,
    );

    expect([shown.excluded, shown.removedChecks]).toEqual([
      BASE.excluded,
      BASE.removedChecks,
    ]);
  });
});
