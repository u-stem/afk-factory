import { z } from "zod";

import type {
  PrTextFormat,
  SetupPrTextFormat,
} from "@/server/application/ports/pr-text";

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

const setupPrTextSchema = prTextSchema.extend({
  reviewPoints: z.array(z.string()),
  excluded: z.array(z.object({ run: z.string(), reason: z.string() })),
});

/**
 * 初期設定の項目の PR の文の形。題と本文に、判断が要る点と、入れなかったコマンドを足す。
 */
export const SETUP_PR_TEXT_FORMAT: SetupPrTextFormat = {
  jsonSchema: JSON.stringify({
    type: "object",
    properties: {
      title: { type: "string" },
      body: { type: "string" },
      reviewPoints: { type: "array", items: { type: "string" } },
      excluded: {
        type: "array",
        items: {
          type: "object",
          properties: { run: { type: "string" }, reason: { type: "string" } },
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
