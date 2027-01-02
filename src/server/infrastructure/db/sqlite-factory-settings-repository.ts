import { eq } from "drizzle-orm";

import type { Clock } from "@/server/application/ports/clock";
import type { FactorySettingsRepository } from "@/server/application/ports/factory-settings-repository";
import {
  DEFAULT_FACTORY_SETTINGS,
  type FactorySettings,
  sameAuditItemDestination,
  validateFactorySettingsChanges,
} from "@/server/domain/factory-settings";
import {
  type LimitKey,
  limitOverridesOf,
  restoreLimits,
} from "@/server/domain/limit-overrides";
import type { SettingChangeEntry } from "@/server/domain/setting-change";
import { parseJsonColumn } from "@/server/infrastructure/db/json-column";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import { factorySettings, products } from "@/server/infrastructure/db/schema";
import { recordSettingChange } from "@/server/infrastructure/db/sqlite-setting-change-repository";

// 設定の行の `id`。1行だけを持つので、常にこの値にする。
const SETTINGS_ID = 1;

type ModelColumn =
  "agentModel" | "planModel" | "reviewModel" | "textModel" | "readinessModel";
type EffortColumn = "agentEffort" | "reviewEffort";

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
  mcpDocumentApproval: factorySettings.mcpDocumentApproval,
  mcpResultAnswers: factorySettings.mcpResultAnswers,
  mcpWorkRequests: factorySettings.mcpWorkRequests,
  mcpGithubWrites: factorySettings.mcpGithubWrites,
  mcpWorkflowApproval: factorySettings.mcpWorkflowApproval,
  autoUpdate: factorySettings.autoUpdate,
  autoUpdateIntervalHours: factorySettings.autoUpdateIntervalHours,
  timeLimitMinutes: factorySettings.timeLimitMinutes,
  budgetUsd: factorySettings.budgetUsd,
  usageThresholdPercent: factorySettings.usageThresholdPercent,
  weeklyUsageThresholdPercent: factorySettings.weeklyUsageThresholdPercent,
  reviewBacklogLimit: factorySettings.reviewBacklogLimit,
  parallelRuns: factorySettings.parallelRuns,
  parallelWrites: factorySettings.parallelWrites,
  parallelDockerRuns: factorySettings.parallelDockerRuns,
  canceledWorkDays: factorySettings.canceledWorkDays,
  issueLabelPrefix: factorySettings.issueLabelPrefix,
  auditItemProductId: factorySettings.auditItemProductId,
  auditItemRepository: factorySettings.auditItemRepository,
  agentModel: factorySettings.agentModel,
  agentEffort: factorySettings.agentEffort,
  reviewEffort: factorySettings.reviewEffort,
  planModel: factorySettings.planModel,
  reviewModel: factorySettings.reviewModel,
  textModel: factorySettings.textModel,
  readinessModel: factorySettings.readinessModel,
  commitSignature: factorySettings.commitSignature,
  limitOverrides: factorySettings.limitOverrides,
};

// DB の1行。行き先は、2つの列に分けて持つ。
type SettingsRow = Omit<
  FactorySettings,
  | "reviewDraft"
  | "parallelRuns"
  | "parallelWrites"
  | "parallelDockerRuns"
  | "canceledWorkDays"
  | "autoUpdateIntervalHours"
  | ModelColumn
  | EffortColumn
  | "auditItemDestination"
  | LimitKey
> & {
  readonly limitOverrides: string | null;
  readonly reviewDraft: string;
  readonly parallelRuns: number;
  readonly parallelWrites: number;
  readonly parallelDockerRuns: number;
  readonly canceledWorkDays: number;
  readonly autoUpdateIntervalHours: number;
  readonly auditItemProductId: string | null;
  readonly auditItemRepository: string | null;
} & Record<ModelColumn | EffortColumn, string | null>;

// 範囲を外れた値の行を黙って通さず止める。保存の前に domain で確かめるので、通常は起きない。
// 選択肢の列(レビューの投稿方法、同時に進める実行の数、同じリポジトリで同時に書く実行の数、同時に VM を使う実行の数、中止した作業を残す日数、自動の更新の間隔)は、DB では文字列か整数である。確かめた値で、設定の型にする。
// 項目をまたぐ決まり(上書きは、基本の選び方が決まっているときだけ)も、行ぜんたいで確かめる。
// 行き先の2つの列は、2つともそろって値を持つときだけ、行き先として読む。
// 片方だけが NULL の行は、行き先がないものとして読み、投げない。
// 手で書き換えた1つの値のために、設定を読む操作のすべてを、止めないため。
// まとめて保存する上限(`LimitKey`)は、行の検査に入れない。壊れた値は、その項目だけを既定にする(`restoreLimits`)。
function restore(row: SettingsRow): FactorySettings {
  const { auditItemProductId, auditItemRepository, limitOverrides, ...others } =
    row;
  const checked = validateFactorySettingsChanges(
    {
      ...others,
      auditItemDestination:
        auditItemProductId === null || auditItemRepository === null
          ? null
          : { productId: auditItemProductId, repository: auditItemRepository },
    },
    DEFAULT_FACTORY_SETTINGS,
  );
  if (checked.ok) {
    return {
      ...DEFAULT_FACTORY_SETTINGS,
      ...checked.value,
      ...restoreLimits(parseJsonColumn(limitOverrides)),
    };
  }
  const reasons = checked.errors
    .map((error) => `${error.field} ${error.code}`)
    .join(", ");
  throw new Error(`Invalid factory settings row: ${reasons}`);
}

