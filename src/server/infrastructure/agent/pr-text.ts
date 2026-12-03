import { z } from "zod";

import type { PrTextFormat } from "@/server/application/ports/pr-text";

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
