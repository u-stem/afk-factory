import { z } from "zod";

import type { EntryRepliesFormat } from "@/server/application/ports/entry-replies";
import {
  CHANGE_REQUEST_REPLY_KINDS,
  REPLIES_TOTAL_MAX_LENGTH,
  REPLY_BODY_MAX_LENGTH,
} from "@/server/domain/change-request";

// エージェントの出力なので、形は JSON Schema に頼らず、ここで確かめる。
// 長さの上限を超えた答えは、決まった形でないものとして扱う。
const repliesSchema = z.object({
  replies: z.array(
    z.object({
      entry: z.int().min(1),
      kind: z.enum(CHANGE_REQUEST_REPLY_KINDS),
      body: z.string().trim().min(1).max(REPLY_BODY_MAX_LENGTH),
    }),
  ),
});

// 更新した本文は、答えとは別に読む。形に沿わない本文で、答えまで捨てないため。
// 長さの上限は、ここでは掛けない。上限を超えた本文を理由つきで見送るのは、公開の側(`publishRevision`)である。
// 前の空白は、本文の字下げかもしれないので残す。末尾の空白だけを除き、空白だけの本文は、本文なしとして扱う。
const prBodySchema = z.object({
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
  jsonSchema: JSON.stringify({
    type: "object",
    properties: {
      replies: {
        type: "array",
        items: {
          type: "object",
          properties: {
            entry: { type: "integer", minimum: 1 },
            kind: { type: "string", enum: [...CHANGE_REQUEST_REPLY_KINDS] },
            body: { type: "string", maxLength: REPLY_BODY_MAX_LENGTH },
          },
          required: ["entry", "kind", "body"],
        },
      },
      prBody: { type: "string" },
    },
    required: ["replies"],
  }),
  prBodyJsonSchema: JSON.stringify({
    type: "object",
    properties: { prBody: { type: "string" } },
    required: ["prBody"],
  }),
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
