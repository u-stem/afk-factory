import { z } from "zod";

import type {
  ReviewReportFormat,
  ReviewTriageFormat,
} from "@/server/application/ports/review-report";
import {
  type ReviewReport,
  toReviewReport,
  toReviewTriage,
} from "@/server/domain/pull-request-review";

// 指摘の重さ。画面と CLI が、この値から日本語の語を決める。
const severitySchema = z.enum(["critical", "major", "minor"]);

// エージェントの出力の形。長さと件数は、ここでは見ない。domain が、断らずに上限へ切る(`toReviewReport`)。
// 並びの欄は、省かれたら空とみなす。概要は、なくてはならない。
// 指摘のパスは、なくてもよい(null か空)。パスがなければ、PR 全体への指摘にする(domain)。
// 指摘の行は、数でなくてもよい。1 以上の整数でなければ、ファイル全体への指摘にする(domain)。
// 重さが、決まった段でなければ、形が合わない答えとして断る。呼ぶ側が、頼み直す。
const draftSchema = z.object({
  summary: z.string(),
  findings: z
    .array(
      z.object({
        path: z.string().nullish(),
        line: z.number().nullish(),
        severity: severitySchema,
        title: z.string(),
        body: z.string(),
      }),
    )
    .default([]),
  unverified: z.array(z.string()).default([]),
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
            severity: { type: "string", enum: ["critical", "major", "minor"] },
            title: { type: "string" },
            body: { type: "string" },
          },
          required: ["path", "line", "severity", "title", "body"],
        },
      },
      unverified: { type: "array", items: { type: "string" } },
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
  outcome: z.enum(["reviewed", "stopped"]),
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
      severity: severitySchema,
      title: z.string(),
      body: z.string(),
    }),
  ),
  unverified: z.array(z.string()),
  headSha: z.string(),
  mode: z.enum(["executing", "read_only"]),
  executed: z.boolean(),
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
