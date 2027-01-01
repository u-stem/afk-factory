import { describe, expect, test } from "bun:test";

import { createUpdateFactorySettings } from "@/server/application/update-factory-settings";
import {
  DEFAULT_FACTORY_SETTINGS,
  type FactorySettings,
} from "@/server/domain/factory-settings";
import type { Product } from "@/server/domain/product";
import type { SettingChangeEntry } from "@/server/domain/setting-change";

const NOW = new Date("2026-12-01T09:00:00.000Z");

// 作業するリポジトリを1つ持つプロダクトと、拡張リポジトリ。
const PRODUCT: Product = {
  id: "product-a",
  name: "ブログ",
  createdAt: NOW,
  updatedAt: NOW,
  repositories: [
    { id: "repository-api", fullName: "acme/api", githubId: null },
  ],
  extension: { fullName: "acme/ext", githubId: "node-ext" },
  workItemCount: 0,
};

function setUp(
  autoRun = false,
  before: Partial<FactorySettings> = {},
  entry: SettingChangeEntry = "api",
) {
  const saved: Partial<FactorySettings>[] = [];
  const entries: SettingChangeEntry[] = [];
  const events: string[] = [];
  const update = createUpdateFactorySettings({
    entry,
    products: {
      findById: (id) => (id === PRODUCT.id ? PRODUCT : undefined),
    },
    settings: {
      get: () => ({ ...DEFAULT_FACTORY_SETTINGS, autoRun, ...before }),
      update: (changes, enteredBy) => {
        events.push("saved");
        saved.push(changes);
        entries.push(enteredBy);
        return { ...DEFAULT_FACTORY_SETTINGS, autoRun, ...before, ...changes };
      },
    },
    onSaved: () => {
      events.push("reconcile");
    },
    onMayStart: () => {
      events.push("check");
    },
    onIssueIntakeChanged: () => {
      events.push("issues");
    },
    onPullRequestReviewChanged: () => {
      events.push("pull_requests");
    },
    onMergedAuditEnabled: () => {
      events.push("audit");
    },
    onCanceledWorkShortened: () => {
      events.push("clean_up");
    },
  });
  return { update, saved, entries, events };
}

