import { z } from "zod";

import type { ChangeSummary } from "@/server/domain/change-summary";
import { isOneOf } from "@/server/domain/is-one-of";
import { REVIEW_FLAG_KINDS } from "@/server/domain/review-flags";

const count = z.int().nonnegative();

// 保存した要約の形。余分なキーも、足りないキーも、読めない値として断る。
// 本体のコードの行数だけは、欄を足す前の要約にないので、なければ null とする。
// 印の種類は、今の鍵にないもの(消したか、名前を変えた鍵)だけを落とす。保存した値は、書き換えない。
const storedSchema = z.strictObject({
  fileCount: count,
  addedLines: count,
  deletedLines: count,
  binaryFileCount: count,
  productionLines: count.nullable().default(null),
  flags: z
    .array(z.strictObject({ kind: z.string(), count: count }))
    .transform((flags) =>
      flags.flatMap(({ kind, count: found }) =>
        isOneOf(REVIEW_FLAG_KINDS, kind) ? [{ kind, count: found }] : [],
      ),
    ),
});

/** 保存した変更の要約の読み戻しの結果。 */
type StoredChangeSummary =
  | { readonly kind: "none" }
  | { readonly kind: "unreadable" }
  | { readonly kind: "summary"; readonly summary: ChangeSummary };

/**
 * 保存した変更の要約の文字列を、要約に読み戻す。
 *
 * 読み戻せない値(JSON でないか、形が合わない)は、`unreadable` として返す。
 * 投げない。ほかの実行と一覧を、読めなくしないため。要約がないこと(`none`)とは分ける。
 *
 * @param text `runs.change_summary` の値。
 * @returns 列が NULL なら `none`。読み戻せれば要約。読み戻せなければ `unreadable`。
 */
export function parseStoredChangeSummary(
  text: string | null,
): StoredChangeSummary {
  if (text === null) return { kind: "none" };
  try {
    const parsed = storedSchema.safeParse(JSON.parse(text));
    return parsed.success
      ? { kind: "summary", summary: parsed.data }
      : { kind: "unreadable" };
  } catch {
    return { kind: "unreadable" };
  }
}

/**
 * 変更の要約を、保存する文字列にする。
 *
 * @param summary 保存する要約。
 */
export function stringifyChangeSummary(summary: ChangeSummary): string {
  return JSON.stringify(summary);
}
