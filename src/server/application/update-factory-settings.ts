import { resolveAuditItemDestination } from "@/server/application/audit-item-destination";
import type { FactorySettingsRepository } from "@/server/application/ports/factory-settings-repository";
import type { ProductRepository } from "@/server/application/ports/product-repository";
import { hasMalformedCoAuthor } from "@/server/domain/commit-signature";
import {
  type FactorySettings,
  type FactorySettingsFieldError,
  validateFactorySettingsChanges,
} from "@/server/domain/factory-settings";
import type { SettingChangeEntry } from "@/server/domain/setting-change";
import type { Result } from "@/server/domain/validation";

export type UpdateFactorySettings = (
  input: Partial<Record<keyof FactorySettings, unknown>>,
) => Result<FactorySettings, FactorySettingsFieldError>;

// 着手しない理由になる上限。変わったら、着手できるようになったかもしれない。
const START_LIMITS = [
  "reviewBacklogLimit",
  "parallelRuns",
  "parallelWrites",
  "parallelDockerRuns",
  "usageThresholdPercent",
  "weeklyUsageThresholdPercent",
  "reportedInvestigationLimit",
  "automatedRevisionLimit",
] as const;

// 項目の決まりに合っていても、保存を断る理由。新しく送られた値だけを確かめ、保存済みの値は見ない。
function refusalOnSave(
  changes: Partial<FactorySettings>,
  products: Pick<ProductRepository, "findById">,
): FactorySettingsFieldError | undefined {
  const { commitSignature, auditItemDestination } = changes;
  if (commitSignature !== undefined && hasMalformedCoAuthor(commitSignature)) {
    return { field: "commitSignature", code: "malformed_co_author" };
  }
  // 行き先は、いま使えるものだけを受ける。読んでから書くまでに、await はないので、プロダクトは消されない。
  if (
    auditItemDestination !== undefined &&
    auditItemDestination !== null &&
    resolveAuditItemDestination(auditItemDestination, products) === undefined
  ) {
    return { field: "auditItemDestination", code: "invalid_value" };
  }
  return undefined;
}

// 保存した変更で、次の見張りを待たずに PR を読み直すか。
function readsPullRequestsAgain(
  before: FactorySettings,
  value: FactorySettings,
): boolean {
  return (
    value.pullRequestReview &&
    (!before.pullRequestReview ||
      before.issueLabelPrefix !== value.issueLabelPrefix ||
      // 投稿を入れた時刻は、回が流れたときに決まる。入れた直後に回を流さないと、その後に終わるレビューを、入れる前のものとして見送る。
      (value.pullRequestReviewPosting && !before.pullRequestReviewPosting))
  );
}

/**
 * ファクトリー全体の設定を変えるユースケースを作る。
 *
 * 送られた項目だけを確かめて変える。1つでも決まりに合わなければ、何も変えない。
 * 保存したら、設定を使う仕組み(スリープの防止など)が、次の見張りを待たずに合わせ直せるよう知らせる。
 * 保存の後に自動進行が入っていて、次のどちらかのときは、着手を確かめるよう知らせる。
 * - 切れていた自動進行が入った
 * - PR の確認待ちの上限、同時に進める実行の数、同じリポジトリで同時に書く実行の数、同時に VM を使う実行の数、着手しない使用率(5時間の枠か週の枠)、確認待ちの調査の上限、人の依頼を挟まない修正の回数が、前と違う値になった
 *
 * 保存の後に、Issue からの追加が入っていて、次のどちらかのときは、Issue を読み直すよう知らせる。
 * - 切れていた Issue からの追加が入った
 * - Issue のラベルの接頭辞が、前と違う値になった
 * ラベルがないリポジトリには、読み直す回が、ラベルを作る。
 *
 * 保存の後に、PR のレビューが入っていて、次のどちらかのときは、PR を読み直すよう知らせる。
 * - 切れていた PR のレビューが入った
 * - Issue のラベルの接頭辞が、前と違う値になった。PR も、同じラベルを使う
 *
 * 保存の後に、マージした PR の監査が、切れていたところから入ったときは、監査を足すかを調べるよう知らせる。
 * 調べても、終わっていない監査が上限(`auditOpenItemLimit`)に達していれば、足さない。抜き取りは、1日の数の上限(`auditDailySampleLimit`)に達していれば足さないので、入れ切りを繰り返しても、抜き取りの数は増えない。
 *
 * 保存の後に、中止した作業を残す日数が前より短くなったときは、片付けを流すよう知らせる。
 *
 * コミットの署名(`commitSignature`)は、送られたら、GitHub が共著者として読めない行がないかも確かめる(`hasMalformedCoAuthor`)。
 *
 * 提案のタスクの行き先(`auditItemDestination`)は、送られたら、プロダクトが生きていて、リポジトリがそのプロダクトの作業するリポジトリかを、保存の前に確かめる。合わなければ、何も変えない。null を送ると、行き先を外す。
 *
 * @param deps 設定の保存先と、プロダクトの保存先(行き先を確かめる)と、変える入口と、保存を知らせる関数と、着手を確かめるよう知らせる関数と、Issue と PR を読み直すよう知らせる関数と、監査を調べるよう知らせる関数と、片付けを流すよう知らせる関数。
 * @returns 変えた後の設定か、決まりに合わない理由のすべてを返す関数。
 */
