import { describe, expect, test } from "bun:test";

import {
  DEFAULT_FACTORY_SETTINGS,
  type FactorySettings,
  isAuditItemDestination,
  sameAuditItemDestination,
  validateFactorySettingsChanges,
} from "@/server/domain/factory-settings";

describe("DEFAULT_FACTORY_SETTINGS", () => {
  test("starts with auto run off and the Mac kept awake", () => {
    expect(DEFAULT_FACTORY_SETTINGS).toEqual({
      autoRun: false,
      keepAwake: true,
      issueIntake: false,
      pullRequestReview: false,
      pullRequestReviewPosting: false,
      reviewDraft: "others",
      reviewFindingFix: true,
      prePrReview: false,
      mergedAudit: false,
      mcpDocumentApproval: true,
      mcpResultAnswers: true,
      mcpWorkRequests: true,
      mcpGithubWrites: true,
      mcpWorkflowApproval: false,
      autoUpdate: false,
      autoUpdateIntervalHours: 3,
      timeLimitMinutes: 60,
      budgetUsd: 10,
      usageThresholdPercent: 80,
      weeklyUsageThresholdPercent: 90,
      reviewBacklogLimit: 3,
      parallelRuns: 1,
      parallelWrites: 1,
      parallelDockerRuns: 1,
      canceledWorkDays: 30,
      issueLabelPrefix: "afk",
      auditItemDestination: null,
      agentModel: null,
      agentEffort: null,
      reviewEffort: null,
      planModel: null,
      reviewModel: null,
      textModel: null,
      readinessModel: null,
      commitSignature:
        "Co-Authored-By: afktory <375400908+afktory@users.noreply.github.com>",
      requirementsBudgetUsd: 2,
      requirementsTimeMinutes: 10,
      designBudgetUsd: 5,
      designTimeMinutes: 15,
      refutationBudgetUsd: 4,
      refutationTimeMinutes: 10,
      refutationAnswerBudgetUsd: 1,
      refutationAnswerTimeMinutes: 5,
      mockupBudgetUsd: 2,
      mockupTimeMinutes: 10,
      prePrReviewBudgetUsd: 4,
      prePrReviewTimeMinutes: 10,
      prePrReviewTotalBudgetUsd: 18,
      prePrReviewTotalTimeMinutes: 30,
      prePrFixBudgetUsd: 4,
      prePrFixTimeMinutes: 15,
      claimCheckBudgetUsd: 0.5,
      claimCheckTimeMinutes: 3,
      findingFixLimit: 3,
      rereviewLimit: 3,
      ciFixLimit: 2,
      automatedRevisionLimit: 3,
      gateRedoLimit: 2,
      mockupRedoLimit: 2,
      mcpOpenItemLimit: 20,
      issueOpenItemLimit: 20,
      pullRequestOpenItemLimit: 10,
      reportedInvestigationLimit: 5,
      improvementOpenItemLimit: 1,
      auditOpenItemLimit: 1,
      auditDailySampleLimit: 1,
    });
  });
});

