import { useRouterState } from "@tanstack/react-router";
import type { MouseEvent } from "react";

import { isPlainClick } from "@/client/lib/click";
import { staysOnList } from "@/client/lib/list-paths";

/**
 * すでに開いている画面へのリンクを押したときの扱い。その画面のどれかのタブにいるときは、動かさない。
 *
 * その画面への行き先は、タブを決める前の根である。
 * 押して根へ移ると、開くタブが替わるか、同じタブへ置き換わって、履歴に同じ画面が重なるため。
 * 統計では、開いているタブ、期間、絞り込みも失われる。
 * 別の画面へ移るのを待っている間に押したときは、動かして、その移動を取り消す。
 * 新しいタブで開くクリックなど、修飾キーつきは、ブラウザに任せる。
 *
 * @param stays 開いている画面(解決済み。読み込みが済んでいなければ undefined)と、移る先として待っている画面のパスから、動かさないかを決める関数。
 * @param onStay 動かさなかったときに呼ぶ関数。省くと何もしない。
 * @returns リンクの `onClick` に渡す関数。
 */
export function useStayOn(
  stays: (resolved: string | undefined, target: string) => boolean,
  onStay?: () => void,
) {
  // 読み込みの間は、開いている画面は解決済みの位置、移る先は今の位置になる。
  const { resolved, target } = useRouterState({
    select: (state) => ({
      resolved: state.resolvedLocation?.pathname,
      target: state.location.pathname,
    }),
    structuralSharing: true,
  });
  return (event: MouseEvent<HTMLAnchorElement>) => {
    if (isPlainClick(event) && stays(resolved, target)) {
      event.preventDefault();
      onStay?.();
    }
  };
}

/**
 * 一覧へ移るリンクの、押したときの扱い。すでにその一覧にいるときは、動かさない(`staysOnList`)。
 *
 * @param base 一覧の根のパス。全体の一覧は空、プロダクトのページは `/products/<ID>`。
 * @param onStay 動かさなかったときに呼ぶ関数。省くと何もしない。
 * @returns リンクの `onClick` に渡す関数。
 */
export function useStayOnList(base: string, onStay?: () => void) {
  return useStayOn(
    (resolved, target) => staysOnList(resolved, target, base),
    onStay,
  );
}
