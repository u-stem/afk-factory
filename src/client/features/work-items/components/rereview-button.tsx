import { NoticeActionButton } from "@/client/features/work-items/components/notice-action-button";
import { useRequestRereviewAction } from "@/client/features/work-items/hooks/use-item-action";
import { REREVIEW_ASK_LABEL } from "@/shared/review-handoff-text";

/**
 * 詳細の知らせの帯の、「もう一度レビューする」ボタン。省いて完了にした再レビューを1回始める。
 *
 * 押した結果は、帯の文が再レビューの待ちに替わり、ボタンが消えることで伝わる。
 * 見た目と動きは、ほかの知らせの枠のボタンと同じ(`NoticeActionButton`)である。
 * 出すかどうかは、サーバーが決める(`rereviewRequestable`)。この部品は、出すと決まった後の見た目だけを持つ。
 */
export function RereviewButton({ itemId }: { itemId: string }) {
  const ask = useRequestRereviewAction(itemId);
  return (
    <NoticeActionButton control={ask} present pendingText="送信中">
      {REREVIEW_ASK_LABEL}
    </NoticeActionButton>
  );
}
