import { and, eq, isNull } from "drizzle-orm";

import type { ReplyIgnoreReason } from "@/server/domain/review-reply";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import { pullRequestReviewReplies } from "@/server/infrastructure/db/schema";

// 値は domain が決める(`ReplyIgnoreReason`)。
const COUNTED = "counted";
const IGNORED = "ignored";
const SUPERSEDED: ReplyIgnoreReason = "superseded";

/**
 * PR の、再レビューにまだ結んでいない、数えた返信を、数えなかったことにする。
 *
 * ラベルの付け直しなど、返信以外のきっかけで次のレビューが決まったときに呼ぶ。
 * 数えた返信が、受け取り待ちのまま残ると、後の返信の再レビューに、古い返信が混ざるため。
 * 数えなかった返信は、本文と書いた人と場所を持たない。それに合わせて、これらを消す。
 * 書き込むときと同じトランザクションの中で呼ぶ。
 *
 * @param tx トランザクション。
 * @param pullRequestId PR の ID(GraphQL のノードの ID)。
 */
export function supersedeReviewReplies(
  tx: Pick<AppDatabase, "update">,
  pullRequestId: string,
): void {
  tx.update(pullRequestReviewReplies)
    .set({
      disposition: IGNORED,
      reason: SUPERSEDED,
      authorLogin: null,
      body: null,
      path: null,
      line: null,
    })
    .where(
      and(
        eq(pullRequestReviewReplies.pullRequestId, pullRequestId),
        eq(pullRequestReviewReplies.disposition, COUNTED),
        isNull(pullRequestReviewReplies.reviewId),
      ),
    )
    .run();
}
