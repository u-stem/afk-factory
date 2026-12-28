import {
  checkRunLimit,
  type FactorySettings,
} from "@/server/domain/factory-settings";
import type { FieldError, Result } from "@/server/domain/validation";

/** プロダクトが上書きできる、1回の実行の上限の項目。画面の並びでもある。 */
export const RUN_LIMIT_FIELDS = ["timeLimitMinutes", "budgetUsd"] as const;

export type RunLimitField = (typeof RUN_LIMIT_FIELDS)[number];

/** 1回の実行に効く上限。時間は分、金額は米ドル。 */
export type RunLimits = Pick<FactorySettings, RunLimitField>;

/**
 * プロダクトの、1回の実行の上限の上書き。
 *
 * null は、上書きせず、ファクトリー全体の設定の値に従うことを表す。項目ごとに別に決める。
 * 値は DB にだけ持つ。拡張リポジトリのファイルからは読まない。
 */
export type ProductRunLimits = {
  readonly [K in RunLimitField]: number | null;
};

/** 新しいプロダクトと、上書きを決めていないプロダクトの値。どちらの項目も全体に従う。 */
export const FOLLOW_FACTORY_RUN_LIMITS: ProductRunLimits = {
  timeLimitMinutes: null,
  budgetUsd: null,
};

/**
 * 1回の実行に効く上限を決める。
 *
 * 項目ごとに、プロダクトが上書きしていればその値を、していなければ全体の設定の値を使う。
 *
 * @param factory ファクトリー全体の設定。
 * @param product プロダクトの上書き。プロダクトが決まっていないタスクでは null。
 * @returns 項目ごとに効く値。
 */
export function resolveRunLimits(
  factory: RunLimits,
  product: ProductRunLimits | null,
): RunLimits {
  return {
    timeLimitMinutes: product?.timeLimitMinutes ?? factory.timeLimitMinutes,
    budgetUsd: product?.budgetUsd ?? factory.budgetUsd,
  };
}

/**
 * プロダクトの上書きへの変更が、決まりに合うかを確かめる。
 *
 * 送られた項目だけを、1つずつ確かめる。省いた項目と undefined の項目は、今の値のまま残るので見ない。
 * null は、全体に従うことに戻す。値は、全体の設定の同じ項目と同じ決まりで確かめる(`checkRunLimit`)。
 *
 * @param input 確かめる変更。値の型は問わない。
 * @returns 決まりに合えば送られた項目だけの変更を、合わなければ理由をすべて返す。
 */
export function validateProductRunLimitsChanges(
  input: Partial<Record<RunLimitField, unknown>>,
): Result<Partial<ProductRunLimits>> {
  const errors: FieldError[] = [];
  const value: { -readonly [K in RunLimitField]?: number | null } = {};
  for (const field of RUN_LIMIT_FIELDS) {
    const sent = input[field];
    if (sent === undefined) continue;
    if (sent === null) {
      value[field] = null;
      continue;
    }
    const checked = checkRunLimit(field, sent);
    if ("error" in checked) errors.push(checked.error);
    else value[field] = checked.value;
  }
  if (errors.length > 0) return { ok: false, errors };
  return { ok: true, value };
}

/**
 * DB から読み戻した上書きを、決まりに合うか確かめる。
 *
 * 範囲の決まりは見ない。後で範囲を変えても、古い行を読めるようにするため。数でない値と、正でない値だけを断る。
 *
 * @param stored DB の1行の、上書きの2列。
 * @returns 正しければ上書きを、正しくなければ理由を返す。
 */
export function restoreProductRunLimits(stored: {
  readonly [K in RunLimitField]: number | null;
}): Result<ProductRunLimits> {
  const errors: FieldError[] = RUN_LIMIT_FIELDS.flatMap((field) => {
    const value = stored[field];
    return value === null || (Number.isFinite(value) && value > 0)
      ? []
      : [{ field, code: "invalid_value" as const }];
  });
  if (errors.length > 0) return { ok: false, errors };
  return {
    ok: true,
    value: {
      timeLimitMinutes: stored.timeLimitMinutes,
      budgetUsd: stored.budgetUsd,
    },
  };
}