describe("validateFactorySettingsChanges", () => {
  test("returns the commit signature after it is tidied", () => {
    expect(
      validateFactorySettingsChanges(
        { commitSignature: "\r\nBy: A  \r\n" },
        DEFAULT_FACTORY_SETTINGS,
      ),
    ).toEqual({ ok: true, value: { commitSignature: "By: A" } });
  });

  test("returns the reasons of the commit signature with those of the other fields", () => {
    expect(
      validateFactorySettingsChanges(
        { commitSignature: "Fixes #12", budgetUsd: "abc" },
        DEFAULT_FACTORY_SETTINGS,
      ),
    ).toEqual({
      ok: false,
      errors: [
        { field: "commitSignature", code: "closing_reference" },
        { field: "budgetUsd", code: "invalid_value" },
      ],
    });
  });

  test.each<[string, Partial<FactorySettings>]>([
    ["time limit", { timeLimitMinutes: 30 }],
    ["lowest time limit", { timeLimitMinutes: 5 }],
    ["highest time limit", { timeLimitMinutes: 480 }],
    ["lowest budget", { budgetUsd: 0.5 }],
    ["highest budget", { budgetUsd: 100 }],
    ["fractional budget", { budgetUsd: 12.25 }],
    ["lowest threshold", { usageThresholdPercent: 10 }],
    ["highest threshold", { usageThresholdPercent: 100 }],
    ["lowest weekly threshold", { weeklyUsageThresholdPercent: 10 }],
    ["highest weekly threshold", { weeklyUsageThresholdPercent: 100 }],
    ["lowest review backlog", { reviewBacklogLimit: 1 }],
    ["highest review backlog", { reviewBacklogLimit: 20 }],
    ["auto run on", { autoRun: true }],
    ["auto run off", { autoRun: false }],
    ["keep awake on", { keepAwake: true }],
    ["keep awake off", { keepAwake: false }],
    ["issue intake on", { issueIntake: true }],
    ["issue intake off", { issueIntake: false }],
    ["pull request review on", { pullRequestReview: true }],
    ["pull request review off", { pullRequestReview: false }],
    ["review posting on", { pullRequestReviewPosting: true }],
    ["review posting off", { pullRequestReviewPosting: false }],
    ["pre-PR review on", { prePrReview: true }],
    ["pre-PR review off", { prePrReview: false }],
    ["merged audit on", { mergedAudit: true }],
    ["merged audit off", { mergedAudit: false }],
    ["MCP document approval on", { mcpDocumentApproval: true }],
    ["MCP document approval off", { mcpDocumentApproval: false }],
    ["MCP result answers on", { mcpResultAnswers: true }],
    ["MCP result answers off", { mcpResultAnswers: false }],
    ["MCP work requests on", { mcpWorkRequests: true }],
    ["MCP work requests off", { mcpWorkRequests: false }],
    ["MCP GitHub writes on", { mcpGithubWrites: true }],
    ["MCP GitHub writes off", { mcpGithubWrites: false }],
    ["MCP workflow approval on", { mcpWorkflowApproval: true }],
    ["MCP workflow approval off", { mcpWorkflowApproval: false }],
    ["auto update on", { autoUpdate: true }],
    ["auto update off", { autoUpdate: false }],
    ["review draft all", { reviewDraft: "all" }],
    ["review draft others", { reviewDraft: "others" }],
    ["review draft none", { reviewDraft: "none" }],
    ["one parallel run", { parallelRuns: 1 }],
    ["two parallel runs", { parallelRuns: 2 }],
    ["three parallel runs", { parallelRuns: 3 }],
    ["one parallel write", { parallelWrites: 1 }],
    ["two parallel writes", { parallelWrites: 2 }],
    ["one parallel Docker run", { parallelDockerRuns: 1 }],
    ["two parallel Docker runs", { parallelDockerRuns: 2 }],
    ["canceled work for 1 day", { canceledWorkDays: 1 }],
    ["canceled work for 3 days", { canceledWorkDays: 3 }],
    ["canceled work for 7 days", { canceledWorkDays: 7 }],
    ["canceled work for 14 days", { canceledWorkDays: 14 }],
    ["canceled work for 30 days", { canceledWorkDays: 30 }],
    ["no update interval", { autoUpdateIntervalHours: 0 }],
    ["an update interval of 1 hour", { autoUpdateIntervalHours: 1 }],
    ["an update interval of 3 hours", { autoUpdateIntervalHours: 3 }],
    ["an update interval of 6 hours", { autoUpdateIntervalHours: 6 }],
    ["an update interval of 12 hours", { autoUpdateIntervalHours: 12 }],
    ["an update interval of 24 hours", { autoUpdateIntervalHours: 24 }],
    ["issue label prefix", { issueLabelPrefix: "blog-team" }],
    [
      "audit item destination",
      { auditItemDestination: { productId: "p", repository: "acme/api" } },
    ],
    ["cleared audit item destination", { auditItemDestination: null }],
  ])("accepts the value (%s)", (_case, input) => {
    expect(
      validateFactorySettingsChanges(input, DEFAULT_FACTORY_SETTINGS),
    ).toEqual({
      ok: true,
      value: input,
    });
  });

  test("accepts an empty input as no changes", () => {
    expect(
      validateFactorySettingsChanges({}, DEFAULT_FACTORY_SETTINGS),
    ).toEqual({ ok: true, value: {} });
  });

  test("leaves out the fields that are undefined", () => {
    expect(
      validateFactorySettingsChanges(
        { autoRun: undefined, timeLimitMinutes: 30 },
        DEFAULT_FACTORY_SETTINGS,
      ),
    ).toEqual({ ok: true, value: { timeLimitMinutes: 30 } });
  });

  test.each([
    [
      "timeLimitMinutes",
      "below the range",
      { timeLimitMinutes: 4 },
      { min: 5, max: 480, integer: true },
    ],
    [
      "timeLimitMinutes",
      "above the range",
      { timeLimitMinutes: 481 },
      { min: 5, max: 480, integer: true },
    ],
    [
      "timeLimitMinutes",
      "not an integer",
      { timeLimitMinutes: 1.5 },
      { min: 5, max: 480, integer: true },
    ],
    [
      "timeLimitMinutes",
      "inside the range but not an integer",
      { timeLimitMinutes: 60.5 },
      { min: 5, max: 480, integer: true },
    ],
    [
      "budgetUsd",
      "below the range",
      { budgetUsd: 0.4 },
      { min: 0.5, max: 100, integer: false },
    ],
    [
      "budgetUsd",
      "above the range",
      { budgetUsd: 100.1 },
      { min: 0.5, max: 100, integer: false },
    ],
    [
      "usageThresholdPercent",
      "below the range",
      { usageThresholdPercent: 9 },
      { min: 10, max: 100, integer: true },
    ],
    [
      "usageThresholdPercent",
      "above the range",
      { usageThresholdPercent: 101 },
      { min: 10, max: 100, integer: true },
    ],
    [
      "usageThresholdPercent",
      "not an integer",
      { usageThresholdPercent: 50.5 },
      { min: 10, max: 100, integer: true },
    ],
    [
      "weeklyUsageThresholdPercent",
      "below the range",
      { weeklyUsageThresholdPercent: 9 },
      { min: 10, max: 100, integer: true },
    ],
    [
      "weeklyUsageThresholdPercent",
      "above the range",
      { weeklyUsageThresholdPercent: 101 },
      { min: 10, max: 100, integer: true },
    ],
    [
      "weeklyUsageThresholdPercent",
      "not an integer",
      { weeklyUsageThresholdPercent: 50.5 },
      { min: 10, max: 100, integer: true },
    ],
    [
      "reviewBacklogLimit",
      "below the range",
      { reviewBacklogLimit: 0 },
      { min: 1, max: 20, integer: true },
    ],
    [
      "reviewBacklogLimit",
      "above the range",
      { reviewBacklogLimit: 21 },
      { min: 1, max: 20, integer: true },
    ],
    [
      "reviewBacklogLimit",
      "not an integer",
      { reviewBacklogLimit: 2.5 },
      { min: 1, max: 20, integer: true },
    ],
  ])("rejects %s (%s) as out of range", (field, _case, input, range) => {
    expect(
      validateFactorySettingsChanges(input, DEFAULT_FACTORY_SETTINGS),
    ).toEqual({
      ok: false,
      errors: [{ field, code: "out_of_range", ...range }],
    });
  });

  test.each([
    ["timeLimitMinutes", "a string", { timeLimitMinutes: "x" }],
    ["timeLimitMinutes", "NaN", { timeLimitMinutes: Number.NaN }],
    [
      "timeLimitMinutes",
      "Infinity",
      { timeLimitMinutes: Number.POSITIVE_INFINITY },
    ],
    ["timeLimitMinutes", "null", { timeLimitMinutes: null }],
    ["budgetUsd", "a string", { budgetUsd: "5" }],
    ["budgetUsd", "a boolean", { budgetUsd: true }],
    ["autoRun", "a string", { autoRun: "yes" }],
    ["keepAwake", "a string", { keepAwake: "yes" }],
    ["keepAwake", "a number", { keepAwake: 1 }],
    [
      "pullRequestReviewPosting",
      "a string",
      { pullRequestReviewPosting: "on" },
    ],
    ["reviewDraft", "an unknown word", { reviewDraft: "some" }],
    ["reviewDraft", "a boolean", { reviewDraft: true }],
    ["parallelRuns", "zero", { parallelRuns: 0 }],
    ["parallelRuns", "four", { parallelRuns: 4 }],
    ["parallelRuns", "a fraction", { parallelRuns: 1.5 }],
    ["parallelRuns", "a string", { parallelRuns: "2" }],
    ["parallelRuns", "null", { parallelRuns: null }],
    ["parallelWrites", "zero", { parallelWrites: 0 }],
    ["parallelWrites", "three", { parallelWrites: 3 }],
    ["parallelWrites", "a string", { parallelWrites: "2" }],
    ["parallelWrites", "null", { parallelWrites: null }],
    ["parallelDockerRuns", "zero", { parallelDockerRuns: 0 }],
    ["parallelDockerRuns", "three", { parallelDockerRuns: 3 }],
    ["parallelDockerRuns", "a string", { parallelDockerRuns: "2" }],
    ["canceledWorkDays", "zero", { canceledWorkDays: 0 }],
    ["canceledWorkDays", "a number in between", { canceledWorkDays: 5 }],
    ["canceledWorkDays", "a string", { canceledWorkDays: "7" }],
    ["autoUpdateIntervalHours", "two", { autoUpdateIntervalHours: 2 }],
    ["autoUpdateIntervalHours", "negative", { autoUpdateIntervalHours: -1 }],
    ["autoUpdateIntervalHours", "over a day", { autoUpdateIntervalHours: 48 }],
    ["autoUpdateIntervalHours", "a string", { autoUpdateIntervalHours: "3" }],
    ["autoUpdateIntervalHours", "null", { autoUpdateIntervalHours: null }],
  ])("rejects %s (%s) as an invalid value", (field, _case, input) => {
    expect(
      validateFactorySettingsChanges(input, DEFAULT_FACTORY_SETTINGS),
    ).toEqual({
      ok: false,
      errors: [{ field, code: "invalid_value" }],
    });
  });

  test.each<[string, unknown, "required" | "invalid_value"]>([
    ["an empty prefix", "", "required"],
    ["an uppercase prefix", "Afk", "invalid_value"],
    ["a prefix with a space", "my team", "invalid_value"],
    ["a number", 3, "invalid_value"],
    ["null", null, "invalid_value"],
  ])("rejects the issue label prefix (%s)", (_case, prefix, code) => {
    expect(
      validateFactorySettingsChanges(
        { issueLabelPrefix: prefix },
        DEFAULT_FACTORY_SETTINGS,
      ),
    ).toEqual({ ok: false, errors: [{ field: "issueLabelPrefix", code }] });
  });

  test("rejects an issue label prefix that is too long", () => {
    expect(
      validateFactorySettingsChanges(
        { issueLabelPrefix: "a".repeat(45) },
        DEFAULT_FACTORY_SETTINGS,
      ),
    ).toEqual({
      ok: false,
      errors: [{ field: "issueLabelPrefix", code: "too_long", max: 44 }],
    });
  });

  test.each<[string, unknown]>([
    ["a string", "acme/api"],
    ["an empty object", {}],
    ["a missing repository", { productId: "p" }],
    ["a missing product", { repository: "acme/api" }],
    ["an empty product", { productId: "", repository: "acme/api" }],
    ["an empty repository", { productId: "p", repository: "" }],
    ["a number as the product", { productId: 1, repository: "acme/api" }],
    ["a number as the repository", { productId: "p", repository: 1 }],
    ["an extra field", { productId: "p", repository: "acme/api", extra: "x" }],
  ])("rejects the audit item destination (%s)", (_case, destination) => {
    expect(
      validateFactorySettingsChanges(
        { auditItemDestination: destination },
        DEFAULT_FACTORY_SETTINGS,
      ),
    ).toEqual({
      ok: false,
      errors: [{ field: "auditItemDestination", code: "invalid_value" }],
    });
  });

  test("keeps only the two fields of a valid destination", () => {
    const result = validateFactorySettingsChanges(
      { auditItemDestination: { productId: "p", repository: "acme/api" } },
      DEFAULT_FACTORY_SETTINGS,
    );

    expect(result).toEqual({
      ok: true,
      value: {
        auditItemDestination: { productId: "p", repository: "acme/api" },
      },
    });
  });

  test("reports every invalid field", () => {
    expect(
      validateFactorySettingsChanges(
        { timeLimitMinutes: 1, budgetUsd: 0 },
        DEFAULT_FACTORY_SETTINGS,
      ),
    ).toEqual({
      ok: false,
      errors: [
        {
          field: "timeLimitMinutes",
          code: "out_of_range",
          min: 5,
          max: 480,
          integer: true,
        },
        {
          field: "budgetUsd",
          code: "out_of_range",
          min: 0.5,
          max: 100,
          integer: false,
        },
      ],
    });
  });

  test.each<[string, Partial<FactorySettings>]>([
    ["base model", { agentModel: "sonnet" }],
    ["base model cleared", { agentModel: null }],
    [
      "codex models beside a base of claude",
      {
        agentModel: "opus",
        planModel: "gpt-6.2-sol",
        reviewModel: "gpt-6-luna",
        readinessModel: "gpt-6-luna",
      },
    ],
    [
      "codex models of the base and the text",
      { agentModel: "gpt-6.2-sol", textModel: "gpt-6-luna" },
    ],
    ["base effort", { agentEffort: "xhigh" }],
    ["lowest effort", { agentEffort: "low" }],
    ["effort of the review without the base", { reviewEffort: "xhigh" }],
    ["effort of the review cleared", { reviewEffort: null }],
    [
      "overrides with the base",
      { agentModel: "opus", planModel: "haiku", textModel: "sonnet" },
    ],
  ])("accepts the model and the effort (%s)", (_case, input) => {
    expect(
      validateFactorySettingsChanges(input, DEFAULT_FACTORY_SETTINGS),
    ).toEqual({ ok: true, value: input });
  });

  test.each([
    ["agentModel", "an unknown name", { agentModel: "gpt" }],
    ["agentModel", "a full name", { agentModel: "claude-sonnet-5-5" }],
    ["agentModel", "a number", { agentModel: 1 }],
    [
      "textModel",
      "a codex model beside a base of claude",
      { agentModel: "opus", textModel: "gpt-6-luna" },
    ],
    ["planModel", "an empty string", { agentModel: "opus", planModel: "" }],
    ["agentEffort", "an unknown word", { agentEffort: "ultra" }],
    ["agentEffort", "a number", { agentEffort: 3 }],
    ["reviewEffort", "an unknown word", { reviewEffort: "ultra" }],
  ])("rejects %s (%s) as an invalid value", (field, _case, input) => {
    expect(
      validateFactorySettingsChanges(input, DEFAULT_FACTORY_SETTINGS),
    ).toEqual({ ok: false, errors: [{ field, code: "invalid_value" }] });
  });

  test("rejects an override of the model while the base model is not set", () => {
    expect(
      validateFactorySettingsChanges(
        { planModel: "haiku" },
        DEFAULT_FACTORY_SETTINGS,
      ),
    ).toEqual({
      ok: false,
      errors: [{ field: "planModel", code: "invalid_value" }],
    });
  });

  test("rejects clearing the base model while an override is still set", () => {
    expect(
      validateFactorySettingsChanges(
        { agentModel: null },
        {
          ...DEFAULT_FACTORY_SETTINGS,
          agentModel: "opus",
          textModel: "haiku",
        },
      ),
    ).toEqual({
      ok: false,
      errors: [{ field: "agentModel", code: "invalid_value" }],
    });
  });

  // PR の本文と回答は、実装のセッションを続ける。別の CLI では続けられない。
  test("rejects a base of codex while the text keeps a model of claude", () => {
    expect(
      validateFactorySettingsChanges(
        { agentModel: "gpt-6.2-sol" },
        {
          ...DEFAULT_FACTORY_SETTINGS,
          agentModel: "opus",
          textModel: "haiku",
        },
      ),
    ).toEqual({
      ok: false,
      errors: [{ field: "agentModel", code: "invalid_value" }],
    });
  });

  test("accepts clearing the base together with its overrides", () => {
    expect(
      validateFactorySettingsChanges(
        { agentModel: null, planModel: null },
        {
          ...DEFAULT_FACTORY_SETTINGS,
          agentModel: "opus",
          planModel: "haiku",
        },
      ),
    ).toEqual({ ok: true, value: { agentModel: null, planModel: null } });
  });

  test("blames the override that is set in the same change as clearing the base", () => {
    expect(
      validateFactorySettingsChanges(
        { agentModel: null, planModel: "haiku" },
        { ...DEFAULT_FACTORY_SETTINGS, agentModel: "opus" },
      ),
    ).toEqual({
      ok: false,
      errors: [{ field: "planModel", code: "invalid_value" }],
    });
  });

  test("blames both the base and the added override when a stored override stays", () => {
    expect(
      validateFactorySettingsChanges(
        { agentModel: null, textModel: "sonnet" },
        {
          ...DEFAULT_FACTORY_SETTINGS,
          agentModel: "opus",
          planModel: "haiku",
        },
      ),
    ).toEqual({
      ok: false,
      errors: [
        { field: "textModel", code: "invalid_value" },
        { field: "agentModel", code: "invalid_value" },
      ],
    });
  });

  test("blames the base once when two stored overrides stay", () => {
    expect(
      validateFactorySettingsChanges(
        { agentModel: null },
        {
          ...DEFAULT_FACTORY_SETTINGS,
          agentModel: "opus",
          planModel: "haiku",
          textModel: "sonnet",
        },
      ),
    ).toEqual({
      ok: false,
      errors: [{ field: "agentModel", code: "invalid_value" }],
    });
  });

  test("accepts an override that was already set while the base stays", () => {
    expect(
      validateFactorySettingsChanges(
        { agentModel: "sonnet" },
        {
          ...DEFAULT_FACTORY_SETTINGS,
          agentModel: "opus",
          planModel: "haiku",
        },
      ),
    ).toEqual({ ok: true, value: { agentModel: "sonnet" } });
  });
});

describe("isAuditItemDestination", () => {
  test("accepts a product and a repository", () => {
    expect(
      isAuditItemDestination({ productId: "p", repository: "acme/api" }),
    ).toBe(true);
  });

  test("rejects null", () => {
    expect(isAuditItemDestination(null)).toBe(false);
  });
});

describe("sameAuditItemDestination", () => {
  const A = { productId: "p", repository: "acme/api" };

  test("treats two nulls as the same", () => {
    expect(sameAuditItemDestination(null, null)).toBe(true);
  });

  test("treats null and a destination as different", () => {
    expect(sameAuditItemDestination(null, A)).toBe(false);
  });

  test("treats a destination and null as different", () => {
    expect(sameAuditItemDestination(A, null)).toBe(false);
  });

  test("compares the product and the repository by value", () => {
    expect(sameAuditItemDestination(A, { ...A })).toBe(true);
  });

  test("treats another repository as different", () => {
    expect(
      sameAuditItemDestination(A, { productId: "p", repository: "acme/web" }),
    ).toBe(false);
  });

  test("treats another product as different", () => {
    expect(
      sameAuditItemDestination(A, { productId: "q", repository: "acme/api" }),
    ).toBe(false);
  });
});
