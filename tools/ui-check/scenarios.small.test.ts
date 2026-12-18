import { describe, expect, test } from "bun:test";

import { ACCENT_IDS } from "@/client/lib/accent";

import {
  ANSWERED_RUNS_PATH,
  AUDIT_CLEAN_RESULT_PATH,
  AUDIT_CLEAN_RUNS_PATH,
  AUDIT_ITEM_PATH,
  AUDIT_RECORDED_RESULT_PATH,
  AUDIT_RECORDED_RUNS_PATH,
  AUDIT_RESULT_PATH,
  AUDITABLE_ITEM_PATH,
  AWAITING_INPUT_LOG_PATH,
  AWAITING_INPUT_RUNS_PATH,
  BLOCKED_RUNS_PATH,
  buildScenarios,
  CANCELED_ITEM_PATH,
  CAUSE_ITEM_PATH,
  CHECKS_REPEAT_RUNS_PATH,
  CI_FILES_RUNS_PATH,
  CLOSED_RUNS_PATH,
  CLOSING_STOP_RUNS_PATH,
  CONFLICT_RUNS_PATH,
  DECLINED_RUNS_PATH,
  DEFECT_ITEM_PATH,
  DESIGN_FIRST_ITEM_PATH,
  DESIGN_FIRST_RUNS_PATH,
  DESIGN_GATE_ITEM_PATH,
  DESIGN_GATE_RUNS_PATH,
  DESIGN_REDONE_RUNS_PATH,
  DETAIL_PATH,
  EMPTY_PRODUCT_PATH,
  EMPTY_PRODUCT_SETTINGS_PATH,
  FAILED_ITEM_PATH,
  FAILED_REVISION_RUNS_PATH,
  FAILED_RUNS_PATH,
  FLOW_CHOSEN_ITEM_PATH,
  FLOW_HUMAN_ITEM_PATH,
  FLOW_JUDGED_NOTHING_ITEM_PATH,
  FLOW_NO_REASON_ITEM_PATH,
  FLOW_UNJUDGED_ITEM_PATH,
  IMPROVEMENT_ITEM_PATH,
  INVALID_CONFIG_RUNS_PATH,
  INVESTIGATION_DONE_RESULT_PATH,
  INVESTIGATION_FAILED_RUNS_PATH,
  INVESTIGATION_ITEM_PATH,
  INVESTIGATION_LONG_RESULT_PATH,
  INVESTIGATION_PLAIN_RESULT_PATH,
  INVESTIGATION_RESULT_PATH,
  INVESTIGATION_RUNS_PATH,
  ISSUE_CHANGES_RUNS_PATH,
  ISSUE_CLOSED_RUNS_PATH,
  ISSUE_ITEM_PATH,
  ISSUE_NO_CHANGE_DONE_RUNS_PATH,
  ISSUE_UNCHANGED_STOP_RUNS_PATH,
  ISSUE_UNDECIDED_ITEM_PATH,
  MCP_ITEM_PATH,
  NO_CHANGE_DONE_RUNS_PATH,
  NO_PUSH_RUNS_PATH,
  parseFilters,
  PAUSED_ITEM_PATH,
  PAUSED_RUNS_PATH,
  POST_MERGE_FAILED_ITEM_PATH,
  POST_MERGE_FAILED_RUNS_PATH,
  POST_MERGE_WAITING_ITEM_PATH,
  PRE_PR_REVIEW_RUNS_PATH,
  PRODUCT_DONE_PATH,
  PRODUCT_PATH,
  PRODUCT_SETTINGS_PATH,
  REQUIREMENTS_GATE_RUNS_PATH,
  resolvePath,
  REVIEW_CAPPED_RESULT_PATH,
  REVIEW_CAPPED_RUNS_PATH,
  REVIEW_CLEAN_RUNS_PATH,
  REVIEW_DISCARDED_RESULT_PATH,
  REVIEW_FACTORY_DRAFT_RESULT_PATH,
  REVIEW_FINISHED_RUNS_PATH,
  REVIEW_HELD_RESULT_PATH,
  REVIEW_ITEM_PATH,
  REVIEW_LOG_PATH,
  REVIEW_OFF_RESULT_PATH,
  REVIEW_PENDING_RUNS_PATH,
  REVIEW_READ_ONLY_RESULT_PATH,
  REVIEW_RESULT_PATH,
  REVIEW_RESULT_RUNS_PATH,
  REVIEW_RETRIED_RUNS_PATH,
  REVIEW_RUNS_PATH,
  REVIEW_STOPPED_RESULT_PATH,
  REVIEW_UNCONFIRMED_RESULT_PATH,
  REVIEW_WAITING_RESULT_PATH,
  REVISED_ITEM_PATH,
  REVISED_LOG_PATH,
  REVISED_RUNS_PATH,
  REVISION_RUNS_PATH,
  RUNNING_ITEM_PATH,
  RUNNING_LOG_PATH,
  RUNNING_RUNS_PATH,
  scenarioName,
  seededPaths,
  SETUP_RUNS_PATH,
  STOPPED_RUNS_PATH,
  STORE_DONE_PATH,
  STORE_PATH,
  STORE_SETTINGS_PATH,
  UNCHANGED_STOP_RUNS_PATH,
} from "./scenarios";

