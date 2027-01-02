import {
  CheckIcon,
  CircleSlashIcon,
  HandIcon,
  type LucideIcon,
  MessageSquareTextIcon,
  MessageSquareXIcon,
  PauseIcon,
  PlayIcon,
  RotateCcwIcon,
  Undo2Icon,
} from "lucide-react";
import { AnimatePresence, m, useIsPresent } from "motion/react";
import { type ReactNode, type RefObject, useLayoutEffect, useRef } from "react";

import { PendingLabel } from "@/client/components/pending-label";
import { Button } from "@/client/components/ui/button";
import type { ActionControl } from "@/client/features/work-items/hooks/use-item-action";
import {
  type ActionLayout,
  actionLayoutOf,
  ITEM_ACTION_LABELS,
  type ItemAction,
} from "@/client/features/work-items/lib/item-actions";
import { usePrefersReducedMotion } from "@/client/hooks/use-reduced-motion";
import { acceptsActionClick } from "@/client/lib/action-click";
import { FLOATING_BUTTON } from "@/client/lib/floating-surface";
import { firstHoldingCandidate } from "@/client/lib/focus-holder";
import { focusMainHeading, isFocusLost } from "@/client/lib/main-content";
import {
  MOTION_BUTTON_TRANSITION,
  SELECTION_FADE,
  tapMotion,
} from "@/client/lib/motion";
import { cn } from "@/client/lib/utils";

// 操作のボタンのアイコン。⌘K のコマンドにも同じアイコンを出す。
export const ACTION_ICONS = {
  hold: HandIcon,
  release: Undo2Icon,
  pause: PauseIcon,
  resume: PlayIcon,
  cancel: CircleSlashIcon,
  retry: RotateCcwIcon,
  requestChanges: MessageSquareTextIcon,
  closeAndRetry: RotateCcwIcon,
  closeAndCancel: CircleSlashIcon,
  withdraw: MessageSquareXIcon,
  confirm: CheckIcon,
} as const satisfies Record<ItemAction, LucideIcon>;

// 押すと、確認か入力のダイアログを開く操作。⌘K では、ダイアログが最初の欄へフォーカスを移す。「…」のメニューからは、メニューが閉じ終えてから開く。
export const OPENS_DIALOG: ReadonlySet<ItemAction> = new Set([
  "requestChanges",
  "closeAndRetry",
  "closeAndCancel",
]);

// ボタンの形。理由は docs/ui/detail.md の「状態の操作」にある。
const ACTION_VARIANTS = {
  hold: "outline",
  release: "outline",
  pause: "outline",
  resume: "outline",
  cancel: "ghost",
  retry: "outline",
  requestChanges: "outline",
  closeAndRetry: "outline",
  closeAndCancel: "ghost",
  withdraw: "ghost",
  confirm: "outline",
} as const satisfies Record<ItemAction, "outline" | "ghost">;

// 上の帯の「編集」の左に置く、状態を変える操作のボタン。
// 消えていく間(状態が替わった後)は押しても何もしない。二度目の要求が 409 になり、「今はできない」と知らせてしまうため。
// `disabled` にはしない。押せない見た目に替わるのと、フォーカスが消えていく途中で外れるのを避けるため。
// どのボタンも、ダブルクリックの2回目を受け付けない(acceptsActionClick)。
// 入れ替わって現れたボタンは、現れてすぐのポインターの押下も受け付けない(ACTION_ARRIVAL_GUARD_MS)。
function ActionButton({
  action,
  control,
  floating,
  opened,
  groupPresent,
}: {
  action: ItemAction;
  control: ActionControl;
  floating: boolean;
  /** 組を置いた画面が、最初の描画を終えたか。終えた後に現れたボタンだけを、現れた時刻から守る。 */
  opened: RefObject<boolean>;
  /** 外側の組が残っているか。左の操作は内側の出し入れの中にあり、外側の組が消えていくことを自分では知れないため。 */
  groupPresent: boolean;
}) {
  const reduceMotion = usePrefersReducedMotion();
  const isPresent = useIsPresent() && groupPresent;
  const Icon = ACTION_ICONS[action];
  // 画面を開いたときからあるボタンは -Infinity のままにし、すぐ押せるようにする。
  // 描く前に記録するので、現れた最初のフレームから守る。
  const arrivedAt = useRef(Number.NEGATIVE_INFINITY);
  useLayoutEffect(() => {
    if (opened.current) arrivedAt.current = performance.now();
  }, [opened]);
  return (
    <Button
      asChild
      variant={floating ? "default" : ACTION_VARIANTS[action]}
      size="sm"
      className={cn(
        "relative text-note",
        floating && FLOATING_BUTTON,
        MOTION_BUTTON_TRANSITION,
        !isPresent && "pointer-events-none",
      )}
    >
      <m.button
        type="button"
        onClick={(event) => {
          if (!isPresent) return;
          const sinceArrivalMs = performance.now() - arrivedAt.current;
          if (!acceptsActionClick(event.detail, sinceArrivalMs)) return;
          void control.start();
        }}
        aria-disabled={!isPresent || undefined}
        // 消えていく間のボタンは、フォーカスを持てないものとして扱う(`cannotHoldFocus`)。
        data-leaving={!isPresent || undefined}
        aria-busy={control.saving || undefined}
        {...tapMotion(reduceMotion)}
      >
        <PendingLabel pending={control.pending} pendingText="処理中">
          <Icon
            className={
              floating ? "size-[18px]" : "size-3.5 text-muted-foreground"
            }
          />
          {ITEM_ACTION_LABELS[action]}
        </PendingLabel>
      </m.button>
    </Button>
  );
}

