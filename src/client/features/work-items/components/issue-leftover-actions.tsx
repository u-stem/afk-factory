import type { ReactNode } from "react";

import { ExternalLink } from "@/client/components/external-link";
import type { LeftoverNotice } from "@/client/features/work-items/lib/issue-leftover";
import { ISSUE_CHANGE_LINK_LABEL } from "@/shared/issue-change-text";

/**
 * マージの後に残った元の Issue の知らせの、リンクと操作の並び。読んでから選ぶ順に並べる。
 *
 * ボタンは、`notice` が置くと決めたものだけを出す。
 * ボタンの中身は、受け取って置くだけにする。ボタンはブラウザの設定を読むので、テストで描けないため。
 *
 * @param props `notice` は、`leftoverNoticeOf` が決めた、置く操作。`issueUrl` は、元の Issue の URL。`closeButton` と `keepButton` は、「閉じる」と「残す」のボタン。
 */
export function IssueLeftoverActions({
  notice,
  issueUrl,
  closeButton,
  keepButton,
}: {
  notice: Pick<LeftoverNotice, "offersClose" | "offersKeep">;
  issueUrl: string;
  closeButton: ReactNode;
  keepButton: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
      <ExternalLink href={issueUrl}>{ISSUE_CHANGE_LINK_LABEL}</ExternalLink>
      {notice.offersKeep && (
        <div className="flex items-center gap-2">
          {notice.offersClose && closeButton}
          {keepButton}
        </div>
      )}
    </div>
  );
}
