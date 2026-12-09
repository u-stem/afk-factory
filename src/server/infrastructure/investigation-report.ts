import { z } from "zod";

import type { InvestigationReportFormat } from "@/server/application/ports/investigation-report";
import {
  type InvestigationReport,
  toInvestigationReport,
} from "@/server/domain/investigation";

// エージェントの出力の形。長さと件数は、ここでは見ない。domain が、断らずに上限へ切る(`toInvestigationReport`)。
// 並びの欄は、省かれたら空とみなす。結論だけが、なくてはならない。
const draftSchema = z.object({
  conclusion: z.string(),
  findings: z
    .array(
      z.object({
        title: z.string(),
        body: z.string(),
        references: z.array(z.string()).default([]),
      }),
    )
    .default([]),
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
      conclusion: { type: "string" },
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
      unverified: { type: "array", items: { type: "string" } },
      nextSteps: { type: "array", items: { type: "string" } },
    },
    required: ["conclusion", "findings", "unverified", "nextSteps"],
  }),
  parse(value) {
    const parsed = draftSchema.safeParse(value);
    return parsed.success ? toInvestigationReport(parsed.data) : undefined;
  },
};

// 保存した報告の形。上限は見ない。後で上限を変えても、古い報告を読めるようにするため。
const storedSchema = z.object({
  conclusion: z.string(),
  findings: z.array(
    z.object({
      title: z.string(),
      body: z.string(),
      references: z.array(z.string()),
    }),
  ),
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
