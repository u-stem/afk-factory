import { z } from "zod";

import type { DesignOverviewFormat } from "@/server/application/ports/design-overview-format";
import {
  OVERVIEW_SIZES as SIZES,
  OVERVIEW_TONES,
  type RecordedOverview,
} from "@/server/domain/design-overview";
import { toAgentJsonSchema } from "@/server/infrastructure/agent-json-schema";

const tone = z.enum(OVERVIEW_TONES);
const line = (max: number) => z.string().min(1).max(max);
const title = line(SIZES.title);
const mark = z.strictObject({ text: line(SIZES.mark), tone });
const note = line(SIZES.note).nullable();

const block = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("flow"),
    title,
    trunk: z.array(mark).min(1).max(SIZES.trunk),
    branches: z
      .array(
        z.strictObject({
          when: mark,
          action: line(SIZES.text),
          note,
          result: mark.nullable(),
        }),
      )
      .max(SIZES.branches),
  }),
  z.strictObject({
    kind: z.literal("steps"),
    title,
    items: z
      .array(z.strictObject({ text: line(SIZES.text), note }))
      .min(2)
      .max(SIZES.steps),
  }),
  z.strictObject({
    kind: z.literal("numbers"),
    title,
    items: z
      .array(
        z.strictObject({
          value: line(SIZES.mark),
          note: line(SIZES.note),
        }),
      )
      .min(1)
      .max(SIZES.numbers),
  }),
  z.strictObject({
    kind: z.literal("tags"),
    title,
    items: z.array(mark).min(1).max(SIZES.tags),
  }),
  z.strictObject({
    kind: z.literal("table"),
    title,
    head: z.array(line(SIZES.mark)).min(2).max(SIZES.columns),
    rows: z
      .array(
        z
          .array(z.strictObject({ text: line(SIZES.text), tone }))
          .min(2)
          .max(SIZES.columns),
      )
      .min(1)
      .max(SIZES.rows),
  }),
  z.strictObject({
    kind: z.literal("diagram"),
    title,
    source: line(SIZES.source),
  }),
]);

const question = z.strictObject({
  text: line(SIZES.question),
  options: z.array(line(SIZES.text)).max(SIZES.options),
  recommended: z.int().nullable(),
  reason: line(SIZES.reason),
  points: z.array(z.int()).min(1),
});

// 件数と長さの上限は、頼む形に書く。上限を超える答えは、決まった形でないものとして扱う。
// 表の行と見出しの列の数と、点と選択肢の番号の範囲は、頼む形では比べられない。読む側(`readOverview`)が、合わないものを落とす。
const overviewAsked = z.strictObject({
  before: line(SIZES.change),
  after: line(SIZES.change),
  blocks: z.array(block).min(1).max(SIZES.blocks),
  questions: z.array(question).max(SIZES.questions),
});

// 保存した図解の形。問いは、点の番号ではなく、点の文を持つ。問いの仕組みより前の図解は、欄を持たない。
const overviewStored = overviewAsked.extend({
  questions: z
    .array(question.extend({ reason: z.string(), points: z.array(z.string()) }))
    .default([]),
  requirementPoints: z.array(z.string()).default([]),
});

/** 設計の図解の形。`--json-schema` に渡す文字列と、結果の読み方を組にする。 */
export const DESIGN_OVERVIEW_FORMAT: DesignOverviewFormat = {
  jsonSchema: toAgentJsonSchema(overviewAsked),
  parse(value) {
    return overviewAsked.safeParse(value).data;
  },
};

/**
 * 保存した図解を読み戻す。
 *
 * @param text 列の値。
 * @returns 図解。JSON でないか、形が合わなければ undefined。
 */
export function parseStoredOverview(
  text: string | null,
): RecordedOverview | undefined {
  try {
    return overviewStored.safeParse(JSON.parse(text ?? "null")).data;
  } catch {
    return undefined;
  }
}
