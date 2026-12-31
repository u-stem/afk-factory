import { z } from "zod";

import type { DesignFormat } from "@/server/application/ports/design-format";
import { type Design, readDesign } from "@/server/domain/design";
import { TURN_TIMINGS } from "@/server/domain/design-decision";
import { DESIGN_SECTION_KINDS } from "@/server/domain/design-sections";
import { toAgentJsonSchema } from "@/server/infrastructure/agent-json-schema";

// 分ける案の形。頼む形(`DESIGN_ASKED`)と、保存した形(`storedSchema`)が使う。
// 長さと件数の上限と、サブタスクどうしの組み立ては、ここに書かない(domain の `readDesign`)。
const childSchema = z.object({
  title: z.string(),
  description: z.string(),
  criteria: z.array(z.number()),
  order: z.number(),
  dependsOn: z.array(z.number()),
  sections: z.array(z.enum(DESIGN_SECTION_KINDS)),
});
const splitSchema = z.object({
  children: z.array(childSchema),
  noSplitReason: z.string(),
});

const decisionSchema = z.object({
  irreversible: z.array(z.string()),
  personSteps: z.array(
    z.object({ at: z.enum(TURN_TIMINGS), text: z.string() }),
  ),
  notDoing: z.array(z.string()),
  alternatives: z.array(z.object({ option: z.string(), reason: z.string() })),
});

const sectionSchema = z.object({
  kind: z.enum(DESIGN_SECTION_KINDS),
  text: z.string(),
});

/**
 * エージェントに頼む答えの形。`--json-schema` は、この形から作る。反論への答えの形も、設計の欄に使う。
 *
 * 長さと件数の上限は、ここに書かない。上限は、頼む文(`designReportPrompt`)で伝える。
 * 上限を超えた答えは、受け取らず、頼み直す。超えた欄と上限は、頼み直す文で伝える(domain の `readDesign`)。
 */
export const DESIGN_ASKED = z.object({
  summary: z.string(),
  approach: z.string(),
  impact: z.string(),
  sections: z.array(sectionSchema),
  notApplicable: z.array(z.enum(DESIGN_SECTION_KINDS)),
  files: z.array(z.string()),
  openQuestions: z.array(z.string()),
  split: splitSchema,
  decision: decisionSchema,
});

// エージェントの出力を読む形。頼む形(`DESIGN_ASKED`)より、意図して緩い。
// 並びの欄は、省かれたら空とみなす。要約と方針は、なくてはならない。
// 影響の範囲と節が省かれたら、空とみなす。domain の `readDesign` が、足りないものを理由に断る。
// 分ける案か、分けない理由か、サブタスクに当てはまる節が省かれたら、空とみなす。サブタスクもなければ、domain の `readDesign` が、分けない理由がないことを理由に断る。
// 承認の判断に使うことは、省かれるか、4つの並びがそろわなければ、null にする。空とみなすと、戻せないことが黙って消えるので、domain が、理由を付けて断る。
// 形が合わないとだけ断ると、頼み直す文で、直す点を伝えられないため。
const draftSchema = DESIGN_ASKED.extend({
  impact: DESIGN_ASKED.shape.impact.default(""),
  sections: DESIGN_ASKED.shape.sections.default([]),
  notApplicable: DESIGN_ASKED.shape.notApplicable.default([]),
  files: DESIGN_ASKED.shape.files.default([]),
  openQuestions: DESIGN_ASKED.shape.openQuestions.default([]),
  split: splitSchema
    .extend({
      children: z
        .array(
          childSchema.extend({
            sections: childSchema.shape.sections.default([]),
          }),
        )
        .default([]),
      noSplitReason: splitSchema.shape.noSplitReason.default(""),
    })
    .default({ children: [], noSplitReason: "" }),
  decision: decisionSchema.nullable().catch(null),
});

/**
 * 設計の形。`--json-schema` に渡す文字列と、結果の読み方を組にする。
 */
export const DESIGN_FORMAT: DesignFormat = {
  jsonSchema: toAgentJsonSchema(DESIGN_ASKED),
  parse(value, context) {
    const parsed = draftSchema.safeParse(value);
    if (!parsed.success) return { kind: "invalid" };
    return readDesign(parsed.data, context);
  },
};

// 保存した設計の形。上限は見ない。後で上限を変えても、古い設計を読めるようにするため。
// 分ける案と、影響の範囲と節と、サブタスクに当てはまる節と、承認の判断に使うことは、任意である。欄を足す前に保存した行は、欄のない設計として読む。
const storedSchema = z.object({
  summary: z.string(),
  approach: z.string(),
  files: z.array(z.string()),
  openQuestions: z.array(z.string()),
  split: splitSchema
    .extend({
      children: z.array(
        childSchema.extend({
          sections: childSchema.shape.sections.exactOptional(),
        }),
      ),
    })
    .exactOptional(),
  details: z
    .object({ impact: z.string(), sections: z.array(sectionSchema) })
    .exactOptional(),
  decision: decisionSchema.exactOptional(),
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
              ...(child.sections === undefined
                ? {}
                : { sections: child.sections }),
            })),
            noSplitReason: design.split.noSplitReason,
          },
        }),
    ...(design.details === undefined
      ? {}
      : {
          details: {
            impact: design.details.impact,
            sections: design.details.sections.map(({ kind, text }) => ({
              kind,
              text,
            })),
          },
        }),
    ...(design.decision === undefined
      ? {}
      : {
          decision: {
            irreversible: design.decision.irreversible,
            personSteps: design.decision.personSteps.map(({ at, text }) => ({
              at,
              text,
            })),
            notDoing: design.decision.notDoing,
            alternatives: design.decision.alternatives.map(
              ({ option, reason }) => ({ option, reason }),
            ),
          },
        }),
  });
}