const IDS = {
  workItem: "0190-item",
  causeItem: "0190-cause",
  auditableItem: "0190-auditable",
  defectItem: "0190-defect",
  product: "0190-product",
  emptyProduct: "0190-empty",
  storeProduct: "0190-store",
  failedItem: "0190-failed",
  reviewItem: "0190-review",
  runningItem: "0190-running",
  blockedItem: "0190-blocked",
  invalidConfigItem: "0190-invalid-config",
  noPushItem: "0190-no-push",
  ciFilesItem: "0190-ci-files",
  setupItem: "0190-setup",
  conflictItem: "0190-conflict",
  postMergeWaitingItem: "0190-post-merge-waiting",
  postMergeFailedItem: "0190-post-merge-failed",
  prePrReviewItem: "0190-pre-pr-review",
  requirementsGateItem: "0190-requirements-gate",
  designFirstItem: "0190-design-first",
  designGateItem: "0190-design-gate",
  designRedoneItem: "0190-design-redone",
  pausedItem: "0190-paused",
  stoppedItem: "0190-stopped",
  canceledItem: "0190-canceled",
  closedItem: "0190-closed",
  mcpItem: "0190-mcp",
  improvementItem: "0190-improvement",
  auditItem: "0190-audit",
  auditCleanItem: "0190-audit-clean",
  auditRecordedItem: "0190-audit-recorded",
  issueItem: "0190-issue",
  issueUndecidedItem: "0190-issue-undecided",
  issueClosedItem: "0190-issue-closed",
  answeredItem: "0190-answered",
  declinedItem: "0190-declined",
  revisedItem: "0190-revised",
  failedRevisionItem: "0190-failed-revision",
  revisionItem: "0190-revision",
  investigationItem: "0190-investigation",
  investigationPlainItem: "0190-investigation-plain",
  investigationDoneItem: "0190-investigation-done",
  investigationLongItem: "0190-investigation-long",
  investigationBrokenItem: "0190-investigation-broken",
  awaitingInputItem: "0190-awaiting-input",
  checksRepeatItem: "0190-checks-repeat",
  closingStopItem: "0190-closing-stop",
  unchangedStopItem: "0190-unchanged-stop",
  noChangeDoneItem: "0190-no-change-done",
  issueUnchangedStopItem: "0190-issue-unchanged-stop",
  issueNoChangeDoneItem: "0190-issue-no-change-done",
  flowChosenItem: "0190-flow-chosen",
  flowNoReasonItem: "0190-flow-no-reason",
  flowUnjudgedItem: "0190-flow-unjudged",
  flowHumanItem: "0190-flow-human",
  flowJudgedNothingItem: "0190-flow-judged-nothing",
  reviewResultItem: "0190-review-result",
  reviewReadOnlyItem: "0190-review-read-only",
  reviewWaitingItem: "0190-review-waiting",
  reviewHeldItem: "0190-review-held",
  reviewOffItem: "0190-review-off",
  reviewFactoryDraftItem: "0190-review-factory-draft",
  reviewDiscardedItem: "0190-review-discarded",
  reviewStoppedItem: "0190-review-stopped",
  reviewUnconfirmedItem: "0190-review-unconfirmed",
  reviewCappedItem: "0190-review-capped",
  reviewCleanItem: "0190-review-clean",
};

