import { z } from "zod";

import type { RequirementsFormat } from "@/server/application/ports/requirements-format";
import {
  readRequirements,
  type Requirements,
} from "@/server/domain/requirements";

// エージェントの出力の形。長さと件数は、ここでは見ない。domain が上限と照らし、超えていれば受け取らない(`readRequirements`)。
// 並びの欄は、省かれたら空とみなす。要約は、なくてはならない。受け入れ条件が空かは、domain が見る。
const draftSchema = z.object({
  summary: z.string(),
  acceptanceCriteria: z.array(z.string()).default([]),
  outOfScope: z.array(z.string()).default([]),
  openQuestions: z.array(z.string()).default([]),
});

/**
 * 要件の形。`--json-schema` に渡す文字列と、結果の読み方を組にする。
 *
 * 長さと件数の上限は、JSON Schema には書かない。上限は、頼む文(`requirementsReportPrompt`)で伝える。
 * 上限を超えた答えは、受け取らず、頼み直す。超えた欄と上限は、頼み直す文で伝える。
 */
export const REQUIREMENTS_FORMAT: RequirementsFormat = {
  jsonSchema: JSON.stringify({
    type: "object",
    properties: {
      summary: { type: "string" },
      acceptanceCriteria: { type: "array", items: { type: "string" } },
      outOfScope: { type: "array", items: { type: "string" } },
      openQuestions: { type: "array", items: { type: "string" } },
    },
    required: ["summary", "acceptanceCriteria", "outOfScope", "openQuestions"],
  }),
  parse(value) {
    const parsed = draftSchema.safeParse(value);
    return parsed.success ? readRequirements(parsed.data) : { kind: "invalid" };
  },
};

// 保存した要件の形。上限は見ない。後で上限を変えても、古い要件を読めるようにするため。
const storedSchema = z.object({
  summary: z.string(),
  acceptanceCriteria: z.array(z.string()),
  outOfScope: z.array(z.string()),
  openQuestions: z.array(z.string()),
});

/**
 * 保存した要件の文字列を、要件に読み戻す。
 *
 * @param text `run_requirements.requirements` の値。
 * @returns 要件。JSON でないか、形が合わなければ undefined。
 */
export function parseStoredRequirements(
  text: string,
): Requirements | undefined {
  try {
    const parsed = storedSchema.safeParse(JSON.parse(text));
    return parsed.success ? parsed.data : undefined;
  } catch {
    return undefined;
  }
}

/**
 * 要件を、保存する文字列にする。
 *
 * @param requirements 保存する要件。
 */
export function stringifyRequirements(requirements: Requirements): string {
  return JSON.stringify({
    summary: requirements.summary,
    acceptanceCriteria: requirements.acceptanceCriteria,
    outOfScope: requirements.outOfScope,
    openQuestions: requirements.openQuestions,
  });
}
