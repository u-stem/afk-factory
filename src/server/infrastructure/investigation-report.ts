import { z } from "zod";

import type { InvestigationReportFormat } from "@/server/application/ports/investigation-report";
import {
  INVESTIGATION_CONFIDENCES,
  type InvestigationReport,
  toInvestigationReport,
} from "@/server/domain/investigation";

// 確信度の段。画面と CLI が、この値から日本語の語を決める。
const confidenceSchema = z.enum(INVESTIGATION_CONFIDENCES);

// エージェントの出力の形。長さと件数は、ここでは見ない。domain が、断らずに上限へ切る(`toInvestigationReport`)。
// 並びの欄は、省かれたら空とみなす。結論は、なくてはならない。
// 概要、確信度、確信度の理由は、なくても受ける(頼む文では必須と伝えるが、欠けても報告を捨てない)。空の確信度は、ないものとみなす。
// 確信度が、あるのに、決まった段でなければ、形が合わない答えとして断る。呼ぶ側が、頼み直す。
const draftSchema = z.object({
  overview: z.string().nullish(),
  conclusion: z.string(),
  confidence: z.preprocess(
    (value) => (value === "" ? null : value),
    confidenceSchema.nullish(),
  ),
  confidenceReason: z.string().nullish(),
  findings: z
    .array(
      z.object({
        title: z.string(),
        body: z.string(),
        references: z.array(z.string()).default([]),
      }),
    )
    .default([]),
  scope: z.array(z.string()).default([]),
  unverified: z.array(z.string()).default([]),
  nextSteps: z.array(z.string()).default([]),
});

/**
 * 調査報告の形。`--json-schema` に渡す文字列と、結果の読み方を組にする。
 *
 * 長さと件数の上限は、JSON Schema には書かない。上限を超えた答えを、エージェントが書き直すことなく、ファクトリーが切るため。
 * 上限は、頼む文(`reportPrompt`)で伝える。
 */
export const INVESTIGATION_REPORT_FORMAT: InvestigationReportFormat = {
  jsonSchema: JSON.stringify({
    type: "object",
    properties: {
      overview: { type: "string" },
      conclusion: { type: "string" },
      confidence: { type: "string", enum: [...INVESTIGATION_CONFIDENCES] },
      confidenceReason: { type: "string" },
      findings: {
        type: "array",
        items: {
          type: "object",
          properties: {
            title: { type: "string" },
            body: { type: "string" },
            references: { type: "array", items: { type: "string" } },
          },
          required: ["title", "body", "references"],
        },
      },
      scope: { type: "array", items: { type: "string" } },
      unverified: { type: "array", items: { type: "string" } },
      nextSteps: { type: "array", items: { type: "string" } },
    },
    required: [
      "overview",
      "conclusion",
      "confidence",
      "confidenceReason",
      "findings",
      "scope",
      "unverified",
      "nextSteps",
    ],
  }),
  parse(value) {
    const parsed = draftSchema.safeParse(value);
    return parsed.success ? toInvestigationReport(parsed.data) : undefined;
  },
};

// 保存した報告の形。上限は見ない。後で上限を変えても、古い報告を読めるようにするため。
// 概要、確信度、確信度の理由は、欠けていても null として読む。
const storedSchema = z.object({
  overview: z.string().nullable().default(null),
  conclusion: z.string(),
  confidence: confidenceSchema.nullable().default(null),
  confidenceReason: z.string().nullable().default(null),
  findings: z.array(
    z.object({
      title: z.string(),
      body: z.string(),
      references: z.array(z.string()),
    }),
  ),
  scope: z.array(z.string()),
  unverified: z.array(z.string()),
  nextSteps: z.array(z.string()),
  unstructured: z.boolean(),
  truncated: z.boolean(),
});

/** 保存した調査報告の読み戻しの結果。 */
type StoredReport =
  | { readonly kind: "none" }
  | { readonly kind: "unreadable" }
  | { readonly kind: "report"; readonly report: InvestigationReport };

/**
 * 保存した調査報告の文字列を、報告に読み戻す。
 *
 * 読み戻せない値(JSON でないか、形が合わない)は、その実行の報告が読めないこと(`unreadable`)として返す。
 * 投げない。ほかの実行と一覧を、読めなくしないため。報告がないこと(`none`)とは分ける。画面が、違う文を出すため。
 *
 * @param text `runs.report` の値。
 * @returns 列が NULL なら `none`。読み戻せれば報告。読み戻せなければ `unreadable`。
 */
export function parseStoredReport(text: string | null): StoredReport {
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
 * 調査報告を、保存する文字列にする。
 *
 * @param report 保存する報告。
 */
export function stringifyReport(report: InvestigationReport): string {
  return JSON.stringify(report);
}
