import { CircleDotIcon } from "lucide-react";

import { IssueLeftoverActions } from "@/client/features/work-items/components/issue-leftover-actions";
import { IssueOmissions } from "@/client/features/work-items/components/issue-omissions";
import { ItemNotice } from "@/client/features/work-items/components/item-notice";
import { NoticeActionButton } from "@/client/features/work-items/components/notice-action-button";
import type { ActionControl } from "@/client/features/work-items/hooks/use-item-action";
import { leftoverNoticeOf } from "@/client/features/work-items/lib/issue-leftover";
import type { IssueLeftover } from "@/shared/api-types";

/**
 * 作業項目の詳細の、マージの後に残った元の Issue の知らせ。「状況」のタブの、元の Issue の変更の知らせと同じ所に置く。
 *
 * 題に Issue の状態を、下の行に選ぶと何が起きるかを、その下に PR に入れなかった部分を出す。
 * 操作は「GitHub で開く」「閉じる」「残す」である。読んでから選ぶ順に並べる。
 * 閉じている途中は「閉じる」と「残す」を、PR と違うリポジトリの Issue には「閉じる」を置かない(`leftoverNoticeOf`)。
 * 知らせるものがないとき(`leftover` が null)は、枠を出さない。
 * アイコンは、開いた Issue を表すものにする。色では分けない。
 * 枠の見た目と動きは、ほかの知らせと同じ(`ItemNotice`)。
 * 読み上げの領域(`aria-live`)にはしない。人の出番ではないため。
 *
 * @param props `leftover` は、詳細の応答の知らせ。`issueUrl` は、元の Issue の URL。`close` と `keep` は、選ぶ操作。
 */
export function IssueLeftoverNotice({
  leftover,
  issueUrl,
  close,
  keep,
}: {
  leftover: IssueLeftover | null;
  issueUrl: string;
  close: ActionControl;
  keep: ActionControl;
}) {
  if (leftover === null) {
    return <ItemNotice label="残った元の Issue" notice={undefined} />;
  }
  const shown = leftoverNoticeOf(leftover);
  return (
    <ItemNotice
      label="残った元の Issue"
      notice={{
        icon: CircleDotIcon,
        title: shown.title,
        detail: shown.detail,
        body: (
          <IssueOmissions
            omissions={leftover.omissions}
            pullRequestUrl={leftover.pullRequestUrl}
          />
        ),
        action: (present) => (
          <IssueLeftoverActions
            notice={shown}
            issueUrl={issueUrl}
            closeButton={
              <NoticeActionButton
                control={close}
                present={present}
                pendingText="頼み中"
              >
                閉じる
              </NoticeActionButton>
            }
            keepButton={
              <NoticeActionButton
                control={keep}
                present={present}
                pendingText="保存中"
              >
                残す
              </NoticeActionButton>
            }
          />
        ),
      }}
    />
  );
}
