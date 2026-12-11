import { eq } from "drizzle-orm";

import type { FactorySettingsRepository } from "@/server/application/ports/factory-settings-repository";
import {
  DEFAULT_FACTORY_SETTINGS,
  type FactorySettings,
  validateFactorySettingsChanges,
} from "@/server/domain/factory-settings";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import { factorySettings } from "@/server/infrastructure/db/schema";

// 設定の行の `id`。1 行だけを持つので、常にこの値にする。
const SETTINGS_ID = 1;

const COLUMNS = {
  autoRun: factorySettings.autoRun,
  keepAwake: factorySettings.keepAwake,
  issueIntake: factorySettings.issueIntake,
  pullRequestReview: factorySettings.pullRequestReview,
  pullRequestReviewPosting: factorySettings.pullRequestReviewPosting,
  reviewMention: factorySettings.reviewMention,
  reviewDraft: factorySettings.reviewDraft,
  timeLimitMinutes: factorySettings.timeLimitMinutes,
  budgetUsd: factorySettings.budgetUsd,
  usageThresholdPercent: factorySettings.usageThresholdPercent,
  weeklyUsageThresholdPercent: factorySettings.weeklyUsageThresholdPercent,
  reviewBacklogLimit: factorySettings.reviewBacklogLimit,
  issueLabelPrefix: factorySettings.issueLabelPrefix,
};

// 範囲を外れた値の行を黙って通さず止める。保存の前に domain で確かめるので、通常は起きない。
// 選択肢の列は、DB では文字列である。確かめた値で、設定の型にする。
function restore(
  row: Omit<FactorySettings, "reviewMention" | "reviewDraft"> & {
    readonly reviewMention: string;
    readonly reviewDraft: string;
  },
): FactorySettings {
  const checked = validateFactorySettingsChanges(row);
  if (checked.ok) return { ...DEFAULT_FACTORY_SETTINGS, ...checked.value };
  const reasons = checked.errors
    .map((error) => `${error.field} ${error.code}`)
    .join(", ");
  throw new Error(`Invalid factory settings row: ${reasons}`);
}

/**
 * SQLite に保存する `FactorySettingsRepository` を作る。
 *
 * @param db `openDatabase` で開いた接続。
 * @returns ファクトリー全体の設定の保存先。
 */
export function createSqliteFactorySettingsRepository(
  db: AppDatabase,
): FactorySettingsRepository {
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

    update(changes) {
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
          return next;
        },
        { behavior: "immediate" },
      );
    },
  };
}
