import { z } from "zod";

import type { ReviewCoordinationFormat } from "@/server/application/ports/review-coordination-format";
import { REVIEW_ASPECTS } from "@/server/domain/review-aspect";
import type {
  DroppedFinding,
  MergedFindings,
} from "@/server/domain/review-coordination";
import { toAgentJsonSchema } from "@/server/infrastructure/agent-json-schema";
import { storedFindingSchema } from "@/server/infrastructure/review-report";

const aspectSchema = z.enum(REVIEW_ASPECTS);

// まとめ役に頼む答えの形。
const asked = z.object({
  summary: z.string(),
  merged: z.array(
    z.object({
      keep: z.int(),
      duplicates: z.array(z.int()),
      aspect: aspectSchema,
    }),
  ),
  dropped: z.array(
    z.object({
      number: z.int(),
      reason: z.string(),
      path: z.string().nullable(),
      line: z.int().nullable(),
    }),
  ),
});

// 読む形。頼む形より、意図して緩い。決まった語でない観点と、読めない場所のために、答えの全体を断らない。
const read = asked.extend({
  merged: z
    .array(
      asked.shape.merged.element.extend({
        aspect: aspectSchema.nullable().catch(null),
      }),
    )
    .default([]),
  dropped: z
    .array(
      asked.shape.dropped.element.extend({
        path: z.string().nullable().catch(null),
        line: z.number().nullable().catch(null),
      }),
    )
    .default([]),
});

/** まとめ役の答えの形。`--json-schema` に渡す文字列と、結果の読み方を組にする。 */
export const REVIEW_COORDINATION_FORMAT: ReviewCoordinationFormat = {
  jsonSchema: toAgentJsonSchema(asked),
  parse(value) {
    const parsed = read.safeParse(value);
    return parsed.success ? parsed.data : undefined;
  },
};

const storedDropped = z.array(
  z.object({
    finding: storedFindingSchema,
    reason: z.string(),
    path: z.string(),
    line: z.number(),
  }),
);

const storedMerged = z.array(
  z.object({
    kept: storedFindingSchema,
    duplicates: z.array(storedFindingSchema),
  }),
);

function parseStored<T>(
  schema: z.ZodType<T>,
  text: string | null,
): T | undefined {
  if (text === null) return undefined;
  try {
    return schema.safeParse(JSON.parse(text)).data;
  } catch {
    return undefined;
  }
}

/**
 * 保存した、まとめ役が落とした指摘を読み戻す。
 *
 * @param text `pre_pr_review_coordinations.dropped` の値。
 * @returns 落とした指摘。値がないか、形が合わなければ undefined。
 */
export function parseStoredDroppedFindings(
  text: string | null,
): readonly DroppedFinding[] | undefined {
  return parseStored(storedDropped, text);
}

/**
 * 保存した、まとめ役がまとめた組を読み戻す。
 *
 * @param text `pre_pr_review_coordinations.merged` の値。
 * @returns まとめた組。値がないか、形が合わなければ undefined。
 */
export function parseStoredMergedFindings(
  text: string | null,
): readonly MergedFindings[] | undefined {
  return parseStored(storedMerged, text);
}
