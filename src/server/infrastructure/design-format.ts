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

// 分ける案の形。頼む形(`designAsked`)には、まだ足していない。足すと、エージェントが案を書き始めるため。
// 長さと件数の上限と、子どうしの組み立ては、ここに書かない(domain の `readDesign`)。
const childSchema = z.object({
  title: z.string(),
  description: z.string(),
  criteria: z.array(z.number()),
  order: z.number(),
  dependsOn: z.array(z.number()),
});
const splitSchema = z.object({
  children: z.array(childSchema),
  noSplitReason: z.string(),
});

// エージェントの出力を読む形。頼む形(`designAsked`)より、意図して緩い。
// 並びの欄は、省かれたら空とみなす。要約と方針は、なくてはならない。
// 分ける案は、省かれたら、子がなく、分けない理由も空の案とみなす(`readDesign`)。
// 頼む形に案の欄を足すまでは、形の合わない案も、省かれたものとみなす。
// 上限を超えた案と、組み立てが合わない案も、`parse` が省かれたものとみなす。
// 頼んでいない欄の誤りで、案の欄を足す前は受け取れた答えを、頼み直さないため。
const draftSchema = designAsked.extend({
  files: designAsked.shape.files.default([]),
  openQuestions: designAsked.shape.openQuestions.default([]),
  split: splitSchema.optional().catch(undefined),
});

/**
 * 設計の形。`--json-schema` に渡す文字列と、結果の読み方を組にする。
 */
export const DESIGN_FORMAT: DesignFormat = {
  jsonSchema: toAgentJsonSchema(designAsked),
  parse(value, context) {
    const parsed = draftSchema.safeParse(value);
    if (!parsed.success) return { kind: "invalid" };
    const reading = readDesign(parsed.data, context);
    if (reading.kind === "read" || parsed.data.split === undefined) {
      return reading;
    }
    // 頼む形に案の欄を足すまでは、案を受け取れなければ、案を除いて読み直す。
    // 案のほかの欄の誤りは、読み直しても残るので、今までと同じに頼み直す。
    return readDesign({ ...parsed.data, split: undefined }, context);
  },
};

// 保存した設計の形。上限は見ない。後で上限を変えても、古い設計を読めるようにするため。
// 分ける案は、任意である。案の欄を足す前に保存した行は、案のない設計として読む。
const storedSchema = z.object({
  summary: z.string(),
  approach: z.string(),
  files: z.array(z.string()),
  openQuestions: z.array(z.string()),
  split: splitSchema.exactOptional(),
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
    ...(design.split === undefined
      ? {}
      : {
          split: {
            children: design.split.children.map((child) => ({
              title: child.title,
              description: child.description,
              criteria: child.criteria,
              order: child.order,
              dependsOn: child.dependsOn,
            })),
            noSplitReason: design.split.noSplitReason,
          },
        }),
  });
}