describe("createUpdateFactorySettings", () => {
  test.each([
    ["shorter", 7, 3, ["saved", "reconcile", "clean_up"]],
    ["longer", 7, 14, ["saved", "reconcile"]],
    ["the same", 7, 7, ["saved", "reconcile"]],
  ] as const)(
    "asks for a cleanup only when the canceled work is kept for a shorter time (%s)",
    (_case, before, after, expected) => {
      const { update, events } = setUp(false, { canceledWorkDays: before });

      update({ canceledWorkDays: after });

      expect(events).toEqual([...expected]);
    },
  );

  test("refuses a signature with a co-author line that GitHub cannot read", () => {
    const { update, saved } = setUp();

    const result = update({ commitSignature: "Co-Authored-By: A a@b.example" });

    expect({ result, saved }).toEqual({
      result: {
        ok: false,
        errors: [{ field: "commitSignature", code: "malformed_co_author" }],
      },
      saved: [],
    });
  });

  test("changes another setting while the stored signature has such a line", () => {
    const { update, saved } = setUp(false, {
      commitSignature: "Co-Authored-By: A a@b.example",
    });

    update({ budgetUsd: 20 });

    expect(saved).toEqual([{ budgetUsd: 20 }]);
  });

  test.each<SettingChangeEntry>(["api", "mcp"])(
    "saves the changes with the entry that it was made for (%s)",
    (entry) => {
      const { update, entries } = setUp(false, {}, entry);

      update({ autoRun: true });

      expect(entries).toEqual([entry]);
    },
  );

  test("saves the valid changes", () => {
    const { update, saved } = setUp();

    update({ autoRun: true, reviewBacklogLimit: 5 });

    expect(saved).toEqual([{ autoRun: true, reviewBacklogLimit: 5 }]);
  });

  test("returns the saved settings", () => {
    const { update } = setUp();

    expect(update({ autoRun: true })).toEqual({
      ok: true,
      value: { ...DEFAULT_FACTORY_SETTINGS, autoRun: true },
    });
  });

  test("rejects an override of the model while the saved base is not set", () => {
    const { update } = setUp();

    expect(update({ reviewModel: "haiku" })).toEqual({
      ok: false,
      errors: [{ field: "reviewModel", code: "invalid_value" }],
    });
  });

  test("accepts an override of the model after the saved base is set", () => {
    const { update, saved } = setUp(false, { agentModel: "opus" });

    update({ reviewModel: "haiku" });

    expect(saved).toEqual([{ reviewModel: "haiku" }]);
  });

  test("rejects clearing the saved base while an override is saved", () => {
    const { update } = setUp(false, {
      agentModel: "opus",
      reviewModel: "haiku",
    });

    expect(update({ agentModel: null })).toEqual({
      ok: false,
      errors: [{ field: "agentModel", code: "invalid_value" }],
    });
  });

  test("returns the reasons for invalid changes", () => {
    const { update } = setUp();

    expect(update({ autoRun: true, reviewBacklogLimit: 0 })).toEqual({
      ok: false,
      errors: [
        {
          field: "reviewBacklogLimit",
          code: "out_of_range",
          min: 1,
          max: 20,
          integer: true,
        },
      ],
    });
  });

  test("saves nothing when a change is invalid", () => {
    const { update, saved } = setUp();

    update({ autoRun: true, reviewBacklogLimit: 0 });

    expect(saved).toEqual([]);
  });

  test("asks for a start check after saving", () => {
    const { update, events } = setUp(false);

    update({ autoRun: true });

    expect(events).toEqual(["saved", "reconcile", "check"]);
  });

  test("applies the saved settings right after saving", () => {
    const { update, events } = setUp(true);

    update({ keepAwake: false });

    expect(events).toEqual(["saved", "reconcile"]);
  });

  test("does not apply anything when a change is invalid", () => {
    const { update, events } = setUp(true);

    update({ keepAwake: "no" });

    expect(events).toEqual([]);
  });

  test.each([
    ["auto run is turned on", false, { autoRun: true }],
    [
      "auto run is turned on with a limit",
      false,
      { autoRun: true, reviewBacklogLimit: 5 },
    ],
    [
      "the review backlog limit changes while on",
      true,
      { reviewBacklogLimit: 5 },
    ],
    [
      "the usage threshold changes while on",
      true,
      { usageThresholdPercent: 90 },
    ],
    [
      "the weekly usage threshold changes while on",
      true,
      { weeklyUsageThresholdPercent: 80 },
    ],
    ["the parallel runs change while on", true, { parallelRuns: 2 }],
    [
      "the limit of reported investigations changes while on",
      true,
      { reportedInvestigationLimit: 6 },
    ],
    [
      "the limit of the unattended fixes changes while on",
      true,
      { automatedRevisionLimit: 4 },
    ],
    ["the parallel writes change while on", true, { parallelWrites: 2 }],
    ["the parallel Docker runs change", true, { parallelDockerRuns: 2 }],
  ])("asks for a start check (%s)", (_case, autoRun, input) => {
    const { update, events } = setUp(autoRun);

    update(input);

    expect(events).toContain("check");
  });

  test.each([
    ["auto run was already on", true, { autoRun: true }],
    ["auto run is turned off", false, { autoRun: false }],
    ["auto run was on and is turned off", true, { autoRun: false }],
    [
      "auto run is turned off with a limit",
      true,
      { autoRun: false, reviewBacklogLimit: 5 },
    ],
    ["a limit changes while off", false, { reviewBacklogLimit: 5 }],
    [
      "a limit is saved with the same value",
      true,
      { reviewBacklogLimit: DEFAULT_FACTORY_SETTINGS.reviewBacklogLimit },
    ],
    ["the time limit changes while on", true, { timeLimitMinutes: 30 }],
    ["the change is invalid", false, { autoRun: true, reviewBacklogLimit: 0 }],
  ])("does not ask for a start check (%s)", (_case, autoRun, input) => {
    const { update, events } = setUp(autoRun);

    update(input);

    expect(events).not.toContain("check");
  });
});

describe("createUpdateFactorySettings and the Issues", () => {
  test.each([
    ["Issue intake is turned on", {}, { issueIntake: true }],
    [
      "the prefix changes while intake is on",
      { issueIntake: true },
      { issueLabelPrefix: "blog" },
    ],
    [
      "intake is turned on with a new prefix",
      {},
      { issueIntake: true, issueLabelPrefix: "blog" },
    ],
  ])("asks to read the Issues again (%s)", (_case, before, input) => {
    const { update, events } = setUp(false, before);

    update(input);

    expect(events).toContain("issues");
  });

  test.each([
    [
      "the prefix changes while intake is off",
      {},
      { issueLabelPrefix: "blog" },
    ],
    ["intake is turned off", { issueIntake: true }, { issueIntake: false }],
    [
      "intake stays on with the same prefix",
      { issueIntake: true },
      { issueIntake: true, issueLabelPrefix: "afk" },
    ],
    [
      "another setting changes while on",
      { issueIntake: true },
      { budgetUsd: 5 },
    ],
  ])("does not ask to read the Issues again (%s)", (_case, before, input) => {
    const { update, events } = setUp(false, before);

    update(input);

    expect(events).not.toContain("issues");
  });

  test("does not ask when a change is invalid", () => {
    const { update, events } = setUp();

    update({ issueIntake: "yes" });

    expect(events).toEqual([]);
  });
});

