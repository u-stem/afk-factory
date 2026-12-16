import { eq } from "drizzle-orm";

import type { Clock } from "@/server/application/ports/clock";
import type { FactorySettingsRepository } from "@/server/application/ports/factory-settings-repository";
import {
  DEFAULT_FACTORY_SETTINGS,
  type FactorySettings,
  validateFactorySettingsChanges,
} from "@/server/domain/factory-settings";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import { factorySettings } from "@/server/infrastructure/db/schema";
import { recordSettingChange } from "@/server/infrastructure/db/sqlite-setting-change-repository";

// 設定の行の `id`。1 行だけを持つので、常にこの値にする。
const SETTINGS_ID = 1;

type ModelColumn =
  "agentModel" | "readModel" | "answerModel" | "readinessModel";
type EffortColumn =
  "agentEffort" | "readEffort" | "answerEffort" | "readinessEffort";

const COLUMNS = {
  autoRun: factorySettings.autoRun,
  keepAwake: factorySettings.keepAwake,
  issueIntake: factorySettings.issueIntake,
  pullRequestReview: factorySettings.pullRequestReview,
  pullRequestReviewPosting: factorySettings.pullRequestReviewPosting,
  reviewDraft: factorySettings.reviewDraft,
  reviewFindingFix: factorySettings.reviewFindingFix,
  prePrReview: factorySettings.prePrReview,
  mergedAudit: factorySettings.mergedAudit,
  timeLimitMinutes: factorySettings.timeLimitMinutes,
  budgetUsd: factorySettings.budgetUsd,
  usageThresholdPercent: factorySettings.usageThresholdPercent,
  weeklyUsageThresholdPercent: factorySettings.weeklyUsageThresholdPercent,
  reviewBacklogLimit: factorySettings.reviewBacklogLimit,
  issueLabelPrefix: factorySettings.issueLabelPrefix,
  agentModel: factorySettings.agentModel,
  agentEffort: factorySettings.agentEffort,
  readModel: factorySettings.readModel,
  readEffort: factorySettings.readEffort,
  answerModel: factorySettings.answerModel,
  answerEffort: factorySettings.answerEffort,
  readinessModel: factorySettings.readinessModel,
  readinessEffort: factorySettings.readinessEffort,
};

// 範囲を外れた値の行を黙って通さず止める。保存の前に domain で確かめるので、通常は起きない。
// 選択肢の列は、DB では文字列である。確かめた値で、設定の型にする。
// 項目をまたぐ決まり(上書きは、全体の選び方が決まっているときだけ)も、行ぜんたいで確かめる。
function restore(
  row: Omit<FactorySettings, "reviewDraft" | ModelColumn | EffortColumn> & {
    readonly reviewDraft: string;
  } & Record<ModelColumn | EffortColumn, string | null>,
): FactorySettings {
  const checked = validateFactorySettingsChanges(row, DEFAULT_FACTORY_SETTINGS);
  if (checked.ok) return { ...DEFAULT_FACTORY_SETTINGS, ...checked.value };
  const reasons = checked.errors
    .map((error) => `${error.field} ${error.code}`)
    .join(", ");
  throw new Error(`Invalid factory settings row: ${reasons}`);
}

// 設定の項目名。履歴に、変わった項目を、この並びで書く。
const SETTING_KEYS = Object.keys(COLUMNS).filter(
  (key): key is keyof typeof COLUMNS => key in COLUMNS,
);

/**
 * SQLite に保存する `FactorySettingsRepository` を作る。
 *
 * 値が変わった項目ごとに、設定の履歴に1行、設定と同じトランザクションで足す。
 *
 * @param db `openDatabase` で開いた接続。
 * @param options `clock` は、履歴に書く時刻を決める。
 * @returns ファクトリー全体の設定の保存先。
 */
export function createSqliteFactorySettingsRepository(
  db: AppDatabase,
  options: { readonly clock: Clock },
): FactorySettingsRepository {
  const { clock } = options;
  // 行がなければ既定値。`db` にも、トランザクションの `tx` にも使う。
  function read(source: Pick<AppDatabase, "select">): FactorySettings {
    const row = source
      .select(COLUMNS)
      .from(factorySettings)
      .where(eq(factorySettings.id, SETTINGS_ID))
      .get();
    return row === undefined ? DEFAULT_FACTORY_SETTINGS : restore(row);
  }

  return {
    get: () => read(db),

    update(changes, entry) {
      // 読んでから書くまでの間に、別の書き込みが入らないよう、1つのトランザクションにする。
      // IMMEDIATE で始める理由は、sqlite-work-item-repository.ts の `move` と同じ。
      return db.transaction(
        (tx) => {
          const current = read(tx);
          // 変える項目がなければ、行を足さない。行は、最初に設定を変えたときに足す。
          if (Object.keys(changes).length === 0) return current;
          const next: FactorySettings = { ...current, ...changes };
          tx.insert(factorySettings)
            .values({ id: SETTINGS_ID, ...next })
            .onConflictDoUpdate({ target: factorySettings.id, set: next })
            .run();
          // 値が変わらなかった項目は、送られていても、履歴に書かない。
          const changedAt = clock.now();
          for (const key of SETTING_KEYS) {
            if (current[key] === next[key]) continue;
            recordSettingChange(tx, {
              scope: "factory",
              targetId: null,
              targetLabel: null,
              key,
              before: current[key],
              after: next[key],
              changedAt,
              entry,
            });
          }
          return next;
        },
        { behavior: "immediate" },
      );
    },
  };
}
