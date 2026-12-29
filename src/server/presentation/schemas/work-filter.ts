import { z } from "zod";

import {
  FILTER_CAUTIONS,
  FILTER_DAY_FIELDS,
  FILTER_DOCUMENTS,
  FILTER_FLAG_FIELDS,
} from "@/server/domain/work-filter";
import {
  WORK_ITEM_KINDS,
  WORK_ITEM_SOURCES,
  WORK_ITEM_STATUSES,
} from "@/server/domain/work-item";
import { entityId } from "@/server/presentation/entity-id";
import {
  FILTER_DAYS_MAX,
  FILTER_TEXT_MAX_LENGTH,
  FILTER_VALUES_MAX,
  SEARCH_MAX_LENGTH,
} from "@/server/presentation/request-limits";
import { jstDay } from "@/server/presentation/schemas/metrics";

function choice<Field extends string, Value extends z.ZodType>(
  field: Field,
  value: Value,
) {
  return z.strictObject({
    field: z.literal(field),
    values: z.array(value).min(1).max(FILTER_VALUES_MAX).readonly(),
    not: z.literal(true).optional(),
  });
}

// 日で絞る条件。「N日以内」か、日付の範囲の、どちらか一方だけを受ける。範囲は、片方の端を省ける。
const days = z
  .strictObject({
    field: z.enum(FILTER_DAY_FIELDS),
    within: z.number().int().positive().max(FILTER_DAYS_MAX).optional(),
    since: jstDay.optional(),
    until: jstDay.optional(),
  })
  .refine(({ within, since, until }) =>
    within === undefined
      ? since !== undefined || until !== undefined
      : since === undefined && until === undefined,
  )
  .refine(
    ({ since, until }) =>
      since === undefined || until === undefined || since <= until,
    { path: ["until"] },
  );

const cost = z
  .strictObject({
    field: z.literal("cost"),
    min: z.number().nonnegative().optional(),
    max: z.number().nonnegative().optional(),
  })
  .refine(({ min, max }) => min !== undefined || max !== undefined)
  .refine(
    ({ min, max }) => min === undefined || max === undefined || min <= max,
    { path: ["max"] },
  );

const condition = z.discriminatedUnion("field", [
  choice("kind", z.enum(WORK_ITEM_KINDS)),
  choice("product", entityId.nullable()),
  choice("status", z.enum(WORK_ITEM_STATUSES)),
  choice("source", z.enum(WORK_ITEM_SOURCES)),
  choice("caution", z.enum(FILTER_CAUTIONS)),
  choice("documents", z.enum(FILTER_DOCUMENTS)),
  choice("repository", z.string().min(1).max(SEARCH_MAX_LENGTH)),
  days,
  z.strictObject({
    field: z.literal("title"),
    text: z.string().trim().min(1).max(SEARCH_MAX_LENGTH),
  }),
  cost,
  z.strictObject({ field: z.enum(FILTER_FLAG_FIELDS), is: z.boolean() }),
]);

/** タスクを絞る条件の並び。同じ名前の条件は、1つだけ受ける。中身の意味は `src/server/domain/work-filter.ts` にある。 */
export const workFilter = z
  .array(condition)
  .refine(
    (filter) =>
      new Set(filter.map(({ field }) => field)).size === filter.length,
  )
  .readonly();

/** 問い合わせの `filter`。条件の並び(`workFilter`)の JSON の文字列。省くと絞らない。 */
export const workFilterText = z
  .string()
  .max(FILTER_TEXT_MAX_LENGTH)
  .default("[]")
  .transform((text, context): unknown => {
    try {
      return JSON.parse(text);
    } catch {
      context.addIssue({ code: "custom" });
      return z.NEVER;
    }
  })
  .pipe(workFilter);

// 保存するフィルターの本文。名前の決まりは domain が見る。
export const saveFilterBody = z.strictObject({
  name: z.string(),
  filter: workFilter,
});

// 保存したフィルターを変える本文。省いたものは変えない。両方を省いた本文は断る。
export const changeSavedFilterBody = saveFilterBody
  .partial()
  .refine(({ name, filter }) => name !== undefined || filter !== undefined);
