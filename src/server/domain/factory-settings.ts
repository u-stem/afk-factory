import type { FieldError, Result } from "@/server/domain/validation";

/** ファクトリー全体の設定。画面から変えられる。 */
export type FactorySettings = {
  /** true なら、進行中の実行がなく、確認待ちの項目が上限(`reviewBacklogLimit`)に達していないときに、次の項目を自動で始める。 */
  readonly autoRun: boolean;
  /** 1回の実行に使える時間の上限(分)。 */
  readonly timeLimitMinutes: number;
  /** 1回の実行に使える費用の上限(米ドル)。 */
  readonly budgetUsd: number;
  /** 利用枠の使用率(%)がこの値に達したら、新しい実行を始めない。 */
  readonly usageThresholdPercent: number;
  /** 確認待ちの項目がこの数に達したら、新しい実行を始めない。人のレビューが追いつかなくなるのを防ぐため。 */
  readonly reviewBacklogLimit: number;
};

/** 設定をまだ保存していないときの値。 */
export const DEFAULT_FACTORY_SETTINGS: FactorySettings = {
  autoRun: false,
  timeLimitMinutes: 60,
  budgetUsd: 10,
  usageThresholdPercent: 80,
  reviewBacklogLimit: 3,
};

// 上限などの決まりは、ここの関数だけに書く。画面と presentation には書かない。
const TIME_LIMIT_MINUTES_RANGE = { min: 5, max: 480 } as const;
const BUDGET_USD_RANGE = { min: 0.5, max: 100 } as const;
const USAGE_THRESHOLD_PERCENT_RANGE = { min: 10, max: 100 } as const;
const REVIEW_BACKLOG_LIMIT_RANGE = { min: 1, max: 20 } as const;

type Range = { readonly min: number; readonly max: number };

/** 数の項目を確かめる。数でなければ invalid_value、範囲か整数の決まりに合わなければ out_of_range を返す。 */
function checkNumber(
  field: string,
  value: unknown,
  range: Range,
  integer: boolean,
): { readonly value: number } | { readonly error: FieldError } {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return { error: { field, code: "invalid_value" } };
  }
  if (
    (integer && !Number.isInteger(value)) ||
    value < range.min ||
    value > range.max
  ) {
    return { error: { field, code: "out_of_range", ...range, integer } };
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
  const {
    autoRun,
    timeLimitMinutes,
    budgetUsd,
    usageThresholdPercent,
    reviewBacklogLimit,
  } = input;
  const errors: FieldError[] = [];
  const value: { -readonly [K in keyof FactorySettings]?: FactorySettings[K] } =
    {};

  if (typeof autoRun === "boolean") value.autoRun = autoRun;
  else if (autoRun !== undefined) {
    errors.push({ field: "autoRun", code: "invalid_value" });
  }

  if (timeLimitMinutes !== undefined) {
    const checked = checkNumber(
      "timeLimitMinutes",
      timeLimitMinutes,
      TIME_LIMIT_MINUTES_RANGE,
      true,
    );
    if ("error" in checked) errors.push(checked.error);
    else value.timeLimitMinutes = checked.value;
  }

  if (budgetUsd !== undefined) {
    const checked = checkNumber(
      "budgetUsd",
      budgetUsd,
      BUDGET_USD_RANGE,
      false,
    );
    if ("error" in checked) errors.push(checked.error);
    else value.budgetUsd = checked.value;
  }

  if (usageThresholdPercent !== undefined) {
    const checked = checkNumber(
      "usageThresholdPercent",
      usageThresholdPercent,
      USAGE_THRESHOLD_PERCENT_RANGE,
      true,
    );
    if ("error" in checked) errors.push(checked.error);
    else value.usageThresholdPercent = checked.value;
  }

  if (reviewBacklogLimit !== undefined) {
    const checked = checkNumber(
      "reviewBacklogLimit",
      reviewBacklogLimit,
      REVIEW_BACKLOG_LIMIT_RANGE,
      true,
    );
    if ("error" in checked) errors.push(checked.error);
    else value.reviewBacklogLimit = checked.value;
  }

  return errors.length > 0 ? { ok: false, errors } : { ok: true, value };
}
