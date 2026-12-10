import { GitMergeConflictIcon } from "lucide-react";

import { ItemNotice } from "@/client/features/work-items/components/item-notice";
import type { PullRequestConflictNotice } from "@/shared/pull-request-conflict-text";

/**
 * 作業項目の詳細の、PR の衝突の知らせ。「実行」のタブの、GitHub のコメントの受け取りの知らせの下に置く。
 *
 * 題に衝突していることを、下の行にマージできないことと、直し方と、知らせが消える時を出す。操作は置かない。直すのは、GitHub か手元である。
 * 確認待ちでないときと、衝突していないとき(`notice` が undefined)は、枠を出さない。
 * アイコンは、マージの衝突を表すものにする。色では分けない。
 * 枠の見た目と動きは、ほかの知らせと同じ(`ItemNotice`)。
 * 読み上げの領域(`aria-live`)にはしない。衝突したことは、人の出番の通知でも知らせるため。
 */
export function ConflictNotice({
  notice,
}: {
  notice: PullRequestConflictNotice | undefined;
}) {
  return (
    <ItemNotice
      label="PR の衝突"
      notice={
        notice === undefined
          ? undefined
          : { icon: GitMergeConflictIcon, ...notice }
      }
    />
  );
}
