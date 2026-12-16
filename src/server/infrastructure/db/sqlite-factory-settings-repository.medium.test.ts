import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { sql } from "drizzle-orm";

import {
  DEFAULT_FACTORY_SETTINGS,
  type FactorySettings,
} from "@/server/domain/factory-settings";
import { isReadableSettingChange } from "@/server/domain/setting-change";
import {
  type AppDatabase,
  openDatabase,
} from "@/server/infrastructure/db/open-database";
import { createSqliteFactorySettingsRepository } from "@/server/infrastructure/db/sqlite-factory-settings-repository";
import { createSqliteSettingChangeRepository } from "@/server/infrastructure/db/sqlite-setting-change-repository";
import { systemClock } from "@/server/infrastructure/system-clock";

let db: AppDatabase;

beforeEach(() => {
  db = openDatabase(":memory:");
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
  timeLimitMinutes: 30,
  budgetUsd: 2.5,
  usageThresholdPercent: 50,
  weeklyUsageThresholdPercent: 70,
  reviewBacklogLimit: 5,
  issueLabelPrefix: "blog",
  agentModel: "opus",
  agentEffort: "high",
  readModel: "sonnet",
  readEffort: "low",
  answerModel: "haiku",
  answerEffort: "medium",
  readinessModel: "fable",
  readinessEffort: "max",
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

  test("reads the weekly threshold as 90 for a row saved without it", () => {
    db.run(
      sql`INSERT INTO factory_settings (id, auto_run, time_limit_minutes, budget_usd, usage_threshold_percent, review_backlog_limit) VALUES (1, 1, 60, 10, 80, 3)`,
    );
    const repository = createSqliteFactorySettingsRepository(db, {
      clock: systemClock,
    });

    expect(repository.get().weeklyUsageThresholdPercent).toBe(90);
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

  test("reads the model and the effort as not set for a row saved without them", () => {
    db.run(
      sql`INSERT INTO factory_settings (id, auto_run, time_limit_minutes, budget_usd, usage_threshold_percent, review_backlog_limit) VALUES (1, 0, 60, 10, 80, 3)`,
    );
    const repository = createSqliteFactorySettingsRepository(db, {
      clock: systemClock,
    });

    const { agentModel, agentEffort, readModel, readinessEffort } =
      repository.get();

    expect([agentModel, agentEffort, readModel, readinessEffort]).toEqual([
      null,
      null,
      null,
      null,
    ]);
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
      sql`INSERT INTO factory_settings (id, auto_run, time_limit_minutes, budget_usd, usage_threshold_percent, review_backlog_limit, read_effort) VALUES (1, 0, 60, 10, 80, 3, 'low')`,
    );
    const repository = createSqliteFactorySettingsRepository(db, {
      clock: systemClock,
    });

    expect(() => repository.get()).toThrow(
      "Invalid factory settings row: readEffort invalid_value",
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
