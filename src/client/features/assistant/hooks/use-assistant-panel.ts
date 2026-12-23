import { useRouter } from "@tanstack/react-router";
import { useCallback, useEffect, useState } from "react";

import { useIsMobile } from "@/client/hooks/use-mobile";
import { subscribeNavigationStart } from "@/client/lib/navigation-start";

/** 枠の開閉と、入力欄へフォーカスを移す頼み。 */
export type AssistantPanelControl = {
  readonly open: boolean;
  /** 開くよう頼まれた回数。増えたら、入力欄へフォーカスを移す。開いたまま頼まれたときも増える。 */
  readonly focusRequest: number;
  /** 開いて、入力欄へフォーカスを移す。向きは変わらない。 */
  readonly show: () => void;
  /** 閉じる。向きは変わらない。 */
  readonly hide: () => void;
};

/**
 * アシスタントの枠の開閉を持つ。アプリの枠に1つだけ置く。
 *
 * 会話は、ここではなく `Assistant` が持つ。答えが届くたびに、アプリの枠の全体を描き直さないため。
 * 狭い幅では、枠が移った先の画面を覆うので、画面を移ったら、サイドバーの引き出しと同じく閉じる。会話は残る。
 */
export function useAssistantPanel(): AssistantPanelControl {
  const [state, setState] = useState({ open: false, focusRequest: 0 });
  const show = useCallback(
    () =>
      setState(({ focusRequest }) => ({
        open: true,
        focusRequest: focusRequest + 1,
      })),
    [],
  );
  const hide = useCallback(
    () =>
      setState((current) =>
        current.open ? { ...current, open: false } : current,
      ),
    [],
  );
  const router = useRouter();
  const isMobile = useIsMobile();
  useEffect(
    () =>
      subscribeNavigationStart(router, (event) => {
        // 読み直しも同じ知らせを出すので、パスが変わるときだけ閉じる。
        if (isMobile && event.pathChanged) hide();
      }),
    [router, isMobile, hide],
  );
  return { ...state, show, hide };
}
