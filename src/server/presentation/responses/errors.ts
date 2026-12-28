import type { z } from "zod";

import {
  MAX_SERIES_BUCKETS,
  type SplitFailure,
} from "@/server/domain/metrics-series";
import type { FieldError } from "@/server/domain/validation";
import type { ConflictReason } from "@/server/presentation/conflict-reasons";

// zod が見つけた形の違い。どの欄の決まりにも当たらないので、どの経路でも同じ形にする。
export type InvalidType = {
  readonly field: string;
  readonly code: "invalid_type";
};

// 区切った期間の数字の、区切りが多すぎること。形は正しいので、形の違いとは分ける。`max` は、区切りの数の上限。
type TooManyBuckets = {
  readonly field: string;
  readonly code: "too_many_buckets";
  readonly max: number;
};

// 400 の本文の1件。業務の決まりのエラーに、形の違いを足したもの。
export type ApiFieldError = FieldError | InvalidType;

export const NOT_FOUND = { error: "Not Found" } as const;

/**
 * 409 の本文を作る。
 *
 * 並べ替えで直前に置くタスクがないか消してあるときと、今の状態ではできない操作(やり直す、一時停止、再開など)のとき。画面が古くなっていることを表す。
 * 理由の名前は `CONFLICT_REASONS` に決めてある。型は、名前の和集合に広げる。操作ごとの理由の型を残すと、CLI が操作を値で選んで呼ぶ経路(`act`)で、応答の型が合わなくなるため。
 *
 * @param reason ユースケースが返した理由の名前。MCP の入口の失敗(`reason`)と同じ名前を返し、CLI が文を選ぶのに使う。
 * @returns 本文。`reason` を含む。
 */
export function conflict(reason: ConflictReason) {
  return { error: "Conflict", reason } as const;
}

/**
 * zod が見つけた形の違いを、400 の本文の誤りにする。
 *
 * @param error zod の検証の失敗。
 * @returns 違った項目ごとの `invalid_type`。`field` は、パスを `.` でつないだ名前。
 */
export function toInvalidTypes(error: z.ZodError): InvalidType[] {
  return error.issues.map((issue) => ({
    field: issue.path.join("."),
    code: "invalid_type",
  }));
}

/**
 * 区切りの数字を返せなかった理由を、400 の本文の誤りにする。
 *
 * 始まりが終わり(今日)より後なら終わりの欄、区切りが多すぎるなら始まりの欄の誤りにする。
 *
 * @param reason ユースケースが返した理由。
 * @returns 400 の本文の `errors`。始まりと終わりの順は形の違いと同じ形にし、区切りの多すぎは上限を添える。
 */
export function seriesFailureErrors(
  reason: SplitFailure,
): (InvalidType | TooManyBuckets)[] {
  return [
    reason === "since_after_until"
      ? { field: "until", code: "invalid_type" }
      : { field: "since", code: reason, max: MAX_SERIES_BUCKETS },
  ];
}