describe("createUpdateFactorySettings and the pull request reviews", () => {
  test.each([
    ["the review is turned on", {}, { pullRequestReview: true }],
    [
      "the prefix changes while the review is on",
      { pullRequestReview: true },
      { issueLabelPrefix: "blog" },
    ],
    [
      "the review is turned on with a new prefix",
      {},
      { pullRequestReview: true, issueLabelPrefix: "blog" },
    ],
    [
      "the posting is turned on while the review is on",
      { pullRequestReview: true },
      { pullRequestReviewPosting: true },
    ],
  ])("asks to read the pull requests again (%s)", (_case, before, input) => {
    const { update, events } = setUp(false, before);

    update(input);

    expect(events).toContain("pull_requests");
  });

  test.each([
    [
      "the prefix changes while the review is off",
      {},
      { issueLabelPrefix: "blog" },
    ],
    [
      "the review is turned off",
      { pullRequestReview: true },
      { pullRequestReview: false },
    ],
    [
      "the review stays on with the same prefix",
      { pullRequestReview: true },
      { pullRequestReview: true, issueLabelPrefix: "afk" },
    ],
    [
      "another setting changes while on",
      { pullRequestReview: true },
      { budgetUsd: 5 },
    ],
    [
      "the posting is turned on while the review is off",
      {},
      { pullRequestReviewPosting: true },
    ],
    [
      "the posting stays on",
      { pullRequestReview: true, pullRequestReviewPosting: true },
      { pullRequestReviewPosting: true },
    ],
    [
      "the posting is turned off",
      { pullRequestReview: true, pullRequestReviewPosting: true },
      { pullRequestReviewPosting: false },
    ],
  ])(
    "does not ask to read the pull requests again (%s)",
    (_case, before, input) => {
      const { update, events } = setUp(false, before);

      update(input);

      expect(events).not.toContain("pull_requests");
    },
  );

  test("asks to look for an audit when the merged audit is turned on", () => {
    const { update, events } = setUp();

    update({ mergedAudit: true });

    expect(events).toEqual(["saved", "reconcile", "audit"]);
  });

  test.each<[string, Partial<FactorySettings>, Partial<FactorySettings>]>([
    ["it stays on", { mergedAudit: true }, { mergedAudit: true }],
    ["it is turned off", { mergedAudit: true }, { mergedAudit: false }],
    [
      "another setting changes while on",
      { mergedAudit: true },
      { budgetUsd: 5 },
    ],
    ["another setting changes while off", {}, { budgetUsd: 5 }],
  ])("does not ask to look for an audit when %s", (_case, before, input) => {
    const { update, events } = setUp(false, before);

    update(input);

    expect(events).not.toContain("audit");
  });

  test("does not read the Issues again for the review switch alone", () => {
    const { update, events } = setUp();

    update({ pullRequestReview: true });

    expect(events).not.toContain("issues");
  });
});

describe("createUpdateFactorySettings with the destination of the audit items", () => {
  const DESTINATION = { productId: "product-a", repository: "acme/api" };

  test("saves a destination that a live product has as its repository", () => {
    const { update, saved } = setUp();

    update({ auditItemDestination: DESTINATION });

    expect(saved).toEqual([{ auditItemDestination: DESTINATION }]);
  });

  test("saves null as clearing the destination", () => {
    const { update, saved } = setUp(false, {
      auditItemDestination: DESTINATION,
    });

    update({ auditItemDestination: null });

    expect(saved).toEqual([{ auditItemDestination: null }]);
  });

  test("rejects a product that is not alive", () => {
    const { update } = setUp();

    expect(
      update({
        auditItemDestination: { productId: "product-gone", repository: "x/y" },
      }),
    ).toEqual({
      ok: false,
      errors: [{ field: "auditItemDestination", code: "invalid_value" }],
    });
  });

  test("rejects a repository that the product does not have", () => {
    const { update } = setUp();

    expect(
      update({
        auditItemDestination: {
          productId: "product-a",
          repository: "acme/other",
        },
      }),
    ).toEqual({
      ok: false,
      errors: [{ field: "auditItemDestination", code: "invalid_value" }],
    });
  });

  test("rejects the extension repository of the product", () => {
    const { update } = setUp();

    expect(
      update({
        auditItemDestination: {
          productId: "product-a",
          repository: "acme/ext",
        },
      }),
    ).toEqual({
      ok: false,
      errors: [{ field: "auditItemDestination", code: "invalid_value" }],
    });
  });

  test("saves nothing when the destination is rejected", () => {
    const { update, saved } = setUp();

    update({
      auditItemDestination: { productId: "product-gone", repository: "x/y" },
      autoRun: true,
    });

    expect(saved).toEqual([]);
  });

  test("does not look at the stored destination when it is not sent", () => {
    const { update, saved } = setUp(false, {
      auditItemDestination: { productId: "product-gone", repository: "x/y" },
    });

    update({ budgetUsd: 5 });

    expect(saved).toEqual([{ budgetUsd: 5 }]);
  });
});