describe("buildScenarios", () => {
  test("takes 768 shots by default", () => {
    expect(buildScenarios({}).length).toBe(768);
  });

  test("never takes the same shot twice", () => {
    const names = buildScenarios({}).map(scenarioName);
    expect(new Set(names).size).toBe(names.length);
  });

  test("shows every accent on the appearance page of the settings", () => {
    const accents = buildScenarios({})
      .filter(
        (s) =>
          s.path === "/settings" &&
          s.data === "seeded" &&
          s.theme === "dark" &&
          s.width === 1280,
      )
      .map((s) => s.accent);
    expect([...accents].sort()).toEqual([...ACCENT_IDS].sort());
  });

  test("shoots the empty list before anything is seeded", () => {
    const data = buildScenarios({}).map((s) => s.data);
    expect(data.lastIndexOf("empty")).toBeLessThan(data.indexOf("seeded"));
  });

  test("shoots the empty state only on the list, its four tabs, the five tabs of the stats and the proposals", () => {
    const paths = buildScenarios({})
      .filter((s) => s.data === "empty")
      .map((s) => s.path);
    expect(new Set(paths)).toEqual(
      new Set([
        "/",
        "/attention",
        "/auto",
        "/held",
        "/done",
        "/stats/pull-requests",
        "/stats/reviews",
        "/stats/changes",
        "/stats/models",
        "/stats/audits",
        "/proposals",
      ]),
    );
  });

  test.each(["/", "/attention", "/held", "/done"] as const)(
    "shoots the list at %s in both themes and widths, empty and seeded",
    (path) => {
      expect(buildScenarios({ path }).length).toBe(8);
    },
  );

  test("shoots the auto tab again for the revision run and the checks before registration", () => {
    expect(buildScenarios({ path: "/auto" }).length).toBe(32);
  });

  test.each([
    PRODUCT_PATH,
    PRODUCT_DONE_PATH,
    EMPTY_PRODUCT_PATH,
    PRODUCT_SETTINGS_PATH,
    EMPTY_PRODUCT_SETTINGS_PATH,
    STORE_SETTINGS_PATH,
    STORE_PATH,
    STORE_DONE_PATH,
    FAILED_ITEM_PATH,
    REVIEW_ITEM_PATH,
    RUNNING_ITEM_PATH,
    BLOCKED_RUNS_PATH,
    INVALID_CONFIG_RUNS_PATH,
    NO_PUSH_RUNS_PATH,
    SETUP_RUNS_PATH,
    CI_FILES_RUNS_PATH,
    FAILED_RUNS_PATH,
    REVIEW_RUNS_PATH,
    RUNNING_RUNS_PATH,
    REVIEW_LOG_PATH,
    RUNNING_LOG_PATH,
    REVISED_LOG_PATH,
    PAUSED_ITEM_PATH,
    PAUSED_RUNS_PATH,
    CANCELED_ITEM_PATH,
    CLOSED_RUNS_PATH,
    AWAITING_INPUT_RUNS_PATH,
    AWAITING_INPUT_LOG_PATH,
    CHECKS_REPEAT_RUNS_PATH,
    CLOSING_STOP_RUNS_PATH,
    UNCHANGED_STOP_RUNS_PATH,
    NO_CHANGE_DONE_RUNS_PATH,
    ISSUE_UNCHANGED_STOP_RUNS_PATH,
    ISSUE_NO_CHANGE_DONE_RUNS_PATH,
    MCP_ITEM_PATH,
    IMPROVEMENT_ITEM_PATH,
    AUDIT_ITEM_PATH,
    AUDIT_RESULT_PATH,
    AUDIT_CLEAN_RUNS_PATH,
    AUDIT_CLEAN_RESULT_PATH,
    AUDIT_RECORDED_RUNS_PATH,
    AUDIT_RECORDED_RESULT_PATH,
    ISSUE_ITEM_PATH,
    ISSUE_UNDECIDED_ITEM_PATH,
    ISSUE_CLOSED_RUNS_PATH,
    ISSUE_CHANGES_RUNS_PATH,
    FLOW_CHOSEN_ITEM_PATH,
    FLOW_NO_REASON_ITEM_PATH,
    FLOW_UNJUDGED_ITEM_PATH,
    FLOW_HUMAN_ITEM_PATH,
    FLOW_JUDGED_NOTHING_ITEM_PATH,
    REVISED_ITEM_PATH,
    REVISED_RUNS_PATH,
    FAILED_REVISION_RUNS_PATH,
  ] as const)(
    "shoots the placeholder page in both themes and widths (%s)",
    (path) => {
      expect(
        buildScenarios({ path }).filter((s) => s.opener === undefined).length,
      ).toBe(4);
    },
  );

  test("shoots the queued request, and again once its revision run is going on", () => {
    const data = buildScenarios({ path: REVISION_RUNS_PATH }).map(
      (s) => s.data,
    );
    expect([data.filter((d) => d === "seeded").length, data.at(-1)]).toEqual([
      4,
      "revising",
    ]);
  });

  test("shoots the stopped item only once the revision run is going on", () => {
    const data = buildScenarios({ path: STOPPED_RUNS_PATH }).map((s) => s.data);
    expect([...new Set(data)]).toEqual(["revising"]);
  });

  test("shoots the conflict notice, and again once the resolution is asked for", () => {
    const data = buildScenarios({ path: CONFLICT_RUNS_PATH }).map(
      (s) => s.data,
    );
    expect([data.filter((d) => d === "seeded").length, data.at(-1)]).toEqual([
      4,
      "revising",
    ]);
  });

  test("shoots the revision run last, after everything else", () => {
    const data = buildScenarios({}).map((s) => s.data);
    expect(data.indexOf("revising")).toBeGreaterThan(
      data.lastIndexOf("seeded"),
    );
  });

  test("shoots the request dialog of an item whose revisions went on", () => {
    const shots = buildScenarios({ path: REVISED_ITEM_PATH }).filter(
      (s) => s.opener === "request-changes",
    );
    expect(shots.length).toBe(4);
  });

  test("shoots the confirm dialog of closing the pull request, before and after choosing a reason", () => {
    const shots = buildScenarios({ path: REVIEW_ITEM_PATH }).filter(
      (s) => s.opener?.startsWith("close-and-retry") === true,
    );
    expect(new Set(shots.map((s) => s.opener))).toEqual(
      new Set(["close-and-retry", "close-and-retry-reason"]),
    );
  });

  test("shoots the confirm dialog of closing the pull request and canceling", () => {
    const shots = buildScenarios({ path: REVIEW_ITEM_PATH }).filter(
      (s) => s.opener === "close-and-cancel",
    );
    expect(shots.length).toBe(4);
  });

  test("shoots the menu that holds the retry the bar has no room for", () => {
    const shots = buildScenarios({ path: REVIEW_ITEM_PATH }).filter(
      (s) => s.opener === "more-menu",
    );
    expect(shots.length).toBe(4);
  });

  test("shoots the menu that offers the audit of an item that is done and not audited yet", () => {
    const shots = buildScenarios({ path: AUDITABLE_ITEM_PATH }).filter(
      (s) => s.opener === "more-menu",
    );
    expect(shots.length).toBe(4);
  });

  test("shoots the add dialogs from the store page in both themes and widths", () => {
    const shots = buildScenarios({ path: STORE_PATH }).filter(
      (s) => s.opener !== undefined,
    );
    expect(new Set(shots.map((s) => s.opener))).toEqual(
      new Set([
        "add-config-missing",
        "add-setup-in-progress",
        "add-investigation",
        "add-bug",
        "add-bug-cause",
        "add-bug-cause-chosen",
        "add-bug-cause-outside",
        "add-readiness-ready",
        "add-readiness-stale",
        "add-pattern",
        "add-pattern-requirements",
        "add-pattern-both",
        "add-preview",
      ]),
    );
    expect(shots.length).toBe(50);
  });

  test("shoots the add dialog with the description preview at the wide width in both themes", () => {
    const shots = buildScenarios({ path: STORE_PATH }).filter(
      (s) => s.opener === "add-preview",
    );
    expect(shots.map((s) => [s.theme, s.width])).toEqual([
      ["light", 1280],
      ["dark", 1280],
    ]);
  });

  test("shoots the edit dialog of a review item, which has no description, at the wide width in both themes", () => {
    const shots = buildScenarios({ path: REVIEW_PENDING_RUNS_PATH }).filter(
      (s) => s.opener === "edit-review",
    );
    expect(shots.map((s) => [s.theme, s.width])).toEqual([
      ["light", 1280],
      ["dark", 1280],
    ]);
  });

  test("shoots the edit dialog of a started item at the wide width in both themes", () => {
    const shots = buildScenarios({ path: RUNNING_ITEM_PATH }).filter(
      (s) => s.opener === "edit-started",
    );
    expect(shots.map((s) => [s.theme, s.width])).toEqual([
      ["light", 1280],
      ["dark", 1280],
    ]);
  });

  test("shoots the edit dialog of the bug that points at a cause", () => {
    const shots = buildScenarios({ path: DEFECT_ITEM_PATH }).filter(
      (s) => s.opener !== undefined,
    );
    expect(shots.map((s) => s.opener)).toEqual([
      "edit-defect",
      "edit-defect",
      "edit-defect",
      "edit-defect",
    ]);
  });

  test.each([
    [FLOW_CHOSEN_ITEM_PATH, ["edit-flow", "edit-flow-off", "edit-flow-pick"]],
    [FLOW_UNJUDGED_ITEM_PATH, ["edit-flow", "edit-flow-off"]],
    [FLOW_HUMAN_ITEM_PATH, ["edit-flow", "edit-flow-on"]],
    [FLOW_JUDGED_NOTHING_ITEM_PATH, ["edit-flow", "edit-flow-on"]],
  ] as const)(
    "shoots the edit dialog with the choice of the factory from %s in both themes and widths",
    (path, openers) => {
      const shots = buildScenarios({ path }).filter(
        (s) => s.opener !== undefined,
      );
      expect(new Set(shots.map((s) => s.opener))).toEqual(new Set(openers));
      expect(shots.length).toBe(openers.length * 4);
    },
  );

  test("shoots the check before registration from a page that leaves the product undecided", () => {
    const shots = buildScenarios({ path: "/auto" }).filter(
      (s) =>
        s.opener !== undefined &&
        s.opener !== "outdated-screen" &&
        s.opener !== "update-hold",
    );
    expect(new Set(shots.map((s) => s.opener))).toEqual(
      new Set([
        "add-readiness-missing",
        "add-readiness-unjudged",
        "add-readiness-stale-missing",
      ]),
    );
    expect(shots.length).toBe(12);
  });

  test("shoots the dialog that creates an extension repository from the settings of a product without one", () => {
    const shots = buildScenarios({ path: STORE_SETTINGS_PATH }).filter(
      (s) => s.opener === "create-extension",
    );
    expect(shots.length).toBe(4);
  });

  test("shoots the log with its first section opened at every width and theme", () => {
    const shots = buildScenarios({ path: AWAITING_INPUT_LOG_PATH }).filter(
      (s) => s.opener === "log-open-section",
    );
    expect(shots.length).toBe(4);
  });

  test.each(["log-open-notes", "log-open-notes-context"] as const)(
    "shoots the log with every section opened and the note moved into view (%s) at every width and theme",
    (opener) => {
      const shots = buildScenarios({ path: AWAITING_INPUT_LOG_PATH }).filter(
        (s) => s.opener === opener,
      );
      expect(shots.length).toBe(4);
    },
  );

  test("shoots the awaiting-input card with its path lists opened at every width and theme", () => {
    const shots = buildScenarios({ path: AWAITING_INPUT_RUNS_PATH }).filter(
      (s) => s.opener === "input-paths-open",
    );
    expect(shots.length).toBe(4);
  });

  test("shoots the jump from a stop run to its last statement only at the wide width", () => {
    const shots = buildScenarios({ path: NO_CHANGE_DONE_RUNS_PATH }).filter(
      (s) => s.opener === "stop-message-link",
    );
    expect(shots.map((s) => s.width)).toEqual([1280, 1280]);
  });

  test("shoots the opened review before the pull request at every width and theme", () => {
    const shots = buildScenarios({ path: PRE_PR_REVIEW_RUNS_PATH }).filter(
      (s) => s.opener === "pre-pr-review-open",
    );
    expect(shots.length).toBe(4);
  });

  test("shoots the review that the high risk made, in the first run, at the wide width only", () => {
    const shots = buildScenarios({ path: REVIEW_RUNS_PATH }).filter(
      (s) => s.opener === "pre-pr-review-forced",
    );
    expect(shots.map((s) => s.width)).toEqual([1280, 1280]);
  });

  test("shoots the opened requirements at every width and theme", () => {
    const shots = buildScenarios({ path: PRE_PR_REVIEW_RUNS_PATH }).filter(
      (s) => s.opener === "requirements-open",
    );
    expect(shots.length).toBe(4);
  });

  test("shoots the dialog to redo requirements at every width and theme", () => {
    const shots = buildScenarios({ path: REQUIREMENTS_GATE_RUNS_PATH }).filter(
      (s) => s.opener === "requirements-redo",
    );
    expect(shots.length).toBe(4);
  });

  test("shoots the opened design at every width and theme", () => {
    const shots = buildScenarios({ path: DESIGN_FIRST_RUNS_PATH }).filter(
      (s) => s.opener === "design-open",
    );
    expect(shots.length).toBe(4);
  });

  test("shoots the dialog to redo a design at every width and theme", () => {
    const shots = buildScenarios({ path: DESIGN_GATE_RUNS_PATH }).filter(
      (s) => s.opener === "design-redo",
    );
    expect(shots.length).toBe(4);
  });

  test("shoots the dialog to redo the requirements from the design at every width and theme", () => {
    const shots = buildScenarios({ path: DESIGN_GATE_RUNS_PATH }).filter(
      (s) => s.opener === "requirements-redo-from-design",
    );
    expect(shots.length).toBe(4);
  });

  test("shoots the add dialog with the pattern chosen at every width and theme", () => {
    const shots = buildScenarios({ path: STORE_PATH }).filter(
      (s) => s.opener === "add-pattern",
    );
    expect(shots.length).toBe(4);
  });

  test("shoots the add dialog with the requirements-first pattern chosen at every width and theme", () => {
    const shots = buildScenarios({ path: STORE_PATH }).filter(
      (s) => s.opener === "add-pattern-requirements",
    );
    expect(shots.length).toBe(4);
  });

  test("shoots the opened outline only at the width of a phone", () => {
    const shots = buildScenarios({ path: INVESTIGATION_RESULT_PATH }).filter(
      (s) => s.opener === "outline-open",
    );
    expect(shots.map((s) => s.width)).toEqual([390, 390]);
  });

  test("shoots the jump from the outline only at the wide width", () => {
    const shots = buildScenarios({ path: INVESTIGATION_RESULT_PATH }).filter(
      (s) => s.opener === "outline-jump",
    );
    expect(shots.map((s) => s.width)).toEqual([1280, 1280]);
  });

  test("shoots the jump to the last finding of the long report in both themes", () => {
    const shots = buildScenarios({
      path: INVESTIGATION_LONG_RESULT_PATH,
    }).filter((s) => s.opener === "outline-jump-last");
    expect(shots.map((s) => s.theme).toSorted()).toEqual(["dark", "light"]);
  });

  test("shoots no outline opener when the width excludes it", () => {
    const shots = buildScenarios({
      path: INVESTIGATION_RESULT_PATH,
      width: 320,
    }).filter((s) => s.opener !== undefined);
    expect(shots).toEqual([]);
  });

  test("names a shot with an opener after the opener", () => {
    expect(
      scenarioName({
        path: STORE_PATH,
        opener: "add-config-missing",
        theme: "dark",
        accent: "blue",
        width: 390,
        data: "seeded",
      }),
    ).toBe("products-store-id-add-config-missing-dark-blue-390");
  });

  test.each([
    "/settings/github",
    "/settings/notifications",
    "/settings/mcp",
  ] as const)(
    "shoots a settings page without the accent sweep (%s)",
    (path) => {
      expect(buildScenarios({ path }).length).toBe(4);
    },
  );

  test("shoots the agent settings page as it is and after the choices are made", () => {
    expect(
      buildScenarios({ path: "/settings/agent" }).map((s) => s.opener),
    ).toEqual([
      undefined,
      undefined,
      undefined,
      undefined,
      "launch-choices",
      "launch-choices",
      "launch-choices",
      "launch-choices",
    ]);
  });

  test("keeps only the requested path", () => {
    expect(
      new Set(buildScenarios({ path: "/nope" }).map((s) => s.path)),
    ).toEqual(new Set(["/nope"]));
  });

  test("skips the accent sweep when the settings page is filtered out", () => {
    expect(buildScenarios({ path: "/" }).length).toBe(8);
  });

  test("keeps only the requested theme", () => {
    expect(
      new Set(buildScenarios({ theme: "light" }).map((s) => s.theme)),
    ).toEqual(new Set(["light"]));
  });

  test("shoots every page in the requested accent", () => {
    expect(buildScenarios({ accent: "yellow" }).length).toBe(754);
  });

  test("uses the requested width for the accent sweep too", () => {
    expect(new Set(buildScenarios({ width: 768 }).map((s) => s.width))).toEqual(
      new Set([768]),
    );
  });
});

