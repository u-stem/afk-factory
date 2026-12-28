import { z } from "zod";

import type { PatternRoutingFormat } from "@/server/application/ports/pattern-routing-format";
import { PATTERN_ROUTING_LIMITS } from "@/server/domain/pattern-routing";
import { oneLine } from "@/server/domain/report-text";
import { stripInvisibleCharacters } from "@/server/domain/untrusted-text";
import { toAgentJsonSchema } from "@/server/infrastructure/agent-json-schema";

// 答えの枠。余計な項目を断ることを、頼む形と読む形で同じにするため、理由の schema だけを受ける。
function answerOf(reason: z.ZodType<string>) {
  return z.strictObject({
    openDecisions: z.boolean(),
    unclearDoneCondition: z.boolean(),
    largeChange: z.boolean(),
    hardToUndo: z.boolean(),
    defectReport: z.boolean(),
    reason,
  });
}

// エージェントに頼む答えの形。`--json-schema` は、この形から作る。
const patternRoutingAsked = answerOf(
  z.string().max(PATTERN_ROUTING_LIMITS.reasonLength),
);

// エージェントの出力を読む形。形は JSON Schema に頼らず、ここで確かめる。
// 理由は長さで断らない。所見が本体で、理由は添えるだけなので、長すぎる理由は、整えた後に上限で切る。
const patternRoutingSchema = answerOf(z.string());

/**
 * タスクの文から、パターンを選ぶ4つの所見と、不具合の報告かと、理由を答えさせる形。`--json-schema` に渡す文字列と、結果の読み方を組にする。
 *
 * 理由は、見えない文字と制御文字を除き、1行にして、上限で切る。整えた後に空になれば、理由なしにする。
 */
export const PATTERN_ROUTING_FORMAT: PatternRoutingFormat = {
  jsonSchema: toAgentJsonSchema(patternRoutingAsked),
  parse(value) {
    const parsed = patternRoutingSchema.safeParse(value);
    if (!parsed.success) return undefined;
    const { defectReport, reason, ...findings } = parsed.data;
    const line = oneLine(
      stripInvisibleCharacters(reason),
      PATTERN_ROUTING_LIMITS.reasonLength,
      { truncated: false },
    );
    return {
      findings,
      defectReport,
      reason: line === "" ? null : line,
    };
  },
};
