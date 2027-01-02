import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { sql } from "drizzle-orm";

import { UNRECORDED_COMMIT_TRAILER } from "@/server/domain/commit-signature";
import {
  DEFAULT_FACTORY_SETTINGS,
  type FactorySettings,
} from "@/server/domain/factory-settings";
import { isReadableSettingChange } from "@/server/domain/setting-change";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import {
  createSqliteFactorySettingsRepository,
  updateFactorySettingsIn,
} from "@/server/infrastructure/db/sqlite-factory-settings-repository";
import { createSqliteSettingChangeRepository } from "@/server/infrastructure/db/sqlite-setting-change-repository";
import { openTestDatabase } from "@/server/infrastructure/db/test-database.test-support";
import { systemClock } from "@/server/infrastructure/system-clock";

let db: AppDatabase;

beforeEach(() => {
  db = openTestDatabase();
});

afterEach(() => {
  db.$client.close();
});

const NOW = new Date("2026-12-10T01:00:00.000Z");

const CLOCK = { now: () => NOW };

// すべての項目を、既定値と違う値にする変更。
const ALL_CHANGED: FactorySettings = {
  autoRun: true,
  keepAwake: false,
  issueIntake: true,
  pullRequestReview: true,
  pullRequestReviewPosting: true,
  reviewDraft: "none",
  reviewFindingFix: false,
  prePrReview: true,
  mergedAudit: true,
  mcpDocumentApproval: false,
  mcpResultAnswers: false,
  mcpWorkRequests: false,
  mcpGithubWrites: false,
  mcpWorkflowApproval: true,
  autoUpdate: true,
  autoUpdateIntervalHours: 12,
  timeLimitMinutes: 30,
  budgetUsd: 2.5,
  usageThresholdPercent: 50,
  weeklyUsageThresholdPercent: 70,
  reviewBacklogLimit: 5,
  parallelRuns: 3,
  parallelWrites: 2,
  parallelDockerRuns: 2,
  canceledWorkDays: 7,
  issueLabelPrefix: "blog",
  auditItemDestination: { productId: "product-a", repository: "acme/api" },
  agentModel: "opus",
  agentEffort: "high",
  reviewEffort: "xhigh",
  planModel: "sonnet",
  reviewModel: "gpt-6-luna",
  textModel: "opus",
  readinessModel: "fable",
  commitSignature: "Made by the factory\n\nSigned-off-by: A <a@example.com>",
  requirementsBudgetUsd: 4,
  requirementsTimeMinutes: 20,
  designBudgetUsd: 10,
  designTimeMinutes: 30,
  refutationBudgetUsd: 6,
  refutationTimeMinutes: 20,
  refutationAnswerBudgetUsd: 2,
  refutationAnswerTimeMinutes: 10,
  mockupBudgetUsd: 4,
  mockupTimeMinutes: 20,
  prePrReviewBudgetUsd: 6,
  prePrReviewTimeMinutes: 20,
  prePrReviewTotalBudgetUsd: 10,
  prePrReviewTotalTimeMinutes: 40,
  prePrFixBudgetUsd: 8,
  prePrFixTimeMinutes: 30,
  claimCheckBudgetUsd: 1,
  claimCheckTimeMinutes: 6,
  findingFixLimit: 5,
  rereviewLimit: 4,
  ciFixLimit: 1,
  automatedRevisionLimit: 6,
  gateRedoLimit: 3,
  mockupRedoLimit: 4,
  mcpOpenItemLimit: 30,
  issueOpenItemLimit: 40,
  pullRequestOpenItemLimit: 5,
  reportedInvestigationLimit: 2,
  improvementOpenItemLimit: 2,
  auditOpenItemLimit: 3,
  auditDailySampleLimit: 4,
};

function history() {
  return createSqliteSettingChangeRepository(db)
    .list({ since: null, until: null, limit: 100 })
    .filter(isReadableSettingChange);
}

