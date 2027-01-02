import { type ReactNode, useLayoutEffect, useRef } from "react";

import { acceptsActionClick } from "@/client/lib/action-click";

/**
 * 開いた面の中の操作を、急いだ2度押しから守る囲い。見た目には影響しない。
 *
 * 面を開くボタンを2度押すと、2回目が、指の下に現れた操作に当たり、文を読まずに実行してしまう。
 * 現れてすぐのポインターの押下を、中のボタンに届かせない(`acceptsActionClick`)。送るボタンの、フォームの送信も止める。
 */
export function ArrivalGuard({ children }: { children: ReactNode }) {
  const arrivedAt = useRef(Number.NEGATIVE_INFINITY);
  useLayoutEffect(() => {
    arrivedAt.current = performance.now();
  }, []);
  return (
    <div
      className="contents"
      onClickCapture={(event) => {
        const sinceArrivalMs = performance.now() - arrivedAt.current;
        if (acceptsActionClick(event.detail, sinceArrivalMs)) return;
        event.preventDefault();
        event.stopPropagation();
      }}
    >
      {children}
    </div>
  );
}