describe("resolvePath", () => {
  test.each([
    [DETAIL_PATH, "/items/0190-item"],
    [PRODUCT_PATH, "/products/0190-product"],
    [PRODUCT_DONE_PATH, "/products/0190-product/done"],
    [EMPTY_PRODUCT_PATH, "/products/0190-empty"],
    [PRODUCT_SETTINGS_PATH, "/products/0190-product/settings"],
    [EMPTY_PRODUCT_SETTINGS_PATH, "/products/0190-empty/settings"],
    [STORE_SETTINGS_PATH, "/products/0190-store/settings"],
    [STORE_DONE_PATH, "/products/0190-store/done"],
    [FAILED_ITEM_PATH, "/items/0190-failed"],
    [REVIEW_ITEM_PATH, "/items/0190-review"],
    [RUNNING_ITEM_PATH, "/items/0190-running"],
    [BLOCKED_RUNS_PATH, "/items/0190-blocked/runs"],
    [INVALID_CONFIG_RUNS_PATH, "/items/0190-invalid-config/runs"],
    [NO_PUSH_RUNS_PATH, "/items/0190-no-push/runs"],
    [SETUP_RUNS_PATH, "/items/0190-setup/runs"],
    [CONFLICT_RUNS_PATH, "/items/0190-conflict/runs"],
    [POST_MERGE_WAITING_ITEM_PATH, "/items/0190-post-merge-waiting"],
    [POST_MERGE_FAILED_ITEM_PATH, "/items/0190-post-merge-failed"],
    [POST_MERGE_FAILED_RUNS_PATH, "/items/0190-post-merge-failed/runs"],
    [PRE_PR_REVIEW_RUNS_PATH, "/items/0190-pre-pr-review/runs"],
    [REQUIREMENTS_GATE_RUNS_PATH, "/items/0190-requirements-gate/runs"],
    [DESIGN_FIRST_ITEM_PATH, "/items/0190-design-first"],
    [DESIGN_FIRST_RUNS_PATH, "/items/0190-design-first/runs"],
    [DESIGN_GATE_ITEM_PATH, "/items/0190-design-gate"],
    [DESIGN_GATE_RUNS_PATH, "/items/0190-design-gate/runs"],
    [DESIGN_REDONE_RUNS_PATH, "/items/0190-design-redone/runs"],
    [STORE_PATH, "/products/0190-store"],
    [CI_FILES_RUNS_PATH, "/items/0190-ci-files/runs"],
    [FAILED_RUNS_PATH, "/items/0190-failed/runs"],
    [REVIEW_RUNS_PATH, "/items/0190-review/runs"],
    [RUNNING_RUNS_PATH, "/items/0190-running/runs"],
    [REVIEW_LOG_PATH, "/items/0190-review/log"],
    [RUNNING_LOG_PATH, "/items/0190-running/log"],
    [REVISED_LOG_PATH, "/items/0190-revised/log"],
    [PAUSED_ITEM_PATH, "/items/0190-paused"],
    [PAUSED_RUNS_PATH, "/items/0190-paused/runs"],
    [STOPPED_RUNS_PATH, "/items/0190-stopped/runs"],
    [CANCELED_ITEM_PATH, "/items/0190-canceled"],
    [CLOSED_RUNS_PATH, "/items/0190-closed/runs"],
    [MCP_ITEM_PATH, "/items/0190-mcp"],
    [IMPROVEMENT_ITEM_PATH, "/items/0190-improvement"],
    [AUDIT_ITEM_PATH, "/items/0190-audit"],
    [AUDIT_RESULT_PATH, "/items/0190-audit/result"],
    [AUDIT_CLEAN_RUNS_PATH, "/items/0190-audit-clean/runs"],
    [AUDIT_CLEAN_RESULT_PATH, "/items/0190-audit-clean/result"],
    [AUDIT_RECORDED_RUNS_PATH, "/items/0190-audit-recorded/runs"],
    [AUDIT_RECORDED_RESULT_PATH, "/items/0190-audit-recorded/result"],
    [ISSUE_ITEM_PATH, "/items/0190-issue"],
    [ISSUE_UNDECIDED_ITEM_PATH, "/items/0190-issue-undecided"],
    [ISSUE_CLOSED_RUNS_PATH, "/items/0190-issue-closed/runs"],
    [ISSUE_CHANGES_RUNS_PATH, "/items/0190-issue/runs"],
    [FLOW_CHOSEN_ITEM_PATH, "/items/0190-flow-chosen"],
    [FLOW_NO_REASON_ITEM_PATH, "/items/0190-flow-no-reason"],
    [FLOW_UNJUDGED_ITEM_PATH, "/items/0190-flow-unjudged"],
    [FLOW_HUMAN_ITEM_PATH, "/items/0190-flow-human"],
    [FLOW_JUDGED_NOTHING_ITEM_PATH, "/items/0190-flow-judged-nothing"],
    [REVISED_ITEM_PATH, "/items/0190-revised"],
    [REVISED_RUNS_PATH, "/items/0190-revised/runs"],
    [FAILED_REVISION_RUNS_PATH, "/items/0190-failed-revision/runs"],
    [REVISION_RUNS_PATH, "/items/0190-revision/runs"],
    [ANSWERED_RUNS_PATH, "/items/0190-answered/runs"],
    [DECLINED_RUNS_PATH, "/items/0190-declined/runs"],
    [CAUSE_ITEM_PATH, "/items/0190-cause"],
    [AUDITABLE_ITEM_PATH, "/items/0190-auditable"],
    [DEFECT_ITEM_PATH, "/items/0190-defect"],
    [INVESTIGATION_ITEM_PATH, "/items/0190-investigation"],
    [INVESTIGATION_RESULT_PATH, "/items/0190-investigation/result"],
    [INVESTIGATION_RUNS_PATH, "/items/0190-investigation/runs"],
    [INVESTIGATION_PLAIN_RESULT_PATH, "/items/0190-investigation-plain/result"],
    [INVESTIGATION_DONE_RESULT_PATH, "/items/0190-investigation-done/result"],
    [INVESTIGATION_LONG_RESULT_PATH, "/items/0190-investigation-long/result"],
    [INVESTIGATION_FAILED_RUNS_PATH, "/items/0190-investigation-broken/runs"],
    [REVIEW_RESULT_PATH, "/items/0190-review-result/result"],
    [REVIEW_RESULT_RUNS_PATH, "/items/0190-review-result/runs"],
    [REVIEW_READ_ONLY_RESULT_PATH, "/items/0190-review-read-only/result"],
    [REVIEW_WAITING_RESULT_PATH, "/items/0190-review-waiting/result"],
    [REVIEW_HELD_RESULT_PATH, "/items/0190-review-held/result"],
    [REVIEW_OFF_RESULT_PATH, "/items/0190-review-off/result"],
    [
      REVIEW_FACTORY_DRAFT_RESULT_PATH,
      "/items/0190-review-factory-draft/result",
    ],
    [REVIEW_DISCARDED_RESULT_PATH, "/items/0190-review-discarded/result"],
    [REVIEW_STOPPED_RESULT_PATH, "/items/0190-review-stopped/result"],
    [REVIEW_UNCONFIRMED_RESULT_PATH, "/items/0190-review-unconfirmed/result"],
    [REVIEW_CAPPED_RESULT_PATH, "/items/0190-review-capped/result"],
    [REVIEW_CAPPED_RUNS_PATH, "/items/0190-review-capped/runs"],
    [REVIEW_PENDING_RUNS_PATH, "/items/0190-review-waiting/runs"],
    [REVIEW_FINISHED_RUNS_PATH, "/items/0190-review-discarded/runs"],
    [REVIEW_CLEAN_RUNS_PATH, "/items/0190-review-clean/runs"],
    [REVIEW_RETRIED_RUNS_PATH, "/items/0190-review-held/runs"],
    [AWAITING_INPUT_RUNS_PATH, "/items/0190-awaiting-input/runs"],
    [AWAITING_INPUT_LOG_PATH, "/items/0190-awaiting-input/log"],
    [CHECKS_REPEAT_RUNS_PATH, "/items/0190-checks-repeat/runs"],
    [CLOSING_STOP_RUNS_PATH, "/items/0190-closing-stop/runs"],
    [UNCHANGED_STOP_RUNS_PATH, "/items/0190-unchanged-stop/runs"],
    [ISSUE_UNCHANGED_STOP_RUNS_PATH, "/items/0190-issue-unchanged-stop/runs"],
    [ISSUE_NO_CHANGE_DONE_RUNS_PATH, "/items/0190-issue-no-change-done/runs"],
    [NO_CHANGE_DONE_RUNS_PATH, "/items/0190-no-change-done/runs"],
  ] as const)("opens the seeded thing (%s)", (path, resolved) => {
    expect(resolvePath(path, IDS)).toBe(resolved);
  });

  test("keeps other paths", () => {
    expect(resolvePath("/settings", IDS)).toBe("/settings");
  });
});

