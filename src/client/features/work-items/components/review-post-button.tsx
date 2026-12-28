import { NoticeActionButton } from "@/client/features/work-items/components/notice-action-button";
import { useRequestReviewPostAction } from "@/client/features/work-items/hooks/use-item-action";
import { REVIEW_POST_ASK_LABEL } from "@/shared/review-post-text";

/**
 * 結果のタブの「投稿」の行の、「GitHub に投稿する」ボタン。投稿していないレビューを、あとから GitHub に書くよう頼む。
 *
 * 書くのは、サーバーの見張りで、ふつうの投稿と同じ関所を通る。押した結果は、投稿の行の文が替わり、ボタンが消えることで伝わる。
 * 見た目と動きは、詳細の知らせの枠のボタンと同じ(`NoticeActionButton`)である。
 * 出すかどうかは、サーバーが決める(`reviewPost.requestable`)。この部品は、出すと決まった後の見た目だけを持つ。
 *
 * @param props `itemId` はタスクの ID。`runId` は、人が読んでいる結果の実行の ID。
 */
export function ReviewPostButton({
  itemId,
  runId,
}: {
  itemId: string;
  runId: string;
}) {
  const ask = useRequestReviewPostAction(itemId, runId);
  return (
    <NoticeActionButton control={ask} present pendingText="送信中">
      {REVIEW_POST_ASK_LABEL}
    </NoticeActionButton>
  );
}
