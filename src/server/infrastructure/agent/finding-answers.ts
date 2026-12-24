import { z } from "zod";

import type { FindingAnswersFormat } from "@/server/application/ports/finding-answers";
import {
  answerFits,
  PRE_PR_FINDING_ANSWERS,
  PRE_PR_FIX_REPLIES_TOTAL_MAX_LENGTH,
  PRE_PR_FIX_REPLY_MAX_LENGTH,
} from "@/server/domain/pre-pr-review-fix";
import { stripInvisibleCharacters } from "@/server/domain/untrusted-text";
import { toAgentJsonSchema } from "@/server/infrastructure/agent-json-schema";

// 指摘1件への答えの、頼む形。長さの上限は、頼む形に書く。
const answerAsked = z.object({
  finding: z.int().min(1),
  status: z.enum(PRE_PR_FINDING_ANSWERS),
  reply: z.string().max(PRE_PR_FIX_REPLY_MAX_LENGTH),
});

// 答えの、頼む形。`--json-schema` は、この形から作る。
const answersAsked = z.object({ answers: z.array(answerAsked) });

// エージェントの出力を読む形。形は JSON Schema に頼らず、ここで確かめる。
// 理由は、制御文字と見えない書式の文字を除き、前後の空白を除いた後に、空でなく、上限に収まることを求める。頼む形より意図して厳しい。
const answersSchema = answersAsked.extend({
  answers: z.array(
    answerAsked.extend({
      reply: z
        .string()
        .transform((text) => stripInvisibleCharacters(text).trim())
        .pipe(z.string().min(1).max(PRE_PR_FIX_REPLY_MAX_LENGTH)),
    }),
  ),
});

/**
 * PR 前のレビューの指摘ごとの答えの形。`--json-schema` に渡す文字列と、結果の読み方を組にする。
 *
 * 指摘の印と深さに合わない答え(質問でない指摘への `answered` など)は、形に沿わない答えとして断る(`answerFits`)。
 */
export const FINDING_ANSWERS_FORMAT: FindingAnswersFormat = {
  jsonSchema: toAgentJsonSchema(answersAsked),
  parse(value, findings) {
    const parsed = answersSchema.safeParse(value);
    if (!parsed.success) return undefined;
    const sorted = parsed.data.answers.toSorted(
      (left, right) => left.finding - right.finding,
    );
    // 番号が 1 から数えて、1つも欠けず、重ならなければ、並べた番号は 1..n と同じになる。
    const exact =
      sorted.length === findings.length &&
      sorted.every((answer, index) => answer.finding === index + 1);
    if (!exact) return undefined;
    // 指摘が多いと、1件ずつは上限に収まっても、全体が大きくなる。合計にも上限を置く。
    const total = sorted.reduce((sum, answer) => sum + answer.reply.length, 0);
    if (total > PRE_PR_FIX_REPLIES_TOTAL_MAX_LENGTH) return undefined;
    const fits = findings.every((finding, index) =>
      sorted
        .slice(index, index + 1)
        .every((answer) => answerFits(finding, answer.status)),
    );
    return fits ? sorted : undefined;
  },
};
