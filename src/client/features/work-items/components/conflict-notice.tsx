import { GitMergeConflictIcon } from "lucide-react";
import { m } from "motion/react";

import { PendingLabel } from "@/client/components/pending-label";
import { Button } from "@/client/components/ui/button";
import { ItemNotice } from "@/client/features/work-items/components/item-notice";
import { useResolveConflictAction } from "@/client/features/work-items/hooks/use-item-action";
import { usePrefersReducedMotion } from "@/client/hooks/use-reduced-motion";
import { MOTION_BUTTON_TRANSITION, tapMotion } from "@/client/lib/motion";
import { cn } from "@/client/lib/utils";
import {
  PULL_REQUEST_CONFLICT_ASK_LABEL,
  type PullRequestConflictNotice,
} from "@/shared/pull-request-conflict-text";

/**
 * 作業項目の詳細の、PR の衝突の知らせ。「実行」のタブの、GitHub のコメントの受け取りの知らせの下に置く。
 *
 * 題に衝突していることを、下の行にマージできないことと、頼み方を出す。
 * 頼める項目(`available`)には、説明の下に「衝突の解消を頼む」を置く。頼んだ後(`requested`)は、ボタンを消し、頼んである文に替える。
 * 初期設定の項目(`unavailable`)は頼めないので、ボタンを置かない。直すのは、GitHub か手元である。
 * 確認待ちでないときと、衝突していないとき(`notice` が undefined)は、枠を出さない。
 * アイコンは、マージの衝突を表すものにする。色では分けない。
 * 枠の見た目と動きは、ほかの知らせと同じ(`ItemNotice`)。
 * 読み上げの領域(`aria-live`)にはしない。衝突したことは、人の出番の通知でも知らせるため。
 *
 * @param props `itemId` は、頼む項目の ID。`notice` は、出す知らせ。
 */
export function ConflictNotice({
  itemId,
  notice,
}: {
  itemId: string;
  notice: PullRequestConflictNotice | undefined;
}) {
  const reduceMotion = usePrefersReducedMotion();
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
              action:
                notice.resolution === "available" ? (
                  <Button
                    asChild
                    variant="outline"
                    size="sm"
                    className={cn("relative", MOTION_BUTTON_TRANSITION)}
                  >
                    <m.button
                      type="button"
                      onClick={() => void ask.start()}
                      aria-busy={ask.saving || undefined}
                      {...tapMotion(reduceMotion)}
                    >
                      <PendingLabel pending={ask.pending} pendingText="頼み中">
                        {PULL_REQUEST_CONFLICT_ASK_LABEL}
                      </PendingLabel>
                    </m.button>
                  </Button>
                ) : undefined,
            }
      }
    />
  );
}