describe("seededPaths", () => {
  test("lists a placeholder path with the path it opens", () => {
    expect(seededPaths(IDS)).toContainEqual({
      template: INVESTIGATION_RESULT_PATH,
      path: "/items/0190-investigation/result",
    });
  });

  test("leaves out the paths that have no placeholder", () => {
    expect(seededPaths(IDS).map(({ template }) => template)).not.toContain(
      "/settings",
    );
  });

  test("leaves no placeholder in the paths to open", () => {
    expect(seededPaths(IDS).filter(({ path }) => path.includes(":"))).toEqual(
      [],
    );
  });
});

describe("scenarioName", () => {
  test("names the list page items", () => {
    expect(
      scenarioName({
        path: "/",
        theme: "dark",
        accent: "blue",
        width: 390,
        data: "seeded",
      }),
    ).toBe("items-dark-blue-390");
  });

  test("names the list before seeding items-empty", () => {
    expect(
      scenarioName({
        path: "/",
        theme: "light",
        accent: "blue",
        width: 1280,
        data: "empty",
      }),
    ).toBe("items-empty-light-blue-1280");
  });

  test.each([
    ["/attention", "attention"],
    ["/auto", "auto"],
    ["/held", "held"],
  ] as const)("names the %s tab by its path", (path, name) => {
    expect(
      scenarioName({
        path,
        theme: "light",
        accent: "blue",
        width: 1280,
        data: "seeded",
      }),
    ).toBe(`${name}-light-blue-1280`);
  });

  test("names the list once a revision run is going on auto-revising", () => {
    expect(
      scenarioName({
        path: "/auto",
        theme: "light",
        accent: "blue",
        width: 1280,
        data: "revising",
      }),
    ).toBe("auto-revising-light-blue-1280");
  });

  test("shoots the pull requests of the stats in all three periods", () => {
    const paths = buildScenarios({})
      .filter((s) => s.path.startsWith("/stats/pull-requests"))
      .filter((s) => s.opener === undefined && s.data === "seeded")
      .map((s) => s.path);
    expect(new Set(paths)).toEqual(
      new Set([
        "/stats/pull-requests",
        "/stats/pull-requests?period=7d",
        "/stats/pull-requests?period=12w",
      ]),
    );
  });

  test("shoots the reviews of the stats in the default period", () => {
    const paths = buildScenarios({ path: "/stats/reviews" })
      .filter((s) => s.opener === undefined && s.data === "seeded")
      .map((s) => s.path);
    expect(new Set(paths)).toEqual(new Set(["/stats/reviews"]));
  });

  test("shoots the changes of the stats in the default period", () => {
    const paths = buildScenarios({ path: "/stats/changes" })
      .filter((s) => s.opener === undefined && s.data === "seeded")
      .map((s) => s.path);
    expect(new Set(paths)).toEqual(new Set(["/stats/changes"]));
  });

  test("shoots the models of the stats in the default period", () => {
    const paths = buildScenarios({ path: "/stats/models" })
      .filter((s) => s.opener === undefined && s.data === "seeded")
      .map((s) => s.path);
    expect(new Set(paths)).toEqual(new Set(["/stats/models"]));
  });

  test("names the models of the stats before and after seeding", () => {
    const names = buildScenarios({ path: "/stats/models", width: 1280 })
      .filter((s) => s.theme === "light")
      .map((s) => scenarioName(s));
    expect(names).toEqual([
      "stats-models-empty-light-blue-1280",
      "stats-models-light-blue-1280",
    ]);
  });

  test("shoots the audits of the stats in the default period", () => {
    const paths = buildScenarios({ path: "/stats/audits" })
      .filter((s) => s.opener === undefined && s.data === "seeded")
      .map((s) => s.path);
    expect(new Set(paths)).toEqual(new Set(["/stats/audits"]));
  });

  test("shoots the proposals before and after seeding", () => {
    const names = buildScenarios({ path: "/proposals", width: 1280 })
      .filter((s) => s.theme === "light" && s.opener === undefined)
      .map((s) => scenarioName(s));
    expect(names).toEqual([
      "proposals-empty-light-blue-1280",
      "proposals-light-blue-1280",
    ]);
  });

  test.each([
    "audit-evidence-open",
    "audit-linked-open",
    "audit-dismissed-open",
    "audit-add-open",
  ] as const)("opens %s on the proposals", (opener) => {
    const paths = buildScenarios({})
      .filter((s) => s.opener === opener)
      .map((s) => s.path);
    expect(new Set(paths)).toEqual(new Set(["/proposals"]));
  });

  test("opens the notice of an outdated screen on the list of work items", () => {
    const paths = buildScenarios({})
      .filter((s) => s.opener === "outdated-screen")
      .map((s) => s.path);
    expect(new Set(paths)).toEqual(new Set(["/auto"]));
  });

  test("opens the notice of the hold on new work on the list of work items", () => {
    const paths = buildScenarios({})
      .filter((s) => s.opener === "update-hold")
      .map((s) => s.path);
    expect(new Set(paths)).toEqual(new Set(["/auto"]));
  });

  test("picks the last bucket of the chart on both tabs of the stats", () => {
    const paths = buildScenarios({})
      .filter((s) => s.opener === "stats-pick")
      .map((s) => s.path);
    expect(new Set(paths)).toEqual(
      new Set(["/stats/pull-requests?period=7d", "/stats/reviews"]),
    );
  });

  test("picks a line number and the last bucket on both tabs of the stats", () => {
    const paths = buildScenarios({})
      .filter((s) => s.opener === "stats-metric")
      .map((s) => s.path);
    expect(new Set(paths)).toEqual(
      new Set(["/stats/pull-requests?period=7d", "/stats/reviews"]),
    );
  });

  test("names the picture of a chosen number after the opener", () => {
    expect(
      scenarioName({
        path: "/stats/reviews",
        opener: "stats-metric",
        theme: "light",
        accent: "blue",
        width: 1280,
        data: "seeded",
      }),
    ).toBe("stats-reviews-stats-metric-light-blue-1280");
  });

  test("scrolls the tables of the changes only at the narrow width", () => {
    const widths = buildScenarios({})
      .filter((s) => s.opener === "stats-scroll")
      .map((s) => s.width);
    expect(new Set(widths)).toEqual(new Set([390]));
  });

  test("names a path with a query after the query", () => {
    expect(
      scenarioName({
        path: "/stats/pull-requests?period=7d",
        theme: "dark",
        accent: "blue",
        width: 390,
        data: "seeded",
      }),
    ).toBe("stats-pull-requests-period-7d-dark-blue-390");
  });

  test("names the stats before seeding stats-reviews-empty", () => {
    expect(
      scenarioName({
        path: "/stats/reviews",
        theme: "light",
        accent: "blue",
        width: 1280,
        data: "empty",
      }),
    ).toBe("stats-reviews-empty-light-blue-1280");
  });

  test("names the done list before seeding done-empty", () => {
    expect(
      scenarioName({
        path: "/done",
        theme: "light",
        accent: "blue",
        width: 390,
        data: "empty",
      }),
    ).toBe("done-empty-light-blue-390");
  });

  test("names the product done tab by its placeholder", () => {
    expect(
      scenarioName({
        path: STORE_DONE_PATH,
        theme: "dark",
        accent: "blue",
        width: 1280,
        data: "seeded",
      }),
    ).toBe("products-store-id-done-dark-blue-1280");
  });

  test("names the store settings page by its placeholder", () => {
    expect(
      scenarioName({
        path: STORE_SETTINGS_PATH,
        theme: "light",
        accent: "blue",
        width: 1280,
        data: "seeded",
      }),
    ).toBe("products-store-id-settings-light-blue-1280");
  });

  test("names other pages by their path", () => {
    expect(
      scenarioName({
        path: "/settings",
        theme: "light",
        accent: "green",
        width: 1280,
        data: "seeded",
      }),
    ).toBe("settings-light-green-1280");
  });

  test("names a settings page below the settings by its whole path", () => {
    expect(
      scenarioName({
        path: "/settings/agent",
        theme: "light",
        accent: "blue",
        width: 390,
        data: "seeded",
      }),
    ).toBe("settings-agent-light-blue-390");
  });

  test("drops the colon of the placeholder", () => {
    expect(
      scenarioName({
        path: DETAIL_PATH,
        theme: "light",
        accent: "blue",
        width: 1280,
        data: "seeded",
      }),
    ).toBe("items-id-light-blue-1280");
  });

  test("tells the two product settings pages apart", () => {
    expect(
      scenarioName({
        path: EMPTY_PRODUCT_SETTINGS_PATH,
        theme: "dark",
        accent: "blue",
        width: 390,
        data: "seeded",
      }),
    ).toBe("products-empty-id-settings-dark-blue-390");
  });

  test("names an item state page by its placeholder", () => {
    expect(
      scenarioName({
        path: FAILED_ITEM_PATH,
        theme: "light",
        accent: "blue",
        width: 1280,
        data: "seeded",
      }),
    ).toBe("items-failed-id-light-blue-1280");
  });

  test("names the runs tab by its placeholder", () => {
    expect(
      scenarioName({
        path: RUNNING_RUNS_PATH,
        theme: "dark",
        accent: "blue",
        width: 390,
        data: "seeded",
      }),
    ).toBe("items-running-id-runs-dark-blue-390");
  });

  test("names the product page by its placeholder", () => {
    expect(
      scenarioName({
        path: EMPTY_PRODUCT_PATH,
        theme: "dark",
        accent: "blue",
        width: 390,
        data: "seeded",
      }),
    ).toBe("products-empty-id-dark-blue-390");
  });
});

describe("parseFilters", () => {
  test("reads the width as a number", () => {
    expect(parseFilters({ width: "390" }).width).toBe(390);
  });

  test.each([
    DETAIL_PATH,
    PRODUCT_PATH,
    EMPTY_PRODUCT_PATH,
    PRODUCT_SETTINGS_PATH,
    EMPTY_PRODUCT_SETTINGS_PATH,
    STORE_SETTINGS_PATH,
    FAILED_ITEM_PATH,
    REVIEW_ITEM_PATH,
    RUNNING_ITEM_PATH,
    FAILED_RUNS_PATH,
  ] as const)("accepts a page by its placeholder (%s)", (path) => {
    expect(parseFilters({ path }).path).toBe(path);
  });

  test("leaves unset options out", () => {
    expect(parseFilters({})).toEqual({});
  });

  test.each([
    ["unknown accent", { accent: "indigo" }],
    ["unknown path", { path: "/admin" }],
    ["width that is not a number", { width: "wide" }],
    ["width narrower than a phone", { width: "100" }],
  ])("rejects an invalid option (%s)", (_case, options) => {
    expect(() => parseFilters(options)).toThrow("Invalid options");
  });
});