describe("createSqliteFactorySettingsRepository", () => {
  test("returns the defaults when nothing is saved", () => {
    const repository = createSqliteFactorySettingsRepository(db, {
      clock: systemClock,
    });

    expect(repository.get()).toEqual(DEFAULT_FACTORY_SETTINGS);
  });

  test("reads back the updated values", () => {
    const repository = createSqliteFactorySettingsRepository(db, {
      clock: systemClock,
    });

    repository.update(ALL_CHANGED, "api");

    expect(repository.get()).toEqual(ALL_CHANGED);
  });

  test("saves only the stage limits that differ from the defaults", () => {
    const repository = createSqliteFactorySettingsRepository(db, {
      clock: systemClock,
    });

    repository.update({ designBudgetUsd: 8, designTimeMinutes: 15 }, "api");

    expect(
      db.values(sql`SELECT limit_overrides FROM factory_settings`),
    ).toEqual([['{"designBudgetUsd":8}']]);
  });

  test("saves nothing for a stage limit that went back to the default", () => {
    const repository = createSqliteFactorySettingsRepository(db, {
      clock: systemClock,
    });
    repository.update({ designBudgetUsd: 8 }, "api");

    repository.update({ designBudgetUsd: 5 }, "api");

    expect(
      db.values(sql`SELECT limit_overrides FROM factory_settings`),
    ).toEqual([[null]]);
  });

  test("keeps a stage limit when another setting changes", () => {
    const repository = createSqliteFactorySettingsRepository(db, {
      clock: systemClock,
    });
    repository.update({ designBudgetUsd: 8 }, "api");

    repository.update({ budgetUsd: 20 }, "api");

    expect(repository.get().designBudgetUsd).toBe(8);
  });

  test("keeps a change of a count limit, and its way back to the default, in the history", () => {
    const repository = createSqliteFactorySettingsRepository(db, {
      clock: systemClock,
    });

    repository.update({ mcpOpenItemLimit: 40 }, "api");
    const changed = repository.get().mcpOpenItemLimit;
    repository.update({ mcpOpenItemLimit: 20 }, "api");

    expect([changed, repository.get().mcpOpenItemLimit]).toEqual([40, 20]);
    expect(history()).toMatchObject([
      { key: "mcpOpenItemLimit", before: 40, after: 20 },
      { key: "mcpOpenItemLimit", before: 20, after: 40 },
    ]);
  });

  test("keeps a change of a stage limit in the history", () => {
    const repository = createSqliteFactorySettingsRepository(db, {
      clock: systemClock,
    });

    repository.update({ designBudgetUsd: 8 }, "api");

    expect(history()).toMatchObject([
      { key: "designBudgetUsd", before: 5, after: 8 },
    ]);
  });

  test.each([
    ["no value", null],
    ["a broken text", "{"],
    ["a value that is not a pair", "3"],
    [
      "values that no limit can hold",
      '{"designBudgetUsd":0,"mockupBudgetUsd":"2","old":1}',
    ],
  ])(
    "reads the default stage limits and the other settings from a row with %s",
    (_name, overrides) => {
      db.run(
        sql`INSERT INTO factory_settings (id, auto_run, time_limit_minutes, budget_usd, usage_threshold_percent, review_backlog_limit, limit_overrides) VALUES (1, 1, 45, 10, 80, 3, ${overrides})`,
      );
      const repository = createSqliteFactorySettingsRepository(db, {
        clock: systemClock,
      });

      expect(repository.get()).toEqual({
        ...DEFAULT_FACTORY_SETTINGS,
        autoRun: true,
        timeLimitMinutes: 45,
        commitSignature: UNRECORDED_COMMIT_TRAILER,
      });
    },
  );

  test("returns the settings after the update", () => {
    const repository = createSqliteFactorySettingsRepository(db, {
      clock: systemClock,
    });

    expect(repository.update({ budgetUsd: 2.5 }, "api")).toEqual({
      ...DEFAULT_FACTORY_SETTINGS,
      budgetUsd: 2.5,
    });
  });

  test("keeps the fields that an update leaves out", () => {
    const repository = createSqliteFactorySettingsRepository(db, {
      clock: systemClock,
    });
    repository.update({ budgetUsd: 2.5 }, "api");

    repository.update({ usageThresholdPercent: 50 }, "api");

    expect(repository.get().budgetUsd).toBe(2.5);
  });

  test("returns the defaults for an update with no changes", () => {
    const repository = createSqliteFactorySettingsRepository(db, {
      clock: systemClock,
    });

    expect(repository.update({}, "api")).toEqual(DEFAULT_FACTORY_SETTINGS);
  });

  test("adds no row for an update with no changes", () => {
    const repository = createSqliteFactorySettingsRepository(db, {
      clock: systemClock,
    });

    repository.update({}, "api");

    expect(db.values(sql`SELECT id FROM factory_settings`)).toEqual([]);
  });

  test("keeps a single row", () => {
    const repository = createSqliteFactorySettingsRepository(db, {
      clock: systemClock,
    });
    repository.update({ autoRun: true }, "api");
    repository.update({ autoRun: false }, "api");

    expect(db.values(sql`SELECT id FROM factory_settings`)).toEqual([[1]]);
  });

  test("reads keep awake as on for a row saved without it", () => {
    db.run(
      sql`INSERT INTO factory_settings (id, auto_run, time_limit_minutes, budget_usd, usage_threshold_percent, review_backlog_limit) VALUES (1, 1, 60, 10, 80, 3)`,
    );
    const repository = createSqliteFactorySettingsRepository(db, {
      clock: systemClock,
    });

    expect(repository.get().keepAwake).toBe(true);
  });

  test("reads the merged audit as off for a row saved without it", () => {
    db.run(
      sql`INSERT INTO factory_settings (id, auto_run, time_limit_minutes, budget_usd, usage_threshold_percent, review_backlog_limit) VALUES (1, 1, 60, 10, 80, 3)`,
    );
    const repository = createSqliteFactorySettingsRepository(db, {
      clock: systemClock,
    });

    expect(repository.get().mergedAudit).toBe(false);
  });

  test("reads the auto update as off for a row saved without it", () => {
    db.run(
      sql`INSERT INTO factory_settings (id, auto_run, time_limit_minutes, budget_usd, usage_threshold_percent, review_backlog_limit) VALUES (1, 1, 60, 10, 80, 3)`,
    );
    const repository = createSqliteFactorySettingsRepository(db, {
      clock: systemClock,
    });

    expect(repository.get().autoUpdate).toBe(false);
  });

  test("reads the MCP document approval as on for a row saved without it", () => {
    db.run(
      sql`INSERT INTO factory_settings (id, auto_run, time_limit_minutes, budget_usd, usage_threshold_percent, review_backlog_limit) VALUES (1, 1, 60, 10, 80, 3)`,
    );
    const repository = createSqliteFactorySettingsRepository(db, {
      clock: systemClock,
    });

    expect(repository.get().mcpDocumentApproval).toBe(true);
  });

  test("reads the weekly threshold as 90 for a row saved without it", () => {
    db.run(
      sql`INSERT INTO factory_settings (id, auto_run, time_limit_minutes, budget_usd, usage_threshold_percent, review_backlog_limit) VALUES (1, 1, 60, 10, 80, 3)`,
    );
    const repository = createSqliteFactorySettingsRepository(db, {
      clock: systemClock,
    });

    expect(repository.get().weeklyUsageThresholdPercent).toBe(90);
  });

  test("reads the parallel runs as 1 for a row saved without it", () => {
    db.run(
      sql`INSERT INTO factory_settings (id, auto_run, time_limit_minutes, budget_usd, usage_threshold_percent, review_backlog_limit) VALUES (1, 1, 60, 10, 80, 3)`,
    );
    const repository = createSqliteFactorySettingsRepository(db, {
      clock: systemClock,
    });

    expect(repository.get().parallelRuns).toBe(1);
  });

  test("throws for a row with parallel runs outside the list", () => {
    db.run(
      sql`INSERT INTO factory_settings (id, auto_run, time_limit_minutes, budget_usd, usage_threshold_percent, review_backlog_limit, parallel_runs) VALUES (1, 0, 60, 10, 80, 3, 4)`,
    );
    const repository = createSqliteFactorySettingsRepository(db, {
      clock: systemClock,
    });

    expect(() => repository.get()).toThrow(
      "Invalid factory settings row: parallelRuns invalid_value",
    );
  });

  test("reads the parallel writes as 1 for a row saved without it", () => {
    db.run(
      sql`INSERT INTO factory_settings (id, auto_run, time_limit_minutes, budget_usd, usage_threshold_percent, review_backlog_limit) VALUES (1, 1, 60, 10, 80, 3)`,
    );
    const repository = createSqliteFactorySettingsRepository(db, {
      clock: systemClock,
    });

    expect(repository.get().parallelWrites).toBe(1);
  });

  test("throws for a row with parallel writes outside the list", () => {
    db.run(
      sql`INSERT INTO factory_settings (id, auto_run, time_limit_minutes, budget_usd, usage_threshold_percent, review_backlog_limit, parallel_writes) VALUES (1, 0, 60, 10, 80, 3, 3)`,
    );
    const repository = createSqliteFactorySettingsRepository(db, {
      clock: systemClock,
    });

    expect(() => repository.get()).toThrow(
      "Invalid factory settings row: parallelWrites invalid_value",
    );
  });

  test("reads the parallel Docker runs as 1 for a row saved without it", () => {
    db.run(
      sql`INSERT INTO factory_settings (id, auto_run, time_limit_minutes, budget_usd, usage_threshold_percent, review_backlog_limit) VALUES (1, 1, 60, 10, 80, 3)`,
    );
    const repository = createSqliteFactorySettingsRepository(db, {
      clock: systemClock,
    });

    expect(repository.get().parallelDockerRuns).toBe(1);
  });

  test("reads the update interval as 3 for a row saved without it, and leaves the other values", () => {
    db.run(
      sql`INSERT INTO factory_settings (id, auto_run, time_limit_minutes, budget_usd, usage_threshold_percent, review_backlog_limit, auto_update) VALUES (1, 1, 45, 7, 70, 4, 1)`,
    );
    const repository = createSqliteFactorySettingsRepository(db, {
      clock: systemClock,
    });

    expect(repository.get()).toEqual({
      ...DEFAULT_FACTORY_SETTINGS,
      autoRun: true,
      timeLimitMinutes: 45,
      budgetUsd: 7,
      usageThresholdPercent: 70,
      reviewBacklogLimit: 4,
      autoUpdate: true,
      autoUpdateIntervalHours: 3,
      commitSignature: UNRECORDED_COMMIT_TRAILER,
    });
  });

  test("throws for a row with an update interval outside the list", () => {
    db.run(
      sql`INSERT INTO factory_settings (id, auto_run, time_limit_minutes, budget_usd, usage_threshold_percent, review_backlog_limit, auto_update_interval_hours) VALUES (1, 0, 60, 10, 80, 3, 2)`,
    );
    const repository = createSqliteFactorySettingsRepository(db, {
      clock: systemClock,
    });

    expect(() => repository.get()).toThrow(
      "Invalid factory settings row: autoUpdateIntervalHours invalid_value",
    );
  });

  test("keeps the update interval before and after a change in the history", () => {
    const repository = createSqliteFactorySettingsRepository(db, {
      clock: systemClock,
    });

    repository.update({ autoUpdateIntervalHours: 0 }, "api");

    expect(history()).toMatchObject([
      { key: "autoUpdateIntervalHours", before: 3, after: 0 },
    ]);
  });

  test("reads the issue label prefix as afk for a row saved without it", () => {
    db.run(
      sql`INSERT INTO factory_settings (id, auto_run, time_limit_minutes, budget_usd, usage_threshold_percent, review_backlog_limit) VALUES (1, 1, 60, 10, 80, 3)`,
    );
    const repository = createSqliteFactorySettingsRepository(db, {
      clock: systemClock,
    });

    expect(repository.get().issueLabelPrefix).toBe("afk");
  });

  test("throws for a row with an invalid issue label prefix", () => {
    db.run(
      sql`INSERT INTO factory_settings (id, auto_run, time_limit_minutes, budget_usd, usage_threshold_percent, review_backlog_limit, issue_label_prefix) VALUES (1, 0, 60, 10, 80, 3, 'Afk')`,
    );
    const repository = createSqliteFactorySettingsRepository(db, {
      clock: systemClock,
    });

    expect(() => repository.get()).toThrow(
      "Invalid factory settings row: issueLabelPrefix invalid_value",
    );
  });

  test("reads the commit signature as the former default for a row saved without it", () => {
    db.run(
      sql`INSERT INTO factory_settings (id, auto_run, time_limit_minutes, budget_usd, usage_threshold_percent, review_backlog_limit) VALUES (1, 1, 60, 10, 80, 3)`,
    );
    const repository = createSqliteFactorySettingsRepository(db, {
      clock: systemClock,
    });

    expect(repository.get().commitSignature).toBe(UNRECORDED_COMMIT_TRAILER);
  });

  // この決まりは、後から足した。読むときに断ると、前に保存した環境で、設定を読む操作がすべて止まる。
  test("reads a signature whose co-author line cannot be saved any more", () => {
    db.run(
      sql`INSERT INTO factory_settings (id, auto_run, time_limit_minutes, budget_usd, usage_threshold_percent, review_backlog_limit, commit_signature) VALUES (1, 0, 60, 10, 80, 3, 'Co-Authored-By: A a@b.example')`,
    );
    const repository = createSqliteFactorySettingsRepository(db, {
      clock: systemClock,
    });

    expect(repository.get().commitSignature).toBe(
      "Co-Authored-By: A a@b.example",
    );
  });

  test("throws for a row with a commit signature that breaks the rules", () => {
    db.run(
      sql`INSERT INTO factory_settings (id, auto_run, time_limit_minutes, budget_usd, usage_threshold_percent, review_backlog_limit, commit_signature) VALUES (1, 0, 60, 10, 80, 3, 'Fixes #12')`,
    );
    const repository = createSqliteFactorySettingsRepository(db, {
      clock: systemClock,
    });

    expect(() => repository.get()).toThrow(
      "Invalid factory settings row: commitSignature closing_reference",
    );
  });

  test("reads the destination of the audit items as not set for a row saved without it", () => {
    db.run(
      sql`INSERT INTO factory_settings (id, auto_run, time_limit_minutes, budget_usd, usage_threshold_percent, review_backlog_limit) VALUES (1, 1, 60, 10, 80, 3)`,
    );
    const repository = createSqliteFactorySettingsRepository(db, {
      clock: systemClock,
    });

    expect(repository.get().auditItemDestination).toBeNull();
  });

  test("writes the destination of the audit items into two columns", () => {
    const repository = createSqliteFactorySettingsRepository(db, {
      clock: systemClock,
    });

    repository.update(
      {
        auditItemDestination: {
          productId: "product-a",
          repository: "acme/api",
        },
      },
      "api",
    );

    expect(
      db.values(
        sql`SELECT audit_item_product_id, audit_item_repository FROM factory_settings`,
      ),
    ).toEqual([["product-a", "acme/api"]]);
  });

  test("clears both columns when the destination is set to null", () => {
    const repository = createSqliteFactorySettingsRepository(db, {
      clock: systemClock,
    });
    repository.update(
      {
        auditItemDestination: {
          productId: "product-a",
          repository: "acme/api",
        },
      },
      "api",
    );

    repository.update({ auditItemDestination: null }, "api");

    expect(
      db.values(
        sql`SELECT audit_item_product_id, audit_item_repository FROM factory_settings`,
      ),
    ).toEqual([[null, null]]);
  });

  test("reads a row that has only the product column as no destination", () => {
    db.run(
      sql`INSERT INTO factory_settings (id, auto_run, time_limit_minutes, budget_usd, usage_threshold_percent, review_backlog_limit, audit_item_product_id) VALUES (1, 0, 60, 10, 80, 3, 'product-a')`,
    );
    const repository = createSqliteFactorySettingsRepository(db, {
      clock: systemClock,
    });

    expect(repository.get().auditItemDestination).toBeNull();
  });

  test("reads a row that has only the repository column as no destination", () => {
    db.run(
      sql`INSERT INTO factory_settings (id, auto_run, time_limit_minutes, budget_usd, usage_threshold_percent, review_backlog_limit, audit_item_repository) VALUES (1, 0, 60, 10, 80, 3, 'acme/api')`,
    );
    const repository = createSqliteFactorySettingsRepository(db, {
      clock: systemClock,
    });

    expect(repository.get().auditItemDestination).toBeNull();
  });

  test("reads the model and the effort as not set for a row saved without them", () => {
    db.run(
      sql`INSERT INTO factory_settings (id, auto_run, time_limit_minutes, budget_usd, usage_threshold_percent, review_backlog_limit) VALUES (1, 0, 60, 10, 80, 3)`,
    );
    const repository = createSqliteFactorySettingsRepository(db, {
      clock: systemClock,
    });

    const { agentModel, agentEffort, reviewEffort, planModel, readinessModel } =
      repository.get();

    expect([
      agentModel,
      agentEffort,
      reviewEffort,
      planModel,
      readinessModel,
    ]).toEqual([null, null, null, null, null]);
  });

  test("throws for a row with a model outside the list", () => {
    db.run(
      sql`INSERT INTO factory_settings (id, auto_run, time_limit_minutes, budget_usd, usage_threshold_percent, review_backlog_limit, agent_model) VALUES (1, 0, 60, 10, 80, 3, 'gpt')`,
    );
    const repository = createSqliteFactorySettingsRepository(db, {
      clock: systemClock,
    });

    expect(() => repository.get()).toThrow(
      "Invalid factory settings row: agentModel invalid_value",
    );
  });

  test("throws for a row with an override and no base", () => {
    db.run(
      sql`INSERT INTO factory_settings (id, auto_run, time_limit_minutes, budget_usd, usage_threshold_percent, review_backlog_limit, plan_model) VALUES (1, 0, 60, 10, 80, 3, 'haiku')`,
    );
    const repository = createSqliteFactorySettingsRepository(db, {
      clock: systemClock,
    });

    expect(() => repository.get()).toThrow(
      "Invalid factory settings row: planModel invalid_value",
    );
  });

  test("throws for a row with a value out of range", () => {
    db.run(
      sql`INSERT INTO factory_settings (id, auto_run, time_limit_minutes, budget_usd, usage_threshold_percent, review_backlog_limit) VALUES (1, 0, 1, 10, 80, 3)`,
    );
    const repository = createSqliteFactorySettingsRepository(db, {
      clock: systemClock,
    });

    expect(() => repository.get()).toThrow(
      "Invalid factory settings row: timeLimitMinutes out_of_range",
    );
  });

  test("throws when an update reads a row with a value out of range", () => {
    db.run(
      sql`INSERT INTO factory_settings (id, auto_run, time_limit_minutes, budget_usd, usage_threshold_percent, review_backlog_limit) VALUES (1, 0, 1, 10, 80, 3)`,
    );
    const repository = createSqliteFactorySettingsRepository(db, {
      clock: systemClock,
    });

    expect(() => repository.update({ autoRun: true }, "api")).toThrow(
      "Invalid factory settings row: timeLimitMinutes out_of_range",
    );
  });
});

