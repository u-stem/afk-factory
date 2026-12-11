import { z } from "zod";

import type { ReadinessFormat } from "@/server/application/ports/readiness-format";
import { stripInvisibleCharacters } from "@/server/domain/untrusted-text";
import { READINESS_LIMITS } from "@/server/domain/work-item-readiness";

// エージェントが書いた文を、画面と端末に出せる形にする。長さを測る前に行う。
// 制御文字と、見えない書式の文字(向きを変える文字、幅のない文字、タグ文字)を除くのは、読む人に見えない文を運ばせないため。
// 改行とタブは空白1つにして、1行にする。ほかの、エージェントが書いた文(`domain/investigation.ts`)と同じ除き方である。
function toOneLine(text: string): string {
  return stripInvisibleCharacters(text).replaceAll(/\s+/g, " ").trim();
}

// エージェントの出力なので、形は JSON Schema に頼らず、ここで確かめる。
// 余計な項目も、上限を超える数と長さも、空の文も、決まった形でないものとして扱う。やり直さない。
// 整えた後に空になる文(見えない文字だけの文)も、空の文と同じに扱い、答え全体を決まった形でないものにする。
const readinessSchema = z.strictObject({
  missing: z
    .array(
      z.strictObject({
        text: z
          .string()
          .transform(toOneLine)
          .pipe(z.string().min(1).max(READINESS_LIMITS.text)),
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
