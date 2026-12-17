import { z } from "zod";

import type { DesignFormat } from "@/server/application/ports/design-format";
import { type Design, readDesign } from "@/server/domain/design";
import { toAgentJsonSchema } from "@/server/infrastructure/agent-json-schema";

// エージェントに頼む答えの形。`--json-schema` は、この形から作る。
// 長さと件数の上限は、ここに書かない。上限は、頼む文(`designReportPrompt`)で伝える。
// 上限を超えた答えは、受け取らず、頼み直す。超えた欄と上限は、頼み直す文で伝える(domain の `readDesign`)。
const designAsked = z.object({
  summary: z.string(),
  approach: z.string(),
  files: z.array(z.string()),
  openQuestions: z.array(z.string()),
});

// エージェントの出力を読む形。頼む形(`designAsked`)より、意図して緩い。
// 並びの欄は、省かれたら空とみなす。要約と方針は、なくてはならない。
const draftSchema = designAsked.extend({
  files: designAsked.shape.files.default([]),
  openQuestions: designAsked.shape.openQuestions.default([]),
});

/**
 * 設計の形。`--json-schema` に渡す文字列と、結果の読み方を組にする。
 */
export const DESIGN_FORMAT: DesignFormat = {
  jsonSchema: toAgentJsonSchema(designAsked),
  parse(value) {
    const parsed = draftSchema.safeParse(value);
    return parsed.success ? readDesign(parsed.data) : { kind: "invalid" };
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
