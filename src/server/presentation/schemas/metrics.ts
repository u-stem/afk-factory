import { z } from "zod";

import type { MetricsScope } from "@/server/domain/metrics-scope";
import { SERIES_STEPS } from "@/server/domain/metrics-series";
import { CLAUDE_CODE_VERSION_PATTERN } from "@/server/domain/run-launch";
import { entityId } from "@/server/presentation/entity-id";
import { JST_DAY_PATTERN, parseJstDay } from "@/server/presentation/jst-date";
import { SEARCH_MAX_LENGTH } from "@/server/presentation/request-limits";

// 期間の数字の問い合わせの日付。JST の `YYYY-MM-DD` で、暦にない日付は断る。文字列のまま持つ。
// 送る側(CLI の型)が、送る値と同じ文字列の型で読めるようにするため。期間にするのは `jstPeriod` である。
// MCP の入口も、ツールの入力に使う。
export const jstDay = z
  .string()
  .regex(JST_DAY_PATTERN, { abort: true })
  .refine((text) => parseJstDay(text) !== undefined);

// 期間の数字の問い合わせ。どちらの日付も省ける。始まりが終わりより後なら、終わりの欄の誤りにする。MCP の入口も、ツールの入力に使う。
// 形が合う日付は、文字列のまま日の順に比べられる。
export const metricsQuery = z
  .object({ since: jstDay.optional(), until: jstDay.optional() })
  .refine(
    (query) =>
      query.since === undefined ||
      query.until === undefined ||
      query.since <= query.until,
    { path: ["until"] },
  );

// 絞り込みに使う claude の版。記録するときと同じ形だけを受ける(`CLAUDE_CODE_VERSION_PATTERN`)。
// MCP の入口も、ツールの入力に使う。メッセージは、MCP の入口が呼ぶ側に返す。
export const claudeCodeVersionQuery = z
  .string()
  .regex(CLAUDE_CODE_VERSION_PATTERN, {
    message:
      "Invalid Claude Code version: use 1 to 40 letters, digits, '.', '+' or '-'.",
  });

// 繰り返している失敗の問い合わせ。期間の決まりは `metricsQuery` と同じで、claude の版を足す。
// 版を書くと、その版を起動の1回でも使った、失敗した実行だけを数える。MCP の入口も、ツールの入力に使う。
export const repeatedFailuresQuery = metricsQuery.safeExtend({
  claudeCodeVersion: claudeCodeVersionQuery.optional(),
});

// 期間の数字を区切って返す問い合わせ。始まりと区切る単位は必須で、終わりは省ける(省くと今日まで)。
// 終わりを書いたときの、始まりが後の誤りは、`metricsQuery` と同じく終わりの欄の誤りにする。MCP の入口も、ツールの入力に使う。
// 終わりを省いたときの、今日より後の始まりと、区切りの数の上限は、今日を知るユースケースが断る(`seriesFailureErrors`)。
export const metricsSeriesQuery = z
  .object({
    since: jstDay,
    until: jstDay.optional(),
    by: z.enum(SERIES_STEPS),
  })
  .refine((query) => query.until === undefined || query.since <= query.until, {
    path: ["until"],
  });

// プロダクトの「未定」を選ぶ値。
const NO_PRODUCT = "none";

// 統計の絞り込みの欄。どちらも省ける。画面だけが使うので、MCP の入口の入力の元になる上の定義には足さない。
const scopeFields = {
  product: z.union([entityId, z.literal(NO_PRODUCT)]).optional(),
  repository: z.string().min(1).max(SEARCH_MAX_LENGTH).optional(),
};

/** 期間の数字と監査の提案の、API の問い合わせ。期間の決まりは `metricsQuery` と同じで、絞り込みを足す。 */
export const scopedMetricsQuery = metricsQuery.safeExtend(scopeFields);

/** 区切りごとの数字の、API の問い合わせ。区切りの決まりは `metricsSeriesQuery` と同じで、絞り込みを足す。 */
export const scopedMetricsSeriesQuery =
  metricsSeriesQuery.safeExtend(scopeFields);

/**
 * 問い合わせの絞り込みの欄を、絞り込みにする。
 *
 * @param query 検証した問い合わせ。
 * @returns 省いた欄は undefined のままにする。`none` のプロダクトは null(未定)にする。
 */
export function metricsScopeOf(query: {
  readonly product?: string | undefined;
  readonly repository?: string | undefined;
}): MetricsScope {
  return {
    productId: query.product === NO_PRODUCT ? null : query.product,
    repository: query.repository,
  };
}
