import { describe, expect, test } from "bun:test";

import {
  DEFAULT_FACTORY_SETTINGS,
  type FactorySettings,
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
      timeLimitMinutes: 60,
      budgetUsd: 10,
      usageThresholdPercent: 80,
      weeklyUsageThresholdPercent: 90,
      reviewBacklogLimit: 3,
      issueLabelPrefix: "afk",
      agentModel: null,
      agentEffort: null,
      readModel: null,
      readEffort: null,
      answerModel: null,
      answerEffort: null,
      readinessModel: null,
      readinessEffort: null,
    });
  });
});

describe("validateFactorySettingsChanges", () => {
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
    ["review draft all", { reviewDraft: "all" }],
    ["review draft others", { reviewDraft: "others" }],
    ["review draft none", { reviewDraft: "none" }],
    ["issue label prefix", { issueLabelPrefix: "blog-team" }],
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
    ["base effort", { agentEffort: "xhigh" }],
    ["lowest effort", { agentEffort: "low" }],
    [
      "overrides with the base",
      { agentModel: "opus", readModel: "haiku", answerModel: "sonnet" },
    ],
    [
      "effort overrides with the base",
      { agentEffort: "high", readEffort: "low", readinessEffort: "medium" },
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
    ["readModel", "an empty string", { agentModel: "opus", readModel: "" }],
    ["agentEffort", "an unknown word", { agentEffort: "ultra" }],
    ["answerEffort", "a number", { agentEffort: "low", answerEffort: 3 }],
  ])("rejects %s (%s) as an invalid value", (field, _case, input) => {
    expect(
      validateFactorySettingsChanges(input, DEFAULT_FACTORY_SETTINGS),
    ).toEqual({ ok: false, errors: [{ field, code: "invalid_value" }] });
  });

  test("rejects an override of the model while the base model is not set", () => {
    expect(
      validateFactorySettingsChanges(
        { readModel: "haiku" },
        DEFAULT_FACTORY_SETTINGS,
      ),
    ).toEqual({
      ok: false,
      errors: [{ field: "readModel", code: "invalid_value" }],
    });
  });

  test("rejects an override of the effort while the base effort is not set", () => {
    expect(
      validateFactorySettingsChanges(
        { readinessEffort: "low" },
        { ...DEFAULT_FACTORY_SETTINGS, agentModel: "opus" },
      ),
    ).toEqual({
      ok: false,
      errors: [{ field: "readinessEffort", code: "invalid_value" }],
    });
  });

  test("rejects clearing the base model while an override is still set", () => {
    expect(
      validateFactorySettingsChanges(
        { agentModel: null },
        {
          ...DEFAULT_FACTORY_SETTINGS,
          agentModel: "opus",
          answerModel: "haiku",
        },
      ),
    ).toEqual({
      ok: false,
      errors: [{ field: "agentModel", code: "invalid_value" }],
    });
  });

  test("rejects clearing the base effort while an override is still set", () => {
    expect(
      validateFactorySettingsChanges(
        { agentEffort: null },
        {
          ...DEFAULT_FACTORY_SETTINGS,
          agentEffort: "high",
          readEffort: "low",
        },
      ),
    ).toEqual({
      ok: false,
      errors: [{ field: "agentEffort", code: "invalid_value" }],
    });
  });

  test("accepts clearing the base together with its overrides", () => {
    expect(
      validateFactorySettingsChanges(
        { agentModel: null, readModel: null },
        {
          ...DEFAULT_FACTORY_SETTINGS,
          agentModel: "opus",
          readModel: "haiku",
        },
      ),
    ).toEqual({ ok: true, value: { agentModel: null, readModel: null } });
  });

  test("blames the override that is set in the same change as clearing the base", () => {
    expect(
      validateFactorySettingsChanges(
        { agentModel: null, readModel: "haiku" },
        { ...DEFAULT_FACTORY_SETTINGS, agentModel: "opus" },
      ),
    ).toEqual({
      ok: false,
      errors: [{ field: "readModel", code: "invalid_value" }],
    });
  });

  test("blames both the base and the added override when a stored override stays", () => {
    expect(
      validateFactorySettingsChanges(
        { agentModel: null, answerModel: "sonnet" },
        {
          ...DEFAULT_FACTORY_SETTINGS,
          agentModel: "opus",
          readModel: "haiku",
        },
      ),
    ).toEqual({
      ok: false,
      errors: [
        { field: "answerModel", code: "invalid_value" },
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
          readModel: "haiku",
          answerModel: "sonnet",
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
          readModel: "haiku",
        },
      ),
    ).toEqual({ ok: true, value: { agentModel: "sonnet" } });
  });
});
