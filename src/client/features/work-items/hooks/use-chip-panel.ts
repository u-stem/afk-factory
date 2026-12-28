import { type KeyboardEvent, useRef, useState } from "react";

/**
 * 札の隣に開くメニューと面の、開閉と、フォーカスと、保存のショートカットを扱う。
 *
 * 閉じるときは、閉じる動きを待たずに、フォーカスを札へ戻す。その間に保存して断られたときに、エラーの欄へ移ったフォーカスを奪わないため。
 * 開いている間の Enter は、保存のショートカット(⌘ + Enter)も含めて、押した所の操作だけにする。選ぶ前の値で、保存してしまわないため。
 *
 * @returns `openedAt` は、最後に開いた時刻。中身の `key` にして、開くたびに作り直す。閉じる動きの途中に開き直したときも、中へフォーカスを移すため。日時の候補の基準にも使う。`trigger` は、引き金に付ける ref。`content` は、開いた中身にそのまま渡す props。
 */
export function useChipPanel() {
  const [open, setOpen] = useState(false);
  const [openedAt, setOpenedAt] = useState(() => new Date());
  const trigger = useRef<HTMLButtonElement>(null);
  const content = useRef<HTMLDivElement>(null);

  const onOpenChange = (next: boolean) => {
    if (next) setOpenedAt(new Date());
    else if (content.current?.contains(document.activeElement)) {
      trigger.current?.focus();
    }
    setOpen(next);
  };

  return {
    open,
    openedAt,
    onOpenChange,
    trigger,
    content: {
      ref: content,
      onCloseAutoFocus: (event: Event) => {
        event.preventDefault();
        // 何もない所を押して閉じたときは、フォーカスが、引き金を含む箱(body かダイアログ)に落ちている。
        // そうでなければ、もう引き金か、押したほかの欄にある。
        const active = document.activeElement;
        if (active === null || active.contains(trigger.current)) {
          trigger.current?.focus();
        }
      },
      // 中身のキーは、React の木をたどって、フォームにも届く。
      onKeyDown: (event: KeyboardEvent) => {
        if (!open || event.key !== "Enter") return;
        event.stopPropagation();
        // 修飾キーを押した Enter では、ブラウザはボタンを押したことにしない。
        if (
          (event.metaKey || event.ctrlKey) &&
          event.target instanceof HTMLButtonElement
        ) {
          event.preventDefault();
          event.target.click();
        }
      },
    },
  };
}
