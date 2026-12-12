import { z } from "zod";

import type { InlineFinding } from "@/server/domain/review-post";

// 行のコメントの控えの JSON。形が違う値は、控えを持たないものとして読む。
const inlineFindingsSchema = z.array(
  z.object({
    index: z.number().int().nonnegative(),
    path: z.string().min(1),
    line: z.number().int().positive(),
  }),
);

/**
 * 控えの列(`pull_request_review_posts.inline_findings`)の値を読む。
 *
 * @param raw DB から読んだ文字列。
 * @returns 控え。NULL と、JSON として読めない値と、形が違う値は、控えがないことを表す null。空の配列は、行のコメントを渡さなかったことを表す。
 */
export function toInlineFindings(
  raw: string | null,
): readonly InlineFinding[] | null {
  if (raw === null) return null;
  try {
    const parsed = inlineFindingsSchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

/**
 * 控えを、列の値にする。
 *
 * @param inline 渡した行のコメントの控え。省けば、控えを持たない。
 * @returns 列の値。控えを持たなければ NULL。行のコメントを渡さなかったときは、空の配列の JSON。
 */
export function fromInlineFindings(
  inline: readonly InlineFinding[] | undefined,
): string | null {
  return inline === undefined ? null : JSON.stringify(inline);
}