export function createUpdateFactorySettings(deps: {
  readonly settings: Pick<FactorySettingsRepository, "get" | "update">;
  readonly products: Pick<ProductRepository, "findById">;
  /** この関数を呼ぶ入口。設定の履歴に書く。入口ごとに、1つずつ作る。 */
  readonly entry: SettingChangeEntry;
  /** 保存したときに呼ぶ。変えた設定を、すぐ反映させるため。 */
  readonly onSaved: () => void;
  /** 保存した変更で、着手できるようになったかもしれないときに呼ぶ。次の見張りを待たずに確かめるため。 */
  readonly onMayStart: () => void;
  /** Issue からの追加が入ったか、ラベルが変わったときに呼ぶ。次の見張りを待たずに、Issue を読み、ラベルを作るため。 */
  readonly onIssueIntakeChanged: () => void;
  /** PR のレビューが入ったか、ラベルが変わったときに呼ぶ。次の見張りを待たずに、PR を読み、ラベルを作るため。 */
  readonly onPullRequestReviewChanged: () => void;
  /** マージした PR の監査が入ったときに呼ぶ。次の回を待たずに、監査を足すかを調べるため。 */
  readonly onMergedAuditEnabled: () => void;
  /** 中止した作業を残す日数が短くなったときに呼ぶ。次の回を待たずに、期間を過ぎたものを片付けるため。 */
  readonly onCanceledWorkShortened: () => void;
}): UpdateFactorySettings {
  return (input) => {
    // 項目をまたぐ決まりは、変える前の設定を使って確かめる。読んでから書くまでに、await はない。
    const before = deps.settings.get();
    const changes = validateFactorySettingsChanges(input, before);
    if (!changes.ok) return changes;
    const refusal = refusalOnSave(changes.value, deps.products);
    if (refusal !== undefined) return { ok: false, errors: [refusal] };
    const value = deps.settings.update(changes.value, deps.entry);
    const mayStart =
      !before.autoRun ||
      START_LIMITS.some((limit) => before[limit] !== value[limit]);
    deps.onSaved();
    if (value.autoRun && mayStart) deps.onMayStart();
    if (
      value.issueIntake &&
      (!before.issueIntake ||
        before.issueLabelPrefix !== value.issueLabelPrefix)
    ) {
      deps.onIssueIntakeChanged();
    }
    if (readsPullRequestsAgain(before, value)) {
      deps.onPullRequestReviewChanged();
    }
    if (value.mergedAudit && !before.mergedAudit) deps.onMergedAuditEnabled();
    if (value.canceledWorkDays < before.canceledWorkDays) {
      deps.onCanceledWorkShortened();
    }
    return { ok: true, value };
  };
}
