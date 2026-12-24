import { z } from "zod";

import type { DesignRefutationFormat } from "@/server/application/ports/design-refutation-format";
import {
  type DecidedObjection,
  type DroppedObjection,
  OBJECTION_ANSWERS,
  OBJECTION_DROP_REASONS,
  OBJECTION_LABELS,
  OBJECTION_SUBJECTS,
  type ObjectionDraft,
} from "@/server/domain/design-refutation";
import { toAgentJsonSchema } from "@/server/infrastructure/agent-json-schema";
import { DESIGN_ASKED } from "@/server/infrastructure/design-format";

const headShape = {
  label: z.enum(OBJECTION_LABELS),
  about: z.enum(OBJECTION_SUBJECTS),
  title: z.string(),
  body: z.string(),
};

// 反証役に頼む答えの形。長さと件数の上限は、頼む文で伝える。
const objectionsAsked = z.object({
  objections: z.array(
    z.object({ ...headShape, evidence: z.array(z.string()) }),
  ),
});

// 設計のエージェントに頼む答えの形。`design` は、1つも直さなかったときだけ null である。
const answersAsked = z.object({
  answers: z.array(
    z.object({
      number: z.number(),
      status: z.enum(OBJECTION_ANSWERS),
      reason: z.string(),
    }),
  ),
  design: DESIGN_ASKED.nullable(),
});

// 設計は、ここでは形を見ない。設計を読む形(`DesignFormat`)が、上限と決まりまで確かめ、受け取らない理由を返すため。
const answersRead = answersAsked.extend({
  design: z.unknown().default(null),
});

/** 反証の形。反論と、その答えの、`--json-schema` に渡す文字列と、結果の読み方を持つ。 */
export const DESIGN_REFUTATION_FORMAT: DesignRefutationFormat = {
  objections: {
    jsonSchema: toAgentJsonSchema(objectionsAsked),
    parse(value): readonly ObjectionDraft[] | undefined {
      const parsed = objectionsAsked.safeParse(value);
      return parsed.success ? parsed.data.objections : undefined;
    },
  },
  answers: {
    jsonSchema: toAgentJsonSchema(answersAsked),
    parse(value) {
      const parsed = answersRead.safeParse(value);
      return parsed.success ? parsed.data : undefined;
    },
  },
};

const evidenceSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("code"),
    path: z.string(),
    line: z.number().nullable(),
  }),
  z.object({ kind: z.literal("criterion"), number: z.number() }),
  z.object({ kind: z.literal("constraint"), number: z.number() }),
]);

const storedObjections = z.array(
  z.object({
    ...headShape,
    evidence: z.array(evidenceSchema),
    answer: z
      .object({ status: z.enum(OBJECTION_ANSWERS), reason: z.string() })
      .nullable(),
  }),
);

const storedDropped = z.array(
  z.object({
    label: z.enum(OBJECTION_LABELS),
    title: z.string(),
    reason: z.enum(OBJECTION_DROP_REASONS),
  }),
);

function parseWith<T>(schema: z.ZodType<T>, text: string | null) {
  if (text === null) return undefined;
  try {
    return schema.safeParse(JSON.parse(text)).data;
  } catch {
    return undefined;
  }
}

/**
 * 保存した反論の文字列を読み戻す。
 *
 * @param text `run_design_refutations.objections` の値。
 * @returns 反論と答え。値がないか、形が合わなければ undefined。
 */
export function parseStoredObjections(
  text: string | null,
): readonly DecidedObjection[] | undefined {
  return parseWith(storedObjections, text);
}

/**
 * 保存した、除いた反論の文字列を読み戻す。
 *
 * @param text `run_design_refutations.dropped` の値。
 * @returns 除いた反論。値がないか、形が合わなければ undefined。
 */
export function parseStoredDropped(
  text: string | null,
): readonly DroppedObjection[] | undefined {
  return parseWith(storedDropped, text);
}
