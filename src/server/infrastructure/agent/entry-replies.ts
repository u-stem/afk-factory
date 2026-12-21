import { z } from "zod";

import type { EntryRepliesFormat } from "@/server/application/ports/entry-replies";
import {
  CHANGE_REQUEST_REPLY_KINDS,
  REPLIES_TOTAL_MAX_LENGTH,
  REPLY_BODY_MAX_LENGTH,
} from "@/server/domain/change-request";
import { toAgentJsonSchema } from "@/server/infrastructure/agent-json-schema";

// 依頼の中身1件への答えの、頼む形。長さの上限は、頼む形に書く。
const replyAsked = z.object({
  entry: z.int().min(1),
  kind: z.enum(CHANGE_REQUEST_REPLY_KINDS),
  body: z.string().max(REPLY_BODY_MAX_LENGTH),
});

// 答えの、頼む形。`--json-schema` は、この形から作る。
const repliesAsked = z.object({ replies: z.array(replyAsked) });

// 更新した PR の本文の、頼む形。
const prBodyAsked = z.object({ prBody: z.string() });

// 後の修正で解けた PR 前の指摘の、頼む形。答えと本文のどちらの形にも、省いてよい欄として足す。
const resolvedFindingAsked = z.object({
  finding: z.int().min(1),
  commit: z.string(),
});
const resolvedFindingsAsked = z.array(resolvedFindingAsked).optional();

// 解けた指摘は、1件ずつ読む。形に沿わない1件で、ほかの答えまで捨てないため。番号とコミットが正しいかは、公開の側が確かめる。
const resolvedFindingsSchema = z.object({
  resolvedFindings: z.array(z.unknown()),
});

// エージェントの出力を読む形。形は JSON Schema に頼らず、ここで確かめる。
// 長さの上限を超えた答えは、決まった形でないものとして扱う。
// 本文は、前後の空白を除き、空でなければならない。頼む形より意図して厳しい。上限は、除いた後の長さで照らす。
const repliesSchema = repliesAsked.extend({
  // 配列は読む側で作り直す。要素の変更は、`replyAsked` から届く。配列そのものの上限を頼む形に足したら、ここにも足す。
  replies: z.array(
    replyAsked.extend({
      body: z.string().trim().min(1).pipe(replyAsked.shape.body),
    }),
  ),
});

// 更新した本文は、答えとは別に読む。形に沿わない本文で、答えまで捨てないため。
// 長さの上限は、ここでは掛けない。上限を超えた本文を理由つきで見送るのは、公開の側(`publishRevision`)である。
// 前の空白は、本文の字下げかもしれないので残す。末尾の空白だけを除き、空白だけの本文は、本文なしとして扱う。
// 空白だけの本文を断るのは、頼む形より意図して厳しい。
const prBodySchema = prBodyAsked.extend({
  prBody: z
    .string()
    .transform((text) => text.trimEnd())
    .pipe(z.string().min(1)),
});

/**
 * 依頼の中身ごとの答えの形。`--json-schema` に渡す文字列と、結果の読み方を組にする。
 *
 * 答えと並べて、省いてよい `prBody`(更新した PR の本文)も受ける。
 */
export const ENTRY_REPLIES_FORMAT: EntryRepliesFormat = {
  jsonSchema: toAgentJsonSchema(
    repliesAsked.extend({
      prBody: prBodyAsked.shape.prBody.optional(),
      resolvedFindings: resolvedFindingsAsked,
    }),
  ),
  prBodyJsonSchema: toAgentJsonSchema(
    prBodyAsked.extend({ resolvedFindings: resolvedFindingsAsked }),
  ),
  parseResolvedFindings(value) {
    const parsed = resolvedFindingsSchema.safeParse(value);
    if (!parsed.success) return [];
    return parsed.data.resolvedFindings.flatMap((item) => {
      const one = resolvedFindingAsked.safeParse(item);
      return one.success ? [one.data] : [];
    });
  },
  parsePrBody(value) {
    const parsed = prBodySchema.safeParse(value);
    return parsed.success ? parsed.data.prBody : undefined;
  },
  parse(value, entryCount) {
    const parsed = repliesSchema.safeParse(value);
    if (!parsed.success) return undefined;
    const sorted = parsed.data.replies.toSorted(
      (left, right) => left.entry - right.entry,
    );
    // 番号が 1 から数えて、1つも欠けず、重ならなければ、並べた番号は 1..n と同じになる。
    const exact =
      sorted.length === entryCount &&
      sorted.every((reply, index) => reply.entry === index + 1);
    // 中身が多いと、1件ずつは上限に収まっても、全体が大きくなる。合計にも上限を置く。
    const total = sorted.reduce((sum, reply) => sum + reply.body.length, 0);
    return exact && total <= REPLIES_TOTAL_MAX_LENGTH ? sorted : undefined;
  },
};
