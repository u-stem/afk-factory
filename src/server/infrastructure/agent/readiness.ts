import { z } from "zod";

import type { ReadinessFormat } from "@/server/application/ports/readiness-format";
import { READINESS_LIMITS } from "@/server/domain/work-item-readiness";

// エージェントの出力なので、形は JSON Schema に頼らず、ここで確かめる。
// 余計な項目も、上限を超える数と長さも、空の文も、決まった形でないものとして扱う。やり直さない。
const readinessSchema = z.strictObject({
  missing: z
    .array(
      z.strictObject({
        text: z.string().trim().min(1).max(READINESS_LIMITS.text),
      }),
    )
    .max(READINESS_LIMITS.items),
});

/**
 * 作業項目の文の足りない点の形。`--json-schema` に渡す文字列と、結果の読み方を組にする。
 */
export const READINESS_FORMAT: ReadinessFormat = {
  jsonSchema: JSON.stringify({
    type: "object",
    properties: {
      missing: {
        type: "array",
        maxItems: READINESS_LIMITS.items,
        items: {
          type: "object",
          properties: {
            text: {
              type: "string",
              minLength: 1,
              maxLength: READINESS_LIMITS.text,
            },
          },
          required: ["text"],
          additionalProperties: false,
        },
      },
    },
    required: ["missing"],
    additionalProperties: false,
  }),
  parse(value) {
    const parsed = readinessSchema.safeParse(value);
    return parsed.success
      ? parsed.data.missing.map((entry) => entry.text)
      : undefined;
  },
};
