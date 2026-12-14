import { z } from "zod";

import type { DesignFormat } from "@/server/application/ports/design-format";
import { type Design, toDesign } from "@/server/domain/design";

// エージェントの出力の形。長さと件数は、ここでは見ない。domain が、断らずに上限へ切る(`toDesign`)。
// 並びの欄は、省かれたら空とみなす。要約と方針は、なくてはならない。
const draftSchema = z.object({
  summary: z.string(),
  approach: z.string(),
  files: z.array(z.string()).default([]),
  openQuestions: z.array(z.string()).default([]),
});

/**
 * 設計の形。`--json-schema` に渡す文字列と、結果の読み方を組にする。
 *
 * 長さと件数の上限は、JSON Schema には書かない。上限を超えた答えを、エージェントが書き直すことなく、ファクトリーが切るため。
 * 上限は、頼む文(`designReportPrompt`)で伝える。
 */
export const DESIGN_FORMAT: DesignFormat = {
  jsonSchema: JSON.stringify({
    type: "object",
    properties: {
      summary: { type: "string" },
      approach: { type: "string" },
      files: { type: "array", items: { type: "string" } },
      openQuestions: { type: "array", items: { type: "string" } },
    },
    required: ["summary", "approach", "files", "openQuestions"],
  }),
  parse(value) {
    const parsed = draftSchema.safeParse(value);
    return parsed.success ? toDesign(parsed.data) : undefined;
  },
};

// 保存した設計の形。上限は見ない。後で上限を変えても、古い設計を読めるようにするため。
const storedSchema = z.object({
  summary: z.string(),
  approach: z.string(),
  files: z.array(z.string()),
  openQuestions: z.array(z.string()),
});

/**
 * 保存した設計の文字列を、設計に読み戻す。
 *
 * @param text `run_designs.design` の値。
 * @returns 設計。JSON でないか、形が合わなければ undefined。
 */
export function parseStoredDesign(text: string): Design | undefined {
  try {
    const parsed = storedSchema.safeParse(JSON.parse(text));
    return parsed.success ? parsed.data : undefined;
  } catch {
    return undefined;
  }
}

/**
 * 設計を、保存する文字列にする。
 *
 * @param design 保存する設計。
 */
export function stringifyDesign(design: Design): string {
  return JSON.stringify({
    summary: design.summary,
    approach: design.approach,
    files: design.files,
    openQuestions: design.openQuestions,
  });
}
