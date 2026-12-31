import { z } from "zod";

import type {
  ReviewReportFormat,
  ReviewTriageFormat,
} from "@/server/application/ports/review-report";
import {
  FINDING_DEPTHS,
  FINDING_LABELS,
  FINDING_VERDICTS,
  READ_ONLY_REASONS,
  REVIEW_MODES,
  REVIEW_OUTCOMES,
  type ReviewReport,
  toReviewReport,
  toReviewTriage,
} from "@/server/domain/pull-request-review";
import { REVIEW_ASPECTS } from "@/server/domain/review-aspect";
import { toAgentJsonSchema } from "@/server/infrastructure/agent-json-schema";

// 指摘の印。値は domain が決める(`FINDING_LABELS`)。
const labelSchema = z.enum(FINDING_LABELS);

// `must` の指摘の、確かめた深さ。値は domain が決める(`FINDING_DEPTHS`)。
const depthSchema = z.enum(FINDING_DEPTHS).nullable();

// 指摘に気づいた観点。値は domain が決める(`REVIEW_ASPECTS`)。
const aspectSchema = z.enum(REVIEW_ASPECTS);

// 前の指摘への結果1件の頼む形。
const verdictAsked = z.object({
  index: z.int(),
  verdict: z.enum(FINDING_VERDICTS),
});

// 指摘1件の頼む形。パスと行は、書けなければ null と頼む。
const findingAsked = z.object({
  path: z.string().nullable(),
  line: z.int().nullable(),
  label: labelSchema,
  depth: depthSchema,
  aspect: aspectSchema,
  title: z.string(),
  body: z.string(),
  checked: z.array(z.string()),
});

// エージェントに頼む答えの形。`--json-schema` は、この形から作る。
// 長さと件数の上限は、ここに書かない。上限を超えた答えを、エージェントが書き直すことなく、ファクトリーが切るため(domain の `toReviewReport`)。
// 上限は、頼む文(`reviewReportPrompt`)で伝える。
// 方式、先頭のコミット、動かし始めたか、動かさなかった理由は、エージェントに書かせない。ファクトリーが決める。
// `ranPrCode` は、コードを動かす段階を終えたレビューだけに頼む。答えは、ファクトリーの記録と合わせて使う(domain の `toReviewReport`)。
// `previous` は、前のレビューの結果を渡された再レビューだけが書く。ほかのレビューは書かない(書いても、ファクトリーが捨てる)。
const reportAsked = z.object({
  summary: z.string(),
  findings: z.array(findingAsked),
  unverified: z.array(z.string()),
  checked: z.array(z.string()),
  previous: z.array(verdictAsked).optional(),
  ranPrCode: z.boolean().optional(),
});

// 前の指摘への結果の並び。報告の本体を、結果のために断らない。
// 並びでなければ、空とみなす。形の合わない1件は、その1件だけを落とす。番号の範囲と重なりは、domain が見る(`toReviewReport`)。
const previousSchema = z
  .array(z.unknown())
  .catch([])
  .transform((entries) =>
    entries.flatMap((entry) => {
      const parsed = verdictAsked.safeParse(entry);
      return parsed.success ? [parsed.data] : [];
    }),
  );

// エージェントの出力を読む形。頼む形(`reportAsked`)より、意図して緩い。
// 並びの欄は、省かれたら空とみなす。概要は、なくてはならない。
// 指摘のパスは、なくてもよい(null か空)。パスがなければ、PR 全体への指摘にする(domain)。
// 指摘の行は、数でなくてもよい。1 以上の整数でなければ、ファイル全体への指摘にする(domain)。
// 印が、決まった語でなければ、形が合わない答えとして断る。呼ぶ側が、頼み直す。
const draftSchema = reportAsked.extend({
  // 配列は読む側で作り直す。要素の変更は、`findingAsked` から届く。配列そのものの上限を頼む形に足したら、ここにも足す。
  findings: z
    .array(
      findingAsked.extend({
        path: z.string().nullish(),
        line: z.number().nullish(),
        // 省いたか、決まった語でない深さは、記録なしとして読む。指摘を、この欄のために断らない。
        depth: depthSchema.catch(null),
        aspect: aspectSchema.nullable().catch(null),
        checked: findingAsked.shape.checked.default([]),
      }),
    )
    .default([]),
  unverified: reportAsked.shape.unverified.default([]),
  checked: reportAsked.shape.checked.default([]),
  previous: previousSchema,
  // 真偽値でない答えは、答えがないものとして読む。報告の本体を、この欄のために断らない。
  ranPrCode: reportAsked.shape.ranPrCode.catch(undefined),
});

/**
 * レビュー報告の形。`--json-schema` に渡す文字列と、結果の読み方を組にする。
 */
