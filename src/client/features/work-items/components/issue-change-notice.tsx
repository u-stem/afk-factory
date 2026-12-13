import { MessageSquareDiffIcon } from "lucide-react";

import { ExternalLink } from "@/client/components/external-link";
import { ItemNotice } from "@/client/features/work-items/components/item-notice";
import { NoticeActionButton } from "@/client/features/work-items/components/notice-action-button";
import type { ActionControl } from "@/client/features/work-items/hooks/use-item-action";
import {
  ISSUE_CHANGE_ACK_LABEL,
  ISSUE_CHANGE_LINK_LABEL,
  issueChangeNotice,
  type IssueChangeTakeIn,
} from "@/shared/issue-change-text";

type Changes = {
  readonly bodyEditedAt: string | null;
  readonly newComments: number;
};

/**
 * 作業項目の詳細の、元の Issue の変化の知らせ。「状況」のタブの、入力待ちのカードの下に置く。
 *
 * 足した後に、元の Issue の本文が編集されたか、コメントが付いたときに出す。題に何が変わったかを、下の行に、作業項目の説明は自動では変わらないことと取り込み方を出す。
 * 説明の下に、元の Issue を GitHub で開くリンクと、「確認済みにする」を置く。読んでから、確認済みにする順である。
 * 変わった中身は、画面に出さない。読むのは GitHub である。ほかの人が書いた文を、ファクトリーが写さないため。
 * 変化がないとき(`changes` が null)と、終わった項目は、枠を出さない。
 * アイコンは、コメントと差分を表すものにする。色では分けない。
 * 枠の見た目と動きは、ほかの知らせと同じ(`ItemNotice`)。
 * 読み上げの領域(`aria-live`)にはしない。人の出番の通知は、別に扱う。
 *
 * @param props `changes` は、詳細の応答の元の Issue の変化。`takeIn` は、取り込み方。`issueUrl` は、元の Issue の URL。`ack` は、確認済みにする操作。
 */
export function IssueChangeNotice({
  changes,
  takeIn,
  issueUrl,
  ack,
}: {
  changes: Changes | null;
  takeIn: IssueChangeTakeIn;
  issueUrl: string;
  ack: ActionControl;
}) {
  return (
    <ItemNotice
      label="元の Issue の変更"
      notice={
        changes === null
          ? undefined
          : {
              icon: MessageSquareDiffIcon,
              ...issueChangeNotice(changes, takeIn),
              action: (present: boolean) => (
                <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
                  <ExternalLink href={issueUrl}>
                    {ISSUE_CHANGE_LINK_LABEL}
                  </ExternalLink>
                  <NoticeActionButton
                    control={ack}
                    present={present}
                    pendingText="確認中"
                  >
                    {ISSUE_CHANGE_ACK_LABEL}
                  </NoticeActionButton>
                </div>
              ),
            }
      }
    />
  );
}
