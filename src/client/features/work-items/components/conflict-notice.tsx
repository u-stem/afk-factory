import { GitMergeConflictIcon } from "lucide-react";

import { ItemNotice } from "@/client/features/work-items/components/item-notice";
import { NoticeActionButton } from "@/client/features/work-items/components/notice-action-button";
import { useResolveConflictAction } from "@/client/features/work-items/hooks/use-item-action";
import {
  PULL_REQUEST_CONFLICT_ASK_LABEL,
  type PullRequestConflictNotice,
} from "@/shared/pull-request-conflict-text";

/**
 * タスクの詳細の、PR の衝突の知らせ。「状況」のタブの、GitHub のコメントの受け取りの知らせの下に置く。
 *
 * 題に衝突していることを、下の行にマージできないことと、直し方を出す。
 * 頼めるタスク(`available`)には、説明の下に「衝突の解消を依頼」を置く。
 * 頼めないタスク(`manual`。初期設定のタスクと、ファクトリーでは解消できない衝突)は、ボタンを置かない。直すのは、GitHub か手元である。
 * 頼んである間と、確認待ちでないときと、衝突していないとき(`notice` が undefined)は、枠を出さない。
 * アイコンは、マージの衝突を表すものにする。色では分けない。
 * 枠の見た目と動きは、ほかの知らせと同じ(`ItemNotice`)。
 * 読み上げの領域(`aria-live`)にはしない。衝突したことは、人の出番の通知でも知らせるため。
 *
 * @param props `itemId` は、頼むタスクの ID。`notice` は、出す知らせ。
 */
export function ConflictNotice({
  itemId,
  notice,
}: {
  itemId: string;
  notice: PullRequestConflictNotice | undefined;
}) {
  const ask = useResolveConflictAction(itemId);
  return (
    <ItemNotice
      label="PR の衝突"
      notice={
        notice === undefined
          ? undefined
          : {
              icon: GitMergeConflictIcon,
              title: notice.title,
              detail: notice.detail,
              ...(notice.resolution === "available"
                ? {
                    action: (present: boolean) => (
                      <NoticeActionButton
                        control={ask}
                        present={present}
                        pendingText="依頼中"
                      >
                        {PULL_REQUEST_CONFLICT_ASK_LABEL}
                      </NoticeActionButton>
                    ),
                  }
                : {}),
            }
      }
    />
  );
}
