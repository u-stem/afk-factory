import {
  checkIssueLabelPrefix,
  DEFAULT_ISSUE_LABEL_PREFIX,
} from "@/server/domain/issue-label";
import type { FieldError, Result } from "@/server/domain/validation";

/** ファクトリー全体の設定。画面から変えられる。 */
export type FactorySettings = {
  /** true なら、進行中の実行がなく、確認待ちと入力待ちの項目が合わせて上限(`reviewBacklogLimit`)に達していないときに、次の項目を自動で始める。 */
  readonly autoRun: boolean;
  /** true なら、実行の間と、実行を待っている間に、Mac のスリープを防ぐ。false なら、いつも防がない。席を離れている間も止まらないことがファクトリーの目的なので、既定は true。 */
  readonly keepAwake: boolean;
  /**
   * true なら、ファクトリーが、登録したリポジトリの Issue を読み、ラベルを付けた Issue を、作業項目として足す。
   * 入れると、人が足さなくても作業が始まりうる。そのため、利用者の側の MCP の入口からは入れられない。既定は false。
   */
  readonly issueIntake: boolean;
  /**
   * true なら、ファクトリーが、登録したリポジトリの PR を読み、ラベルを付けた PR を、レビューの作業項目として足す。
   * 入れると、人が足さなくても作業が始まりうる。そのため、利用者の側の MCP の入口からは入れられない。既定は false。
   */
  readonly pullRequestReview: boolean;
  /** 1回の実行に使える時間の上限(分)。 */
  readonly timeLimitMinutes: number;
  /** 1回の実行に使える金額の上限(米ドル)。 */
  readonly budgetUsd: number;
  /** 5時間の枠の使用率(%)がこの値に達したら、新しい実行を始めない。 */
  readonly usageThresholdPercent: number;
  /** 週の枠(5時間の枠以外の枠)の使用率(%)がこの値に達したら、新しい実行を始めない。 */
  readonly weeklyUsageThresholdPercent: number;
  /** PR の確認待ちの項目と、人の答えを待っている入力待ちの項目が、合わせてこの数に達したら、新しい実行を始めない。人の確認が追いつかなくなるのを防ぐため。 */
  readonly reviewBacklogLimit: number;
  /** Issue のラベル(`<接頭辞>-agent`)の接頭辞。プロダクトが自分の接頭辞を決めていなければ、この値を使う。決まりは `issue-label.ts` にある。 */
  readonly issueLabelPrefix: string;
};

/** 設定をまだ保存していないときの値。 */
export const DEFAULT_FACTORY_SETTINGS: FactorySettings = {
  autoRun: false,
  keepAwake: true,
  issueIntake: false,
  pullRequestReview: false,
  timeLimitMinutes: 60,
  budgetUsd: 10,
  usageThresholdPercent: 80,
  weeklyUsageThresholdPercent: 90,
  reviewBacklogLimit: 3,
  issueLabelPrefix: DEFAULT_ISSUE_LABEL_PREFIX,
};

// 上限などの決まりは、ここの表だけに書く。画面と presentation には書かない。
const NUMBER_RULES = [
  { field: "timeLimitMinutes", min: 5, max: 480, integer: true },
  { field: "budgetUsd", min: 0.5, max: 100, integer: false },
  { field: "usageThresholdPercent", min: 10, max: 100, integer: true },
  { field: "weeklyUsageThresholdPercent", min: 10, max: 100, integer: true },
  { field: "reviewBacklogLimit", min: 1, max: 20, integer: true },
] as const satisfies readonly {
  readonly field: NumberSettingKey;
  readonly min: number;
  readonly max: number;
  readonly integer: boolean;
}[];

// 真偽の項目。
const BOOLEAN_FIELDS = [
  "autoRun",
  "keepAwake",
  "issueIntake",
  "pullRequestReview",
] as const satisfies readonly (keyof FactorySettings)[];

// 文字の項目。ここにも真偽の項目にもない項目が、数の項目になる。
const TEXT_FIELDS = [
  "issueLabelPrefix",
] as const satisfies readonly (keyof FactorySettings)[];

type NumberSettingKey = Exclude<
  keyof FactorySettings,
  (typeof BOOLEAN_FIELDS)[number] | (typeof TEXT_FIELDS)[number]
>;

type NumberRule = (typeof NUMBER_RULES)[number];

/** 数の項目を確かめる。数でなければ invalid_value、範囲か整数の決まりに合わなければ out_of_range を返す。 */
function checkNumber(
  rule: NumberRule,
  value: unknown,
): { readonly value: number } | { readonly error: FieldError } {
  const { field, min, max, integer } = rule;
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return { error: { field, code: "invalid_value" } };
  }
  if ((integer && !Number.isInteger(value)) || value < min || value > max) {
    return { error: { field, code: "out_of_range", min, max, integer } };
  }
  return { value };
}

/**
 * 設定への変更が、決まりに合うかを確かめる。
 *
 * 送られた項目だけを確かめる。省いた項目と undefined の項目は、今の値のまま残るので見ない。
 *
 * @param input 確かめる変更。値の型は問わない。
 * @returns 決まりに合えば送られた項目だけの変更を、合わなければ理由をすべて返す。
 */
export function validateFactorySettingsChanges(
  input: Partial<Record<keyof FactorySettings, unknown>>,
): Result<Partial<FactorySettings>> {
  const errors: FieldError[] = [];
  const value: { -readonly [K in keyof FactorySettings]?: FactorySettings[K] } =
    {};

  for (const field of BOOLEAN_FIELDS) {
    const sent = input[field];
    if (typeof sent === "boolean") value[field] = sent;
    else if (sent !== undefined) errors.push({ field, code: "invalid_value" });
  }

  for (const field of TEXT_FIELDS) {
    const sent = input[field];
    if (sent === undefined) continue;
    const checked = checkIssueLabelPrefix(sent, field);
    if (checked.ok) value[field] = checked.value;
    else errors.push(...checked.errors);
  }

  for (const rule of NUMBER_RULES) {
    const sent = input[rule.field];
    if (sent === undefined) continue;
    const checked = checkNumber(rule, sent);
    if ("error" in checked) errors.push(checked.error);
    else value[rule.field] = checked.value;
  }

  return errors.length > 0 ? { ok: false, errors } : { ok: true, value };
}
