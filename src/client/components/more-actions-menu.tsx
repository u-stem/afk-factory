import { EllipsisIcon, type LucideIcon } from "lucide-react";
import { m } from "motion/react";
import { useRef, useState } from "react";

import { Button } from "@/client/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/client/components/ui/dropdown-menu";
import { usePointerPress } from "@/client/hooks/use-pointer-press";
import { usePrefersReducedMotion } from "@/client/hooks/use-reduced-motion";
import { MOTION_BUTTON_TRANSITION, TAP_SCALE } from "@/client/lib/motion";
import { cn } from "@/client/lib/utils";

/** 「…」のメニューに並べる操作。 */
type MoreAction = {
  /** メニューの中で、操作を見分ける値。 */
  readonly id: string;
  readonly label: string;
  readonly icon: LucideIcon;
  /** 消すなど、対象を失う操作なら true。危険の色で出す。 */
  readonly destructive?: boolean;
  readonly onSelect: () => void;
  /**
   * 選んだ後、メニューが閉じ終えたときにフォーカスを移す関数。省くと、「…」へ戻す(Radix の既定)。
   *
   * 選ぶと「…」ごと消える操作(行を外すなど)に使う。
   * 閉じる動きの間は、メニューの外が読み上げから外れているので、閉じ終えてから移す。
   */
  readonly focusAfterClose?: () => void;
  /**
   * 選ぶとダイアログを開く操作なら true。メニューが閉じ終え、フォーカスを「…」へ戻してから `onSelect` を呼ぶ。
   *
   * メニューが「…」へフォーカスを返す動きと、ダイアログが最初の要素へ移す動きが、ぶつからないようにするため。
   * 開いたダイアログが閉じたときに、「…」へ戻せるようにするため。
   */
  readonly opensDialog?: boolean;
};

/**
 * 「…」(その他の操作)のメニュー。
 *
 * 中身が1つでもメニューにする。確認を出さない操作で、誤って押さないための1手になるため。
 * 閉じる動きの間に選ばれた操作は、無視する。
 * 選んだ操作が `focusAfterClose` を持てば、閉じ終えたときに「…」へ戻さず、その関数でフォーカスを移す。
 * 選んだ操作が `opensDialog` なら、閉じ終えたときに「…」へフォーカスを戻してから、その操作を呼ぶ。
 *
 * @param label 「…」の読み上げの名前。
 * @param actions メニューに並べる操作。上から順に並ぶ。
 */
export function MoreActionsMenu({
  label,
  actions,
}: {
  label: string;
  actions: readonly MoreAction[];
}) {
  const reduceMotion = usePrefersReducedMotion();
  const { pressed, onPointerDown } = usePointerPress(reduceMotion);
  const [open, setOpen] = useState(false);
  // 選ばれた操作。閉じ終えたときのフォーカスの移し先を決めるのに使う。
  const selected = useRef<MoreAction | undefined>(undefined);
  // 「…」のボタン。ダイアログを開く操作の前に、フォーカスを戻す先にする。
  const trigger = useRef<HTMLButtonElement>(null);

  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      {/*
        `whileTap` は使わず、本物のポインターで押している間だけ、同じ縮みを `animate` で付ける。
        `whileTap` は Enter を pointerdown に置き換え、Radix がそれをポインターの操作と読む。
        すると、Enter で開いても最初の項目にフォーカスが移らない。
        `transition` は渡さず、`tapMotion` と同じ、motion の大きさの既定のばねに任せる。
      */}
      <DropdownMenuTrigger asChild>
        <Button
          asChild
          variant="ghost"
          size="icon-sm"
          aria-label={label}
          className={cn("text-muted-foreground", MOTION_BUTTON_TRANSITION)}
        >
          <m.button
            ref={trigger}
            type="button"
            animate={{ scale: pressed ? TAP_SCALE : 1 }}
            onPointerDown={onPointerDown}
          >
            <EllipsisIcon />
          </m.button>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        onCloseAutoFocus={(event) => {
          const action = selected.current;
          selected.current = undefined;
          if (action?.opensDialog === true) {
            event.preventDefault();
            trigger.current?.focus();
            action.onSelect();
            return;
          }
          const focusAfterClose = action?.focusAfterClose;
          if (focusAfterClose === undefined) return;
          event.preventDefault();
          focusAfterClose();
        }}
      >
        {actions.map((action) => (
          <DropdownMenuItem
            key={action.id}
            variant={action.destructive === true ? "destructive" : "default"}
            onSelect={() => {
              // 閉じる動き(約 150 ms)の間も項目はフォーカスを持ち、Esc の直後の Space や Enter でも選ばれてしまう。
              // 確認を出さない操作があるので、閉じ始めてからの選択は無視する。
              if (!open) return;
              selected.current = action;
              // ダイアログを開く操作は、メニューが閉じ終えてから呼ぶ(onCloseAutoFocus)。
              if (action.opensDialog !== true) action.onSelect();
            }}
          >
            <action.icon />
            {action.label}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