describe("the history of the settings", () => {
  test("records the destination of the audit items as a pair of the product and the repository", () => {
    const repository = createSqliteFactorySettingsRepository(db, {
      clock: CLOCK,
    });

    repository.update(
      {
        auditItemDestination: {
          productId: "product-a",
          repository: "acme/api",
        },
      },
      "api",
    );

    expect(history()).toMatchObject([
      {
        key: "auditItemDestination",
        before: null,
        after: { productId: "product-a", repository: "acme/api" },
      },
    ]);
  });

  test("adds the name of the product to the history of the destination", () => {
    db.run(
      sql`INSERT INTO products (id, name, created_at, updated_at) VALUES ('product-a', 'ブログ', 0, 0)`,
    );
    const repository = createSqliteFactorySettingsRepository(db, {
      clock: CLOCK,
    });

    repository.update(
      {
        auditItemDestination: {
          productId: "product-a",
          repository: "acme/api",
        },
      },
      "api",
    );

    expect(history()[0]).toMatchObject({
      after: {
        productId: "product-a",
        productName: "ブログ",
        repository: "acme/api",
      },
    });
  });

  test("keeps the setting itself without the name of the product", () => {
    db.run(
      sql`INSERT INTO products (id, name, created_at, updated_at) VALUES ('product-a', 'ブログ', 0, 0)`,
    );
    const repository = createSqliteFactorySettingsRepository(db, {
      clock: CLOCK,
    });
    repository.update(
      {
        auditItemDestination: {
          productId: "product-a",
          repository: "acme/api",
        },
      },
      "api",
    );

    expect(repository.get().auditItemDestination).toEqual({
      productId: "product-a",
      repository: "acme/api",
    });
  });

  test("records nothing when the destination is sent again with the same value", () => {
    const repository = createSqliteFactorySettingsRepository(db, {
      clock: CLOCK,
    });
    const destination = { productId: "product-a", repository: "acme/api" };
    repository.update({ auditItemDestination: destination }, "api");

    repository.update({ auditItemDestination: { ...destination } }, "api");

    expect(history()).toHaveLength(1);
  });

  test("records the value before and after for a changed setting", () => {
    const repository = createSqliteFactorySettingsRepository(db, {
      clock: CLOCK,
    });

    repository.update({ timeLimitMinutes: 30 }, "api");

    expect(history()).toEqual([
      {
        id: 1,
        scope: "factory",
        targetId: null,
        targetLabel: null,
        key: "timeLimitMinutes",
        before: 60,
        after: 30,
        changedAt: NOW,
        actor: "human",
        entry: "api",
      },
    ]);
  });

  test("records the model that is chosen, with no value before", () => {
    const repository = createSqliteFactorySettingsRepository(db, {
      clock: CLOCK,
    });

    repository.update({ agentModel: "opus" }, "api");

    expect(history()).toEqual([
      {
        id: 1,
        scope: "factory",
        targetId: null,
        targetLabel: null,
        key: "agentModel",
        before: null,
        after: "opus",
        changedAt: NOW,
        actor: "human",
        entry: "api",
      },
    ]);
  });

  test("records the switch of the merged audit with the entry that made it", () => {
    const repository = createSqliteFactorySettingsRepository(db, {
      clock: CLOCK,
    });

    repository.update({ mergedAudit: true }, "api");

    expect(history()).toEqual([
      {
        id: 1,
        scope: "factory",
        targetId: null,
        targetLabel: null,
        key: "mergedAudit",
        before: false,
        after: true,
        changedAt: NOW,
        actor: "human",
        entry: "api",
      },
    ]);
  });

  test("records every setting that changes, once each", () => {
    const repository = createSqliteFactorySettingsRepository(db, {
      clock: systemClock,
    });

    repository.update(ALL_CHANGED, "api");

    expect(
      history()
        .map((row) => row.key)
        .toSorted(),
    ).toEqual(Object.keys(DEFAULT_FACTORY_SETTINGS).toSorted());
  });

  test("records the setting that a second update changes against the first", () => {
    const repository = createSqliteFactorySettingsRepository(db, {
      clock: systemClock,
    });
    repository.update({ autoRun: true }, "api");

    repository.update({ autoRun: false }, "api");

    expect(history()[0]).toMatchObject({ before: true, after: false });
  });

  test("leaves out a setting that was sent with the value it already has", () => {
    const repository = createSqliteFactorySettingsRepository(db, {
      clock: systemClock,
    });

    repository.update({ autoRun: false, budgetUsd: 2.5 }, "api");

    expect(history().map((row) => row.key)).toEqual(["budgetUsd"]);
  });

  test("records nothing for an update with no changes", () => {
    const repository = createSqliteFactorySettingsRepository(db, {
      clock: systemClock,
    });

    repository.update({}, "api");

    expect(history()).toEqual([]);
  });

  test("records the entry, and a human behind the MCP entry", () => {
    const repository = createSqliteFactorySettingsRepository(db, {
      clock: systemClock,
    });

    repository.update({ autoRun: true }, "mcp");

    expect(history()[0]).toMatchObject({ entry: "mcp", actor: "human" });
  });

  test("records the factory as the actor for an entry of the factory", () => {
    const repository = createSqliteFactorySettingsRepository(db, {
      clock: systemClock,
    });

    repository.update({ autoRun: true }, "factory");

    expect(history()[0]).toMatchObject({ entry: "factory", actor: "factory" });
  });

  test("writes no setting when the history cannot be written", () => {
    const repository = createSqliteFactorySettingsRepository(db, {
      clock: systemClock,
    });
    db.run(sql`DROP TABLE setting_changes`);

    try {
      repository.update({ autoRun: true }, "api");
    } catch {
      // 履歴の表がないので、更新は失敗する。確かめるのは、その後の設定である。
    }

    expect(repository.get().autoRun).toBe(false);
  });
});