// 設定を、DB の1行にする。行き先は、2つの列に分け、工程ごとの上限と、回数と件数の上限は、既定と違うものだけを1つの列にまとめる。
function toRow(settings: FactorySettings) {
  const { auditItemDestination, ...others } = settings;
  const overrides = limitOverridesOf(settings);
  return {
    ...others,
    limitOverrides: overrides === null ? null : JSON.stringify(overrides),
    auditItemProductId: auditItemDestination?.productId ?? null,
    auditItemRepository: auditItemDestination?.repository ?? null,
  };
}

// 設定の項目名。履歴に、変わった項目を、この並びで書く。
const SETTING_KEYS = Object.keys(DEFAULT_FACTORY_SETTINGS).filter(
  (key): key is keyof FactorySettings => key in DEFAULT_FACTORY_SETTINGS,
);

// 履歴に書く値。行き先は、書く時点のプロダクトの名前を添える。
// 同じリポジトリを、複数のプロダクトが登録できるので、リポジトリの名前だけでは、どのプロダクトか読めないため。
// 設定の値には、名前を入れない。名前は、履歴の読み手のための写しである。
// プロダクトが見つからなければ、名前を添えない。
function historyValue(
  source: Pick<AppDatabase, "select">,
  settings: FactorySettings,
  key: keyof FactorySettings,
) {
  if (key !== "auditItemDestination") return settings[key];
  const destination = settings.auditItemDestination;
  if (destination === null) return null;
  const product = source
    .select({ name: products.name })
    .from(products)
    .where(eq(products.id, destination.productId))
    .get();
  return product === undefined
    ? destination
    : { ...destination, productName: product.name };
}

// 値が変わっていないかを答える。行き先は、中身で比べる。
function sameValue(
  current: FactorySettings,
  next: FactorySettings,
  key: keyof FactorySettings,
): boolean {
  return key === "auditItemDestination"
    ? sameAuditItemDestination(
        current.auditItemDestination,
        next.auditItemDestination,
      )
    : current[key] === next[key];
}

// 行がなければ既定値。`db` にも、トランザクションの `tx` にも使う。
function readSettings(source: Pick<AppDatabase, "select">): FactorySettings {
  const row = source
    .select(COLUMNS)
    .from(factorySettings)
    .where(eq(factorySettings.id, SETTINGS_ID))
    .get();
  return row === undefined ? DEFAULT_FACTORY_SETTINGS : restore(row);
}

/** `updateFactorySettingsIn` の結果。 */
export type SettingsUpdateResult = {
  /** 書き換えた後の設定。 */
  readonly settings: FactorySettings;
  /** 値が変わった項目ごとの、設定の履歴に足した行の ID。変わらなかった項目は持たない。 */
  readonly changeIds: ReadonlyMap<keyof FactorySettings, number>;
};

/**
 * 設定を、呼び出し側のトランザクションの中で書き換える。
 *
 * 送った項目だけを書き換え、値が変わった項目ごとに、設定の履歴に1行足す。送った項目がなければ、何も書かない。
 * 設定の保存先(`FactorySettingsRepository.update`)と、設定と同じトランザクションで別のものを書く操作(離席)が、同じ書き方を使うために切り出している。
 * 読んでから書くまでの間に、別の書き込みが入らないよう、呼び出し側が IMMEDIATE のトランザクションにする。
 *
 * @param tx 書き込みを持つトランザクション。
 * @param changes 書き換える項目。検査は済んでいること。
 * @param entry 変えた入口。履歴に書く。
 * @param changedAt 履歴に書く時刻。
 * @returns 書き換えた後の設定と、足した履歴の行の ID。
 */
export function updateFactorySettingsIn(
  tx: Pick<AppDatabase, "select" | "insert">,
  changes: Partial<FactorySettings>,
  entry: SettingChangeEntry,
  changedAt: Date,
): SettingsUpdateResult {
  const current = readSettings(tx);
  const changeIds = new Map<keyof FactorySettings, number>();
  // 変える項目がなければ、行を足さない。行は、最初に設定を変えたときに足す。
  if (Object.keys(changes).length === 0) {
    return { settings: current, changeIds };
  }
  const next: FactorySettings = { ...current, ...changes };
  tx.insert(factorySettings)
    .values({ id: SETTINGS_ID, ...toRow(next) })
    .onConflictDoUpdate({
      target: factorySettings.id,
      set: toRow(next),
    })
    .run();
  // 値が変わらなかった項目は、送られていても、履歴に書かない。
  for (const key of SETTING_KEYS) {
    if (sameValue(current, next, key)) continue;
    const id = recordSettingChange(tx, {
      scope: "factory",
      targetId: null,
      targetLabel: null,
      key,
      before: historyValue(tx, current, key),
      after: historyValue(tx, next, key),
      changedAt,
      entry,
    });
    changeIds.set(key, id);
  }
  return { settings: next, changeIds };
}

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

  return {
    get: () => readSettings(db),

    update(changes, entry) {
      // 読んでから書くまでの間に、別の書き込みが入らないよう、1つのトランザクションにする。
      // IMMEDIATE で始める理由は、sqlite-work-item-repository.ts の `move` と同じ。
      return db.transaction(
        (tx) =>
          updateFactorySettingsIn(tx, changes, entry, clock.now()).settings,
        { behavior: "immediate" },
      );
    },
  };
}
