import { useIsPresent } from "motion/react";
import {
  type ReactNode,
  type RefObject,
  useCallback,
  useRef,
  useState,
} from "react";

import { BottomSheet } from "@/client/components/bottom-sheet";
import { useTabShown } from "@/client/components/tab-swipe";
import { useFloatDecision } from "@/client/features/work-items/components/floating-decision";
import { acceptsActionClick } from "@/client/features/work-items/lib/item-actions";
import { useBelowWindow } from "@/client/hooks/use-below-window";
import { usePhoneWidth } from "@/client/hooks/use-phone-width";
import { focusOrMainHeading } from "@/client/lib/main-content";

/**
 * 面を閉じ始める関数。もう閉じ始めていれば、何もせずに偽を返す。
 *
 * ダイアログを開く操作は、`then` に渡す。面が閉じ終え、フォーカスが戻ってから呼ぶ。
 */
type ClosesSheet = (then?: () => void) => boolean;

/**
 * スマホの幅で、長い文書を読んでいる間に決めるための、浮かせたボタンと、そこから開く面。ほかの幅では何も出さない。
 *
 * 節の終わりの操作が見える所まで読むと、ボタンは消える。同じ操作を、2か所に見せないためである。
 * ボタンからは、決める前に読む文と操作を、一緒に面に開く。文を見ずに承認できる所を、作らないためである。
 * 同じ理由で、面が現れてすぐの押下は受け付けない。ボタンを2度押した指の下に、承認が来ることがあるためである。
 * 面を開いている間に文書が替わったら、面を閉じる。面が文書を覆っていて、替わったことに気づけないためである。
 *
 * @param end 節の終わりの、操作の並び。
 * @param label 浮かせたボタンの名前。
 * @param title 面の見出し。
 * @param version 確認している文書の版。
 * @param pending 承認を送っていて、待ちが少し続いたか。
 * @param children 面の中身を描く関数。操作を選んだら、渡された関数で面を閉じる。
 */
export function PhoneDecision({
  end,
  label,
  title,
  version,
  pending,
  children,
}: {
  end: RefObject<HTMLElement | null>;
  label: string;
  title: string;
  version: string;
  pending: boolean;
  children: (close: ClosesSheet) => ReactNode;
}) {
  const onPhone = usePhoneWidth();
  const shown = useTabShown();
  const present = useIsPresent();
  const below = useBelowWindow(end, onPhone && shown && present);
  // 面を開いたときの版。閉じていれば null。
  const [openedFor, setOpenedFor] = useState<string | null>(null);
  const openedAt = useRef(Number.NEGATIVE_INFINITY);
  const opener = useRef<HTMLElement | null>(null);
  const afterClose = useRef<(() => void) | undefined>(undefined);
  // 閉じる動きの間も、面の中のボタンは押せる。閉じ始めた後の操作は受け付けない。
  const closing = useRef(false);

  const openSheet = useCallback(
    (button: HTMLElement) => {
      opener.current = button;
      openedAt.current = performance.now();
      closing.current = false;
      setOpenedFor(version);
    },
    [version],
  );
  const close: ClosesSheet = (then) => {
    if (closing.current) return false;
    closing.current = true;
    afterClose.current = then;
    setOpenedFor(null);
    return true;
  };
  useFloatDecision(below, { label, onPress: openSheet, pending });

  return (
    // 幅によらず描く。開いている間にスマホを横に倒しても、面を閉じないため。
    <BottomSheet
      open={openedFor === version && present}
      onOpenChange={() => close()}
      title={title}
      onClosed={() => {
        const then = afterClose.current;
        afterClose.current = undefined;
        // ダイアログが、閉じた後にフォーカスを戻す先を、浮かせたボタンにするため、戻してから開く。
        focusOrMainHeading(opener.current);
        then?.();
      }}
    >
      <div
        onClickCapture={(event) => {
          const sinceOpenedMs = performance.now() - openedAt.current;
          if (!acceptsActionClick(event.detail, sinceOpenedMs))
            event.stopPropagation();
        }}
      >
        {children(close)}
      </div>
    </BottomSheet>
  );
}