describe("updateFactorySettingsIn", () => {
  test("returns the ids of the history rows of the settings that changed", () => {
    const result = db.transaction((tx) =>
      updateFactorySettingsIn(
        tx,
        { autoRun: true, keepAwake: false },
        "api",
        NOW,
      ),
    );

    expect([...result.changeIds.entries()]).toEqual([
      ["autoRun", 1],
      ["keepAwake", 2],
    ]);
  });

  test("returns no id for a setting that kept its value", () => {
    const result = db.transaction((tx) =>
      updateFactorySettingsIn(tx, { autoRun: false }, "api", NOW),
    );

    expect(result.changeIds.size).toBe(0);
  });

  test("returns the settings after the change", () => {
    const result = db.transaction((tx) =>
      updateFactorySettingsIn(tx, { autoRun: true }, "api", NOW),
    );

    expect(result.settings).toEqual({
      ...DEFAULT_FACTORY_SETTINGS,
      autoRun: true,
    });
  });

  test("writes the setting in the transaction of the caller", () => {
    expect(() =>
      db.transaction((tx) => {
        updateFactorySettingsIn(tx, { autoRun: true }, "api", NOW);
        throw new Error("roll back");
      }),
    ).toThrow("roll back");

    expect(
      createSqliteFactorySettingsRepository(db, { clock: CLOCK }).get().autoRun,
    ).toBe(false);
  });
});
