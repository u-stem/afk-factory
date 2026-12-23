import { CircleDotIcon } from "lucide-react";

import { ExternalLink } from "@/client/components/external-link";
import { IssueOmissions } from "@/client/features/work-items/components/issue-omissions";
import { ItemNotice } from "@/client/features/work-items/components/item-notice";
import { NoticeActionButton } from "@/client/features/work-items/components/notice-action-button";
import type { ActionControl } from "@/client/features/work-items/hooks/use-item-action";
import { leftoverNoticeOf } from "@/client/features/work-items/lib/issue-leftover";
import type { IssueLeftover } from "@/shared/api-types";
import { ISSUE_CHANGE_LINK_LABEL } from "@/shared/issue-change-text";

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
  const { title, detail, offersClose, offersKeep } = leftoverNoticeOf(leftover);
  return (
    <ItemNotice
      label="残った元の Issue"
      notice={{
        icon: CircleDotIcon,
        title,
        detail,
        body: (
          <IssueOmissions
            omissions={leftover.omissions}
            pullRequestUrl={leftover.pullRequestUrl}
          />
        ),
        action: (present) => (
          <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
            <ExternalLink href={issueUrl}>
              {ISSUE_CHANGE_LINK_LABEL}
            </ExternalLink>
            {offersKeep && (
              <div className="flex items-center gap-2">
                {offersClose && (
                  <NoticeActionButton
                    control={close}
                    present={present}
                    pendingText="頼み中"
                  >
                    閉じる
                  </NoticeActionButton>
                )}
                <NoticeActionButton
                  control={keep}
                  present={present}
                  pendingText="保存中"
                >
                  残す
                </NoticeActionButton>
              </div>
            )}
          </div>
        ),
      }}
    />
  );
}
