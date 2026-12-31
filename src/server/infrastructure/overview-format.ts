import { z } from "zod";

import {
  OVERVIEW_SIZES as SIZES,
  OVERVIEW_TONES,
} from "@/server/domain/overview";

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
    kind: z.literal("list"),
    title,
    items: z.array(line(SIZES.text)).min(1).max(SIZES.list),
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

/**
 * 図解の、問いを除いた欄。設計の図解と、タスクの説明の図解が、同じ形を使う。
 *
 * 表の行と見出しの列の数は、頼む形では比べられない。読む側(`tidyOverview`)が、合わない行を落とす。
 *
 * @param blocks 部品の数の上限。
 */
export const overviewFields = (blocks: number) => ({
  before: line(SIZES.change),
  after: line(SIZES.change),
  blocks: z.array(block).min(1).max(blocks),
});
