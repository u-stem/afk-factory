import { CheckIcon, EllipsisIcon, type LucideIcon } from "lucide-react";
import { useRef, useState } from "react";

import { PendingLabel } from "@/client/components/pending-label";
import { Button } from "@/client/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/client/components/ui/dropdown-menu";
import { ROUND_ON_PHONE } from "@/client/lib/floating-surface";
import { cn } from "@/client/lib/utils";

/** 「…」のメニューに並べる操作。 */
type MoreAction = {
  /** メニューの中で、操作を見分ける値。 */
  readonly id: string;
  readonly label: string;
  readonly icon: LucideIcon;
  /** 消すなど、対象を失う操作なら true。危険の色で出す。 */
  readonly destructive?: boolean;
  /** 入れるか切るかを選ぶ項目なら、今入っているか。右端に印を出す。操作の項目では省く。 */
  readonly checked?: boolean;
  readonly onSelect: () => void;
  /**
   * ダイアログを開くか、「…」を置いたダイアログを閉じる操作なら true。選ぶと、メニューが閉じ終えて、フォーカスが「…」へ戻ってから、`onSelect` を呼ぶ。
   *
   * メニューが閉じる動きの間にダイアログを開け閉めすると、2つの動きが重なる。
   * 開く前の要素が「…」になるので、開いたダイアログを閉じると、「…」へ戻れる。
   * `focusAfterClose` とは、同時に使わない。
   */
  readonly afterClose?: boolean;
  /**
   * 選んだ後、メニューが閉じ終えたときにフォーカスを移す関数。省くと、「…」へ戻す(Radix の既定)。
   *
   * 選ぶと「…」ごと消える操作(行を外すなど)に使う。
   * 閉じる動きの間は、メニューの外が読み上げから外れているので、閉じ終えてから移す。
   */
  readonly focusAfterClose?: () => void;
};

/**
 * 「…」(その他の操作)のメニュー。
 *
 * 中身が1つでもメニューにする。確認を出さない操作で、誤って押さないための1手になるため。
 * 閉じる動きの間に選ばれた操作は、無視する。
 * 選んだ操作が `focusAfterClose` を持てば、閉じ終えたときに「…」へ戻さず、その関数でフォーカスを移す。
 * 選んだ操作が `afterClose` を持てば、閉じ終えて「…」へフォーカスが戻ってから、操作を行う。
 *
 * @param label 「…」の読み上げの名前。
 * @param actions メニューに並べる操作。上から順に並ぶ。
 * @param roundOnPhone スマホの幅で、丸い面に載せるか。上の帯の右端に置くときに使う。
 * @param pending メニューから始めた操作を待っているか。選んだ項目はもう見えないので、「…」に回る印を出す。
 */
export function MoreActionsMenu({
  label,
  actions,
  roundOnPhone = false,
  pending = false,
}: {
  label: string;
  actions: readonly MoreAction[];
  roundOnPhone?: boolean;
  pending?: boolean;
}) {
  const [open, setOpen] = useState(false);
  // 選ばれた操作。閉じ終えたときのフォーカスの移し先を決めるのに使う。
  const selected = useRef<MoreAction | undefined>(undefined);
  const trigger = useRef<HTMLButtonElement>(null);

  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      {/*
        押している間に縮めない。メニューは押した瞬間に開き、その位置が縮む引き金を追って揺れるため。
        開くことが、押したことへの反応になる。
      */}
      <DropdownMenuTrigger asChild>
        <Button
          ref={trigger}
          variant="ghost"
          size="icon-sm"
          // 名前は `aria-label` が決めるので、待っていることも、ここで足す。
          aria-label={pending ? `${label} 処理中` : label}
          aria-busy={pending || undefined}
          className={cn(
            "relative text-muted-foreground",
            roundOnPhone && ROUND_ON_PHONE,
          )}
        >
          <PendingLabel pending={pending} pendingText="処理中">
            <EllipsisIcon />
          </PendingLabel>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        onCloseAutoFocus={(event) => {
          const action = selected.current;
          selected.current = undefined;
          if (action?.afterClose === true) {
            // 開く前の要素を「…」にするため、フォーカスを戻してから開く。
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
            {...(action.checked === undefined
              ? {}
              : { role: "menuitemcheckbox", "aria-checked": action.checked })}
            onSelect={() => {
              // 閉じる動き(約 150 ms)の間も項目はフォーカスを持ち、Esc の直後の Space や Enter でも選ばれてしまう。
              // 確認を出さない操作があるので、閉じ始めてからの選択は無視する。
              if (!open) return;
              selected.current = action;
              if (action.afterClose !== true) action.onSelect();
            }}
          >
            <action.icon />
            {action.label}
            {action.checked === true && (
              <CheckIcon aria-hidden="true" className="ml-auto" />
            )}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
