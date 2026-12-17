import { z } from "zod";

import type {
  ReviewReportFormat,
  ReviewTriageFormat,
} from "@/server/application/ports/review-report";
import {
  FINDING_LABELS,
  FINDING_VERDICTS,
  REVIEW_MODES,
  REVIEW_OUTCOMES,
  type ReviewReport,
  toReviewReport,
  toReviewTriage,
} from "@/server/domain/pull-request-review";

// 指摘の印。値は domain が決める(`FINDING_LABELS`)。
const labelSchema = z.enum(FINDING_LABELS);

// 前の指摘への結果1件の形。
const verdictSchema = z.object({
  index: z.number().int(),
  verdict: z.enum(FINDING_VERDICTS),
});

// 前の指摘への結果の並び。報告の本体を、結果のために断らない。
// 並びでなければ、空とみなす。形の合わない1件は、その1件だけを落とす。番号の範囲と重なりは、domain が見る(`toReviewReport`)。
const previousSchema = z
  .array(z.unknown())
  .catch([])
  .transform((entries) =>
    entries.flatMap((entry) => {
      const parsed = verdictSchema.safeParse(entry);
      return parsed.success ? [parsed.data] : [];
    }),
  );

// エージェントの出力の形。長さと件数は、ここでは見ない。domain が、断らずに上限へ切る(`toReviewReport`)。
// 並びの欄は、省かれたら空とみなす。概要は、なくてはならない。
// 指摘のパスは、なくてもよい(null か空)。パスがなければ、PR 全体への指摘にする(domain)。
// 指摘の行は、数でなくてもよい。1 以上の整数でなければ、ファイル全体への指摘にする(domain)。
// 印が、決まった語でなければ、形が合わない答えとして断る。呼ぶ側が、頼み直す。
const draftSchema = z.object({
  summary: z.string(),
  findings: z
    .array(
      z.object({
        path: z.string().nullish(),
        line: z.number().nullish(),
        label: labelSchema,
        title: z.string(),
        body: z.string(),
      }),
    )
    .default([]),
  unverified: z.array(z.string()).default([]),
  previous: previousSchema,
});

/**
 * レビュー報告の形。`--json-schema` に渡す文字列と、結果の読み方を組にする。
 *
 * 長さと件数の上限は、JSON Schema には書かない。上限を超えた答えを、エージェントが書き直すことなく、ファクトリーが切るため。
 * 上限は、頼む文(`reviewReportPrompt`)で伝える。
 * 方式、先頭のコミット、動かしたか、動かさなかった理由は、エージェントに書かせない。ファクトリーが決める。
 */
export const REVIEW_REPORT_FORMAT: ReviewReportFormat = {
  jsonSchema: JSON.stringify({
    type: "object",
    properties: {
      summary: { type: "string" },
      findings: {
        type: "array",
        items: {
          type: "object",
          properties: {
            path: { type: ["string", "null"] },
            line: { type: ["integer", "null"] },
            label: { type: "string", enum: [...FINDING_LABELS] },
            title: { type: "string" },
            body: { type: "string" },
          },
          required: ["path", "line", "label", "title", "body"],
        },
      },
      unverified: { type: "array", items: { type: "string" } },
      // 前のレビューの結果を渡された再レビューだけが、書く。ほかのレビューは、書かない(書いても、ファクトリーが捨てる)。
      previous: {
        type: "array",
        items: {
          type: "object",
          properties: {
            index: { type: "integer" },
            verdict: { type: "string", enum: [...FINDING_VERDICTS] },
          },
          required: ["index", "verdict"],
        },
      },
    },
    required: ["summary", "findings", "unverified"],
  }),
  parse(value, facts) {
    const parsed = draftSchema.safeParse(value);
    return parsed.success ? toReviewReport(parsed.data, facts) : undefined;
  },
};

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
  jsonSchema: JSON.stringify({
    type: "object",
    properties: {
      safeToExecute: { type: "boolean" },
      reason: { type: "string" },
    },
    required: ["safeToExecute", "reason"],
  }),
  parse(value) {
    const parsed = triageSchema.safeParse(value);
    return parsed.success ? toReviewTriage(parsed.data) : undefined;
  },
};

// 保存した報告の形。上限は見ない。後で上限を変えても、古い報告を読めるようにするため。
const storedSchema = z.object({
  outcome: z.enum(REVIEW_OUTCOMES),
  stopReason: z.string().nullable(),
  summary: z.string(),
  findings: z.array(
    z.object({
      // 空のパスは、前の版が、パスを決められない指摘に書いた値である。PR 全体への指摘(null)として読む。
      path: z
        .string()
        .nullable()
        .transform((path) => (path === "" ? null : path)),
      line: z.number().int().min(1).nullable(),
      label: labelSchema,
      title: z.string(),
      body: z.string(),
    }),
  ),
  unverified: z.array(z.string()),
  headSha: z.string(),
  mode: z.enum(REVIEW_MODES),
  executed: z.boolean(),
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
