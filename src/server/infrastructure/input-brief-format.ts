import { z } from "zod";

import type { InputBriefFormat } from "@/server/application/ports/input-brief-format";
import {
  BRIEF_KINDS,
  BRIEF_SIZES as SIZES,
  type InputBrief,
} from "@/server/domain/input-brief";
import { toAgentJsonSchema } from "@/server/infrastructure/agent-json-schema";
import { ASKED_QUESTION } from "@/server/infrastructure/asked-question-format";

// 頼む形と、保存する形は同じである。
const brief = z.strictObject({
  kind: z.enum(BRIEF_KINDS),
  headline: z.string().max(SIZES.headline),
  facts: z.array(z.string().max(SIZES.fact)).max(SIZES.facts),
  questions: z.array(ASKED_QUESTION).max(SIZES.questions),
});

/** 入力待ちの要点の形。`--json-schema` に渡す文字列と、結果の読み方を組にする。 */
export const INPUT_BRIEF_FORMAT: InputBriefFormat = {
  jsonSchema: toAgentJsonSchema(brief),
  parse(value) {
    return brief.safeParse(value).data;
  },
};

/**
 * 保存した要点を読み戻す。
 *
 * @param text 列の値。
 * @returns 要点。まだないか、読み戻せなければ null。画面は、エージェントの文の全文を見せる。
 */
export function parseStoredBrief(text: string | null): InputBrief | null {
  try {
    return brief.safeParse(JSON.parse(text ?? "null")).data ?? null;
  } catch {
    return null;
  }
}
