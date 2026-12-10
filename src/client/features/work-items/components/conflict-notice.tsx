import { GitMergeConflictIcon } from "lucide-react";
import { m } from "motion/react";

import { PendingLabel } from "@/client/components/pending-label";
import { Button } from "@/client/components/ui/button";
import { ItemNotice } from "@/client/features/work-items/components/item-notice";
import {
  type ActionControl,
  useResolveConflictAction,
} from "@/client/features/work-items/hooks/use-item-action";
import { acceptsActionClick } from "@/client/features/work-items/lib/item-actions";
import { usePrefersReducedMotion } from "@/client/hooks/use-reduced-motion";
import { MOTION_BUTTON_TRANSITION, tapMotion } from "@/client/lib/motion";
import { cn } from "@/client/lib/utils";
import {
  PULL_REQUEST_CONFLICT_ASK_LABEL,
  type PullRequestConflictNotice,
} from "@/shared/pull-request-conflict-text";

// 「衝突の解消を頼む」のボタン。
// 枠が出ていく間(`present` が偽)は、押しても何もしない。二度目の要求が断られ、「今はできない」と知らせてしまうため。
// ダブルクリックの2回目も受け付けない(`acceptsActionClick`)。`disabled` にはしない。押せない見た目に替わるのを避けるため。
function AskButton({
  control,
  present,
}: {
  control: ActionControl;
  present: boolean;
}) {
  const reduceMotion = usePrefersReducedMotion();
  return (
    <Button
      asChild
      variant="outline"
      size="sm"
      className={cn(
        "relative",
        MOTION_BUTTON_TRANSITION,
        !present && "pointer-events-none",
      )}
    >
      <m.button
        type="button"
        onClick={(event) => {
          // 知らせの枠は、画面を開いたときからあるものも、後から現れたものも、ボタンを入れ替えない。到着の守りは要らない。
          if (!present || !acceptsActionClick(event.detail, Infinity)) return;
          void control.start();
        }}
        aria-disabled={!present || undefined}
        // 消えていく間のボタンは、フォーカスを持てないものとして扱う(`cannotHoldFocus`)。
        data-leaving={!present || undefined}
        aria-busy={control.saving || undefined}
        {...tapMotion(reduceMotion)}
      >
        <PendingLabel pending={control.pending} pendingText="頼み中">
          {PULL_REQUEST_CONFLICT_ASK_LABEL}
        </PendingLabel>
      </m.button>
    </Button>
  );
}

/**
 * 作業項目の詳細の、PR の衝突の知らせ。「実行」のタブの、GitHub のコメントの受け取りの知らせの下に置く。
 *
 * 題に衝突していることを、下の行にマージできないことと、直し方を出す。
 * 頼める項目(`available`)には、説明の下に「衝突の解消を頼む」を置く。
 * 頼めない項目(`manual`。初期設定の項目と、ファクトリーでは解消できない衝突)は、ボタンを置かない。直すのは、GitHub か手元である。
 * 頼んである間と、確認待ちでないときと、衝突していないとき(`notice` が undefined)は、枠を出さない。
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
                      <AskButton control={ask} present={present} />
                    ),
                  }
                : {}),
            }
      }
    />
  );
}
