import { and, eq, isNull } from "drizzle-orm";

import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import { pullRequestReviewReplies } from "@/server/infrastructure/db/schema";

// 数えた返信の扱い。値は `pull_request_review_replies.disposition` の説明にある。
const COUNTED = "counted";

/**
 * PR の、再レビューにまだ結んでいない、数えた返信の記録を、消す。
 *
 * ラベルの付け直しなど、返信以外のきっかけで次のレビューが決まったときに呼ぶ。
 * 数えた返信が、受け取り待ちのまま残ると、後の返信の再レビューに、古い返信が混ざるため。
 * 消した返信は、見ていない返信に戻る。次に返信を読む回で、もう一度、数えるかを決める。
 * 付け直しのレビューは返信を読まないので、付け直しの前に書かれた返信が、その後の再レビューを1回始めうる。
 * 書き込むときと同じトランザクションの中で呼ぶ。
 *
 * @param tx トランザクション。
 * @param pullRequestId PR の ID(GraphQL のノードの ID)。
 */
export function dropUntiedReviewReplies(
  tx: Pick<AppDatabase, "delete">,
  pullRequestId: string,
): void {
  tx.delete(pullRequestReviewReplies)
    .where(
      and(
        eq(pullRequestReviewReplies.pullRequestId, pullRequestId),
        eq(pullRequestReviewReplies.disposition, COUNTED),
        isNull(pullRequestReviewReplies.reviewId),
      ),
    )
    .run();
}
