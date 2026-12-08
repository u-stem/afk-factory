import { z } from "zod";

import type {
  PrTextFormat,
  SetupPrTextFormat,
} from "@/server/application/ports/pr-text";
import { SETUP_PR_LIMITS } from "@/server/domain/setup-pr";

// エージェントの出力なので、形は JSON Schema に頼らず、ここで確かめる。空の題では PR を作れない。
const prTextSchema = z.object({
  title: z.string().trim().min(1),
  body: z.string(),
});

/**
 * PR の題と本文の形。`--json-schema` に渡す文字列と、結果の読み方を組にする。
 */
export const PR_TEXT_FORMAT: PrTextFormat = {
  jsonSchema: JSON.stringify({
    type: "object",
    properties: { title: { type: "string" }, body: { type: "string" } },
    required: ["title", "body"],
  }),
  parse(value) {
    const parsed = prTextSchema.safeParse(value);
    return parsed.success ? parsed.data : undefined;
  },
};

// 長さの上限(`SETUP_PR_LIMITS`)を超えた答えは、決まった形でないものとして扱う。PR の本文が、GitHub の上限を超えないようにするため。
const setupPrTextSchema = z.object({
  title: z.string().trim().min(1).max(SETUP_PR_LIMITS.title),
  body: z.string().max(SETUP_PR_LIMITS.body),
  reviewPoints: z
    .array(z.string().max(SETUP_PR_LIMITS.point))
    .max(SETUP_PR_LIMITS.reviewPoints),
  excluded: z
    .array(
      z.object({
        run: z.string().max(SETUP_PR_LIMITS.run),
        reason: z.string().max(SETUP_PR_LIMITS.reason),
      }),
    )
    .max(SETUP_PR_LIMITS.excluded),
});

/**
 * 初期設定の項目の PR の文の形。題と本文に、判断が要る点と、入れなかったコマンドを足す。
 */
export const SETUP_PR_TEXT_FORMAT: SetupPrTextFormat = {
  jsonSchema: JSON.stringify({
    type: "object",
    properties: {
      title: { type: "string", maxLength: SETUP_PR_LIMITS.title },
      body: { type: "string", maxLength: SETUP_PR_LIMITS.body },
      reviewPoints: {
        type: "array",
        maxItems: SETUP_PR_LIMITS.reviewPoints,
        items: { type: "string", maxLength: SETUP_PR_LIMITS.point },
      },
      excluded: {
        type: "array",
        maxItems: SETUP_PR_LIMITS.excluded,
        items: {
          type: "object",
          properties: {
            run: { type: "string", maxLength: SETUP_PR_LIMITS.run },
            reason: { type: "string", maxLength: SETUP_PR_LIMITS.reason },
          },
          required: ["run", "reason"],
        },
      },
    },
    required: ["title", "body", "reviewPoints", "excluded"],
  }),
  parse(value) {
    const parsed = setupPrTextSchema.safeParse(value);
    return parsed.success ? parsed.data : undefined;
  },
};
