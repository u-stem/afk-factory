import { z } from "zod";

import type { ClaimJudgeFormat } from "@/server/application/ports/claim-judge-format";
import {
  CLAIM_JUDGE_LIMITS,
  CLAIM_VERDICTS,
} from "@/server/domain/pr-claim-check";
import { toAgentJsonSchema } from "@/server/infrastructure/agent-json-schema";

// エージェントに頼む答えの形。`--json-schema` は、この形から作る。
// 件数と長さの上限は、頼む形に書く。上限を超える答えは、決まった形でないものとして扱う。
// 引用が本文にあるかと、空の文は、頼む形では見ない。読む側(`judgedClaims`)が、本文と照らして落とす。
const claimJudgeAsked = z.strictObject({
  claims: z
    .array(
      z.strictObject({
        quote: z.string().max(CLAIM_JUDGE_LIMITS.quote),
        verdict: z.enum(CLAIM_VERDICTS),
        reason: z.string().max(CLAIM_JUDGE_LIMITS.reason),
      }),
    )
    .max(CLAIM_JUDGE_LIMITS.claims),
});

/**
 * PR の本文の主張の判定の形。`--json-schema` に渡す文字列と、結果の読み方を組にする。
 */
export const CLAIM_JUDGE_FORMAT: ClaimJudgeFormat = {
  jsonSchema: toAgentJsonSchema(claimJudgeAsked),
  parse(value) {
    const parsed = claimJudgeAsked.safeParse(value);
    return parsed.success ? parsed.data.claims : undefined;
  },
};
