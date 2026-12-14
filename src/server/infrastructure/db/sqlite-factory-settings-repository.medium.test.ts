import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { sql } from "drizzle-orm";

import { DEFAULT_FACTORY_SETTINGS } from "@/server/domain/factory-settings";
import {
  type AppDatabase,
  openDatabase,
} from "@/server/infrastructure/db/open-database";
import { createSqliteFactorySettingsRepository } from "@/server/infrastructure/db/sqlite-factory-settings-repository";

let db: AppDatabase;

beforeEach(() => {
  db = openDatabase(":memory:");
});

afterEach(() => {
  db.$client.close();
});

describe("createSqliteFactorySettingsRepository", () => {
  test("returns the defaults when nothing is saved", () => {
    const repository = createSqliteFactorySettingsRepository(db);

    expect(repository.get()).toEqual(DEFAULT_FACTORY_SETTINGS);
  });

  test("reads back the updated values", () => {
    const repository = createSqliteFactorySettingsRepository(db);

    repository.update({
      autoRun: true,
      keepAwake: false,
      issueIntake: true,
      pullRequestReview: true,
      pullRequestReviewPosting: true,
      reviewDraft: "none",
      reviewFindingFix: false,
      prePrReview: true,
      timeLimitMinutes: 30,
      weeklyUsageThresholdPercent: 70,
      reviewBacklogLimit: 5,
      issueLabelPrefix: "blog",
    });

    expect(repository.get()).toEqual({
      autoRun: true,
      keepAwake: false,
      issueIntake: true,
      pullRequestReview: true,
      pullRequestReviewPosting: true,
      reviewDraft: "none",
      reviewFindingFix: false,
      prePrReview: true,
      timeLimitMinutes: 30,
      budgetUsd: 10,
      usageThresholdPercent: 80,
      weeklyUsageThresholdPercent: 70,
      reviewBacklogLimit: 5,
      issueLabelPrefix: "blog",
    });
  });

  test("returns the settings after the update", () => {
    const repository = createSqliteFactorySettingsRepository(db);

    expect(repository.update({ budgetUsd: 2.5 })).toEqual({
      ...DEFAULT_FACTORY_SETTINGS,
      budgetUsd: 2.5,
    });
  });

  test("keeps the fields that an update leaves out", () => {
    const repository = createSqliteFactorySettingsRepository(db);
    repository.update({ budgetUsd: 2.5 });

    repository.update({ usageThresholdPercent: 50 });

    expect(repository.get().budgetUsd).toBe(2.5);
  });

  test("returns the defaults for an update with no changes", () => {
    const repository = createSqliteFactorySettingsRepository(db);

    expect(repository.update({})).toEqual(DEFAULT_FACTORY_SETTINGS);
  });

  test("adds no row for an update with no changes", () => {
    const repository = createSqliteFactorySettingsRepository(db);

    repository.update({});

    expect(db.values(sql`SELECT id FROM factory_settings`)).toEqual([]);
  });

  test("keeps a single row", () => {
    const repository = createSqliteFactorySettingsRepository(db);
    repository.update({ autoRun: true });
    repository.update({ autoRun: false });

    expect(db.values(sql`SELECT id FROM factory_settings`)).toEqual([[1]]);
  });

  test("reads keep awake as on for a row saved without it", () => {
    db.run(
      sql`INSERT INTO factory_settings (id, auto_run, time_limit_minutes, budget_usd, usage_threshold_percent, review_backlog_limit) VALUES (1, 1, 60, 10, 80, 3)`,
    );
    const repository = createSqliteFactorySettingsRepository(db);

    expect(repository.get().keepAwake).toBe(true);
  });

  test("reads the weekly threshold as 90 for a row saved without it", () => {
    db.run(
      sql`INSERT INTO factory_settings (id, auto_run, time_limit_minutes, budget_usd, usage_threshold_percent, review_backlog_limit) VALUES (1, 1, 60, 10, 80, 3)`,
    );
    const repository = createSqliteFactorySettingsRepository(db);

    expect(repository.get().weeklyUsageThresholdPercent).toBe(90);
  });

  test("reads the issue label prefix as afk for a row saved without it", () => {
    db.run(
      sql`INSERT INTO factory_settings (id, auto_run, time_limit_minutes, budget_usd, usage_threshold_percent, review_backlog_limit) VALUES (1, 1, 60, 10, 80, 3)`,
    );
    const repository = createSqliteFactorySettingsRepository(db);

    expect(repository.get().issueLabelPrefix).toBe("afk");
  });

  test("throws for a row with an invalid issue label prefix", () => {
    db.run(
      sql`INSERT INTO factory_settings (id, auto_run, time_limit_minutes, budget_usd, usage_threshold_percent, review_backlog_limit, issue_label_prefix) VALUES (1, 0, 60, 10, 80, 3, 'Afk')`,
    );
    const repository = createSqliteFactorySettingsRepository(db);

    expect(() => repository.get()).toThrow(
      "Invalid factory settings row: issueLabelPrefix invalid_value",
    );
  });

  test("throws for a row with a value out of range", () => {
    db.run(
      sql`INSERT INTO factory_settings (id, auto_run, time_limit_minutes, budget_usd, usage_threshold_percent, review_backlog_limit) VALUES (1, 0, 1, 10, 80, 3)`,
    );
    const repository = createSqliteFactorySettingsRepository(db);

    expect(() => repository.get()).toThrow(
      "Invalid factory settings row: timeLimitMinutes out_of_range",
    );
  });

  test("throws when an update reads a row with a value out of range", () => {
    db.run(
      sql`INSERT INTO factory_settings (id, auto_run, time_limit_minutes, budget_usd, usage_threshold_percent, review_backlog_limit) VALUES (1, 0, 1, 10, 80, 3)`,
    );
    const repository = createSqliteFactorySettingsRepository(db);

    expect(() => repository.update({ autoRun: true })).toThrow(
      "Invalid factory settings row: timeLimitMinutes out_of_range",
    );
  });
});