export const REVIEW_REPORT_FORMAT: ReviewReportFormat = {
  jsonSchema: toAgentJsonSchema(reportAsked),
  parse(value, facts) {
    const parsed = draftSchema.safeParse(value);
    return parsed.success ? toReviewReport(parsed.data, facts) : undefined;
  },
};

// コードを動かしてよいかの判断の頼む形。読む形も、同じである。
const triageSchema = z.object({
  safeToExecute: z.boolean(),
  reason: z.string(),
});

/**
 * コードを動かしてよいかの判断の形。`--json-schema` に渡す文字列と、結果の読み方を組にする。
 *
 * 判断は、エージェントの判断であり、境界ではない(`ReviewTriage`)。
 */
export const REVIEW_TRIAGE_FORMAT: ReviewTriageFormat = {
  jsonSchema: toAgentJsonSchema(triageSchema),
  parse(value) {
    const parsed = triageSchema.safeParse(value);
    return parsed.success ? toReviewTriage(parsed.data) : undefined;
  },
};

/** 保存した指摘1件の形。まとめ役が落とした指摘の記録(`review-coordination.ts`)も、同じ形で持つ。 */
export const storedFindingSchema = z.object({
  // 空のパスは、前の版が、パスを決められない指摘に書いた値である。PR 全体への指摘(null)として読む。
  path: z
    .string()
    .nullable()
    .transform((path) => (path === "" ? null : path)),
  line: z.number().int().min(1).nullable(),
  label: labelSchema,
  // この欄を持たない古い報告は、深さの記録がないもの(null)として読む。
  depth: depthSchema.default(null),
  // この欄を持たない古い報告は、観点の記録がないもの(null)として読む。
  aspect: aspectSchema.nullable().default(null),
  title: z.string(),
  body: z.string(),
  // この欄を持たない古い報告は、空として読む。
  checked: z.array(z.string()).default([]),
});

// 保存した報告の形。上限は見ない。後で上限を変えても、古い報告を読めるようにするため。
const storedSchema = z.object({
  outcome: z.enum(REVIEW_OUTCOMES),
  stopReason: z.string().nullable(),
  summary: z.string(),
  findings: z.array(storedFindingSchema),
  unverified: z.array(z.string()),
  // 次の2つの欄を持たない古い報告は、確かめたことが空で、CI の失敗を知らない報告として読む。
  checked: z.array(z.string()).default([]),
  ciFailed: z.boolean().default(false),
  // この欄を持たない古い報告は、見た観点を知らない報告(null)として読む。
  aspects: z.array(aspectSchema).nullable().default(null),
  headSha: z.string(),
  mode: z.enum(REVIEW_MODES),
  // この欄を持たない古い報告と、知らない理由は、理由が分からない報告として読む。
  readOnlyReason: z.enum(READ_ONLY_REASONS).optional().catch(undefined),
  executed: z.boolean(),
  // この欄を持たない古い報告は、動かしたかの答えがない報告(null)として読む。
  ranPrCode: z.boolean().nullable().default(null),
  // 前の指摘ごとの結果。この欄を持たない古い報告は、結果のない報告(null)として読む。
  previous: z
    .object({
      reviewId: z.string(),
      verdicts: z.array(
        z.object({
          index: z.number().int().min(0),
          verdict: z.enum(FINDING_VERDICTS),
        }),
      ),
    })
    .nullable()
    .default(null),
  unstructured: z.boolean(),
  truncated: z.boolean(),
});

/** 保存したレビュー報告の読み戻しの結果。 */
type StoredReviewReport =
  | { readonly kind: "none" }
  | { readonly kind: "unreadable" }
  | { readonly kind: "report"; readonly report: ReviewReport };

/**
 * 保存したレビュー報告の文字列を、報告に読み戻す。
 *
 * 読み戻せない値(JSON でないか、形が合わない)は、その実行の報告が読めないこと(`unreadable`)として返す。
 * 投げない。ほかの実行と一覧を、読めなくしないため。報告がないこと(`none`)とは分ける。画面が、違う文を出すため。
 *
 * @param text `runs.review_report` の値。
 * @returns 列が NULL なら `none`。読み戻せれば報告。読み戻せなければ `unreadable`。
 */
export function parseStoredReviewReport(
  text: string | null,
): StoredReviewReport {
  if (text === null) return { kind: "none" };
  try {
    const parsed = storedSchema.safeParse(JSON.parse(text));
    return parsed.success
      ? { kind: "report", report: parsed.data }
      : { kind: "unreadable" };
  } catch {
    return { kind: "unreadable" };
  }
}

/**
 * レビュー報告を、保存する文字列にする。
 *
 * @param report 保存する報告。
 */
export function stringifyReviewReport(report: ReviewReport): string {
  return JSON.stringify(report);
}
