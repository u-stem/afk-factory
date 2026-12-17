import { z } from "zod";

import type { InvestigationReportFormat } from "@/server/application/ports/investigation-report";
import {
  INVESTIGATION_CONFIDENCES,
  type InvestigationReport,
  toInvestigationReport,
} from "@/server/domain/investigation";
import { toAgentJsonSchema } from "@/server/infrastructure/agent-json-schema";

// 確信度の段。画面と CLI が、この値から日本語の語を決める。
const confidenceSchema = z.enum(INVESTIGATION_CONFIDENCES);

// 調べた点1件の頼む形。
const findingAsked = z.object({
  title: z.string(),
  body: z.string(),
  references: z.array(z.string()),
});

// エージェントに頼む答えの形。`--json-schema` は、この形から作る。
// 長さと件数の上限は、ここに書かない。上限を超えた答えを、エージェントが書き直すことなく、ファクトリーが切るため(domain の `toInvestigationReport`)。
// 上限は、頼む文(`reportPrompt`)で伝える。
// 8つの欄は、すべて頼む。読む側は、結論のほかを欠けても受ける(下の `draftSchema`)。
const reportAsked = z.object({
  overview: z.string(),
  conclusion: z.string(),
  confidence: confidenceSchema,
  confidenceReason: z.string(),
  findings: z.array(findingAsked),
  scope: z.array(z.string()),
  unverified: z.array(z.string()),
  nextSteps: z.array(z.string()),
});

// エージェントの出力を読む形。頼む形(`reportAsked`)より、意図して緩い(`docs/factory/pipeline.md`)。
// 並びの欄は、省かれたら空とみなす。結論は、なくてはならない。
// 概要、確信度、確信度の理由は、なくても受ける(頼む文では必須と伝えるが、欠けても報告を捨てない)。空の確信度は、ないものとみなす。
// 確信度が、あるのに、決まった段でなければ、形が合わない答えとして断る。呼ぶ側が、頼み直す。
const draftSchema = reportAsked.extend({
  overview: z.string().nullish(),
  confidence: z.preprocess(
    (value) => (value === "" ? null : value),
    confidenceSchema.nullish(),
  ),
  confidenceReason: z.string().nullish(),
  // 配列は読む側で作り直す。要素の変更は、`findingAsked` から届く。配列そのものの上限を頼む形に足したら、ここにも足す。
  findings: z
    .array(
      findingAsked.extend({
        references: findingAsked.shape.references.default([]),
      }),
    )
    .default([]),
  scope: reportAsked.shape.scope.default([]),
  unverified: reportAsked.shape.unverified.default([]),
  nextSteps: reportAsked.shape.nextSteps.default([]),
});

/**
 * 調査報告の形。`--json-schema` に渡す文字列と、結果の読み方を組にする。
 */
export const INVESTIGATION_REPORT_FORMAT: InvestigationReportFormat = {
  jsonSchema: toAgentJsonSchema(reportAsked),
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
