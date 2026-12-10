import { CirclePauseIcon, Clock3Icon, type LucideIcon } from "lucide-react";

import { ItemNotice } from "@/client/features/work-items/components/item-notice";
import type { CommentIntakeNotice } from "@/shared/request-entry-text";

// 知らせの重さは、アイコンで伝える。色では分けない。
// 待っている知らせの時計は、ファクトリーの知らせの「待つ」(`waiting`)と同じアイコンにする。
const KIND_ICONS = {
  paused: CirclePauseIcon,
  waiting: Clock3Icon,
} as const satisfies Record<CommentIntakeNotice["kind"], LucideIcon>;

/**
 * 作業項目の詳細の、GitHub のコメントの受け取りの知らせ。「実行」のタブの、知らせの帯の下に置く。
 *
 * 止めているときは、題に何が止まっているかを、下の行に止めた訳と戻し方を出す。操作は置かない。戻すのは、上の帯の「修正依頼・質問」である。
 * 問い合わせの回数の上限で待っているときは、題に待っていることを、下の行に待つ訳と再開の時刻を出す。人は何もしなくてよいので、アイコンを時計にする。
 * 受け取っているとき(`notice` が undefined)は、枠を出さない。
 * 枠の見た目と動きは、ほかの知らせと同じ(`ItemNotice`)。
 * 読み上げの領域(`aria-live`)にはしない。止まったことは、人の出番の通知でも知らせるため。待っているのは、人の出番ではない。
 */
export function IntakeNotice({
  notice,
}: {
  notice: CommentIntakeNotice | undefined;
}) {
  return (
    <ItemNotice
      label="GitHub のコメントの受け取り"
      notice={
        notice === undefined
          ? undefined
          : {
              icon: KIND_ICONS[notice.kind],
              title: notice.title,
              detail: notice.detail,
            }
      }
    />
  );
}
