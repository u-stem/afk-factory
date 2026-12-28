import { InfoIcon, PencilIcon, SearchIcon, Trash2Icon } from "lucide-react";
import { m } from "motion/react";
import type { RefObject } from "react";

import { MoreActionsMenu } from "@/client/components/more-actions-menu";
import { Button } from "@/client/components/ui/button";
import {
  ACTION_ICONS,
  ActionButtons,
  OPENS_DIALOG,
} from "@/client/features/work-items/components/detail-actions";
import type { AuditCommand } from "@/client/features/work-items/hooks/use-audit-command";
import type { ActionControl } from "@/client/features/work-items/hooks/use-item-action";
import { FACTS_LABEL } from "@/client/features/work-items/lib/detail-facts";
import {
  ITEM_ACTION_LABELS,
  type ItemAction,
} from "@/client/features/work-items/lib/item-actions";
import { usePhoneWidth } from "@/client/hooks/use-phone-width";
import { usePrefersReducedMotion } from "@/client/hooks/use-reduced-motion";
import { MOTION_BUTTON_TRANSITION, tapMotion } from "@/client/lib/motion";
import { cn } from "@/client/lib/utils";

const EDIT_LABEL = "編集";

// タスク全体への操作なので、タイトルの列ではなく、上の帯に小さく置く。
// スマホの幅(`onPhone`)では、「…」だけを置く。主な操作は、下の帯の上に浮かせ(`DetailPhoneActions`)、「編集」とほかの操作はメニューに入れる。
// 主な操作(状態の操作)を右寄りに置き、補う操作の「編集」をその左に並べる(docs/ui/principles.md の「戻る」)。
// 「…」は、帯の右端に置く。帯の右端に寄せて並べるので、操作のボタンが入れ替わっても、「…」の位置は変わらない。
export function DetailToolbar({
  bar,
  overflow,
  deciding,
  onShowFacts,
  controls,
  starts,
  groupRef,
  editable,
  onEdit,
  audit,
  onDelete,
}: {
  /** 帯に置く状態の操作。 */
  bar: readonly ItemAction[];
  /** 帯に収まらず、「…」のメニューへ移した状態の操作。 */
  overflow: readonly ItemAction[];
  /** 決める操作の帯が出ているか。出ている間は、下に浮かせる「i」を隠すので、スマホの幅では、メニューに同じ操作を置く。 */
  deciding: boolean;
  /** 属性の一覧を、下から出る面に開く。 */
  onShowFacts: () => void;
  controls: Readonly<Record<ItemAction, ActionControl>>;
  /** 操作ごとの、始める関数。 */
  starts: Readonly<Record<ItemAction, ActionControl["start"]>>;
  /** 状態の操作の組を囲む要素。ダイアログが閉じたときに、今ある操作へフォーカスを移すため、画面が持つ。 */
  groupRef: RefObject<HTMLDivElement | null>;
  /** 編集できるか。 */
  editable: boolean;
  onEdit: () => void;
  /** 監査の操作。監査がなく、頼むこともできないときは undefined で、メニューに置かない。 */
  audit: AuditCommand | undefined;
  onDelete: () => void;
}) {
  const reduceMotion = usePrefersReducedMotion();
  const onPhone = usePhoneWidth();
  return (
    <div className="flex items-center gap-1">
      {/* 確認待ちと完了の調査は、問いと結果が食い違わないよう、編集できない。置かずに、断られる操作を見せない。 */}
      {editable && !onPhone && (
        <Button
          asChild
          variant="ghost"
          size="sm"
          className={cn("text-[13px]", MOTION_BUTTON_TRANSITION)}
        >
          <m.button type="button" onClick={onEdit} {...tapMotion(reduceMotion)}>
            <PencilIcon className="size-3.5 text-muted-foreground" />
            {EDIT_LABEL}
          </m.button>
        </Button>
      )}
      {/* 状態でできる操作。状態が変わったら、変わる部分を不透明度で入れ替える。「中止」が残る間は、「中止」を動かさない(ActionButtons)。 */}
      {!onPhone && (
        <ActionButtons actions={bar} controls={controls} groupRef={groupRef} />
      )}
      {/* 帯に収まらない状態の操作は、削除の前に並べる。確認のダイアログを開く操作なので、メニューが閉じ終えてから開く。 */}
      {/* 監査があれば「監査を開く」、なければ同じ場所に「監査する」を置く。頼めないときは置かない(断られる操作を見せない)。 */}
      {/* 頼む前の確認は出さない。ファクトリーが足す監査と同じ調査のタスクが、1件増えるだけである。 */}
      {/* 削除を選ぶと一覧へ移る。消したタスクの行はもう一覧にないので、フォーカスは一覧の見出しへ移る。 */}
      <MoreActionsMenu
        label="その他の操作"
        roundOnPhone
        pending={overflow.some((action) => controls[action].pending)}
        actions={[
          ...(onPhone && deciding
            ? [
                {
                  id: "facts",
                  label: FACTS_LABEL,
                  icon: InfoIcon,
                  opensDialog: true,
                  onSelect: onShowFacts,
                },
              ]
            : []),
          ...(editable && onPhone
            ? [
                {
                  id: "edit",
                  label: EDIT_LABEL,
                  icon: PencilIcon,
                  opensDialog: true,
                  onSelect: onEdit,
                },
              ]
            : []),
          ...overflow.map((action) => ({
            id: action,
            label: ITEM_ACTION_LABELS[action],
            icon: ACTION_ICONS[action],
            // 「依頼の取り消し」は、GitHub のコメントを含む依頼のときだけ、確かめのダイアログを開く。開かないときも、閉じ終えてから始めてよい。
            opensDialog: OPENS_DIALOG.has(action) || action === "withdraw",
            onSelect: starts[action],
          })),
          ...(audit === undefined
            ? []
            : [
                {
                  id: "audit",
                  label: audit.menuLabel,
                  icon: SearchIcon,
                  onSelect: audit.start,
                },
              ]),
          {
            id: "delete",
            label: "削除",
            icon: Trash2Icon,
            destructive: true,
            onSelect: onDelete,
          },
        ]}
      />
    </div>
  );
}