/**
 * 今ある組の最初のボタンへフォーカスを移す。消えていく間のボタンは飛ばす。組がなければ、本文の見出しへ移す。
 *
 * @param group 状態の操作の組を囲む要素。
 */
export function focusCurrentAction(group: HTMLElement | null) {
  const next =
    group === null
      ? undefined
      : firstHoldingCandidate(
          Array.from(group.querySelectorAll<HTMLElement>("button")),
          document.body,
        );
  if (next === undefined) {
    focusMainHeading();
    return;
  }
  next.focus({ preventScroll: true });
}

// 押したボタンが消えて、フォーカスが行き場を失ったら、今ある組の最初のボタンへ移す。組がなければ、本文の見出しへ移す。
// 一時停止と再開のように続けて押す操作で、キーボードの位置を残すため。
// 読み直した画面が描かれてから調べるので、次のフレームで動く。
function focusActionsIfLost(group: HTMLElement | null) {
  requestAnimationFrame(() => {
    if (isFocusLost(document.activeElement)) focusCurrentAction(group);
  });
}

// 不透明度で出し入れする操作の組。前の組と新しい組は、同じ格子の升に右へ寄せて重ねる。
function FadingGroup({ children }: { children: ReactNode }) {
  return (
    <m.div
      className="col-start-1 row-start-1 flex items-center gap-1"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={SELECTION_FADE}
    >
      {children}
    </m.div>
  );
}

// 状態でできる操作の組。「中止」を含む組どうしでは作り直さず、「中止」を同じ場所に、不透明なまま残す(actionLayoutOf)。
// その間は、「中止」の左の操作だけを入れ替える(例: 「一時停止」と「再開」)。
function ActionGroup({
  layout,
  controls,
  floating,
  opened,
  onLeadExitComplete,
}: {
  layout: ActionLayout;
  controls: Readonly<Record<ItemAction, ActionControl>>;
  floating: boolean;
  opened: RefObject<boolean>;
  onLeadExitComplete: () => void;
}) {
  const groupPresent = useIsPresent();
  return (
    <FadingGroup>
      <div className="grid justify-items-end">
        <AnimatePresence initial={false} onExitComplete={onLeadExitComplete}>
          {layout.lead.length > 0 && (
            <FadingGroup key={layout.lead.join(" ")}>
              {layout.lead.map((action) => (
                <ActionButton
                  key={action}
                  action={action}
                  control={controls[action]}
                  floating={floating}
                  opened={opened}
                  groupPresent={groupPresent}
                />
              ))}
            </FadingGroup>
          )}
        </AnimatePresence>
      </div>
      {layout.cancel !== null && (
        <ActionButton
          action={layout.cancel}
          control={controls[layout.cancel]}
          floating={floating}
          opened={opened}
          groupPresent={groupPresent}
        />
      )}
    </FadingGroup>
  );
}

// 状態でできる操作のボタン。状態が変わったら、変わる部分を不透明度で入れ替える(組の大きさが違うため)。
// どの部分も右へ寄せて重ねるので、入れ替わる間も、「編集」と「…」は動かない。
// 開いたときと読み直したときは、元からある組を動かさない。
export function ActionButtons({
  actions,
  controls,
  floating = false,
  groupRef,
}: {
  actions: readonly ItemAction[];
  controls: Readonly<Record<ItemAction, ActionControl>>;
  /** スマホの幅で、画面の下に浮かせるか。指で押せる大きさの、塗ったボタンにする。 */
  floating?: boolean;
  /** 組を囲む要素。ダイアログが閉じたときに、今ある操作へフォーカスを移すため、画面が持つ。 */
  groupRef: RefObject<HTMLDivElement | null>;
}) {
  // 子の layout effect は親より先に動くので、最初の描画のボタンは、これが false のうちに記録を終える。
  const opened = useRef(false);
  useLayoutEffect(() => {
    opened.current = true;
  }, []);
  const layout = actionLayoutOf(actions);
  const focusIfLost = () => focusActionsIfLost(groupRef.current);
  return (
    <div
      ref={groupRef}
      // 浮かせた並びでは、操作がない間、隣との間も取らない。取ると、隣のボタンが画面の端からずれるため。
      className={cn("grid justify-items-end", floating && "empty:hidden")}
    >
      <AnimatePresence initial={false} onExitComplete={focusIfLost}>
        {actions.length > 0 && (
          <ActionGroup
            key={layout.key}
            layout={layout}
            controls={controls}
            floating={floating}
            opened={opened}
            onLeadExitComplete={focusIfLost}
          />
        )}
      </AnimatePresence>
    </div>
  );
}
