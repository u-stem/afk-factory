import {
  type ParsedLocation,
  useRouter,
  useRouterState,
} from "@tanstack/react-router";
import { useEffect, useSyncExternalStore } from "react";

import {
  type BackTarget,
  type HistoryEntry,
  linkPreviousScreen,
  type PreviousScreen,
  resolveBackTarget,
  type ScreenLink,
} from "@/client/lib/back-target";

// 今の画面の名前。`useDocumentTitle` が、画面を描くたびに知らせる。
let currentTitle: string | undefined;

// 履歴の項目の鍵(`__TSR_key`)ごとの、その項目へ移る直前の画面。
// モジュールに持つので、読み込み直すと空に戻る。そのときの「戻る」は上の階層へ移る。
const previousScreens = new Map<string, PreviousScreen>();
const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

type Router = ReturnType<typeof useRouter>;

function toEntry(location: ParsedLocation): HistoryEntry {
  return {
    key: location.state.__TSR_key,
    index: location.state.__TSR_index,
    href: location.href,
  };
}

// ブラウザが今表示している履歴の項目の鍵。ブラウザが自分で足した項目(ページ内のリンクなど)では無い。
function shownEntryKey(): string | undefined {
  const state: unknown = window.history.state;
  if (typeof state !== "object" || state === null || !("__TSR_key" in state)) {
    return undefined;
  }
  return typeof state.__TSR_key === "string" ? state.__TSR_key : undefined;
}

// 位置が表す画面。ルートの直下のルートと、そのパラメーターで決める。
// タブを持つページ(プロダクトのページ、作業項目の詳細)は、タブを子のルートにしているので、どのタブでも同じ画面になる。
function screenOf(router: Router, location: ParsedLocation): string {
  const page = router.matchRoutes(location).at(1);
  return page === undefined
    ? location.pathname
    : `${page.routeId} ${JSON.stringify(page.params)}`;
}

/**
 * 今の画面の名前を覚える。次の画面へ移ったとき、その画面の「戻る」の名前になる。
 *
 * @param title 画面の見出し。
 */
export function rememberScreenTitle(title: string): void {
  currentTitle = title;
}

/**
 * 画面を移るたびに、移る先の履歴の項目へ、直前の画面を結び付ける。アプリの枠で1度だけ呼ぶ。
 *
 * 移り始め(`onBeforeNavigate`)に記録する。このときは、まだ前の画面が出ていて、その名前を覚えているため。
 */
export function useTrackPreviousScreens(): void {
  const router = useRouter();

  useEffect(
    () =>
      router.subscribe("onBeforeNavigate", ({ fromLocation, toLocation }) => {
        const from =
          fromLocation === undefined ? undefined : toEntry(fromLocation);
        const to = toEntry(toLocation);
        // 新しく開くときは、ルーターがブラウザの履歴へ書き込むのを次のマイクロタスクまで遅らせるので、
        // ブラウザはまだ今の項目を表示している。移る先の項目を表示しているなら、履歴をたどって着いた。
        const traversal = to.key !== undefined && to.key === shownEntryKey();
        const update = linkPreviousScreen(
          from,
          { ...to, traversal },
          currentTitle,
          from?.key === undefined ? undefined : previousScreens.get(from.key),
          fromLocation !== undefined &&
            screenOf(router, fromLocation) === screenOf(router, toLocation),
        );
        if (update === undefined) return;
        if (update.previous === undefined) {
          previousScreens.delete(update.key);
        } else {
          previousScreens.set(update.key, update.previous);
        }
        for (const listener of listeners) listener();
      }),
    [router],
  );
}

/**
 * 今の画面の「戻る」の行き先と名前を返す。
 *
 * 解決済みの位置(`resolvedLocation`)の項目を見る。読み込みの間は前の画面を出したまま待つので、
 * 移る先の位置を見ると、前の画面の「戻る」の名前が先に替わって見えるため。
 *
 * @param parent 直前の画面がわからないときに移る、上の階層。
 * @returns 直前の画面がわかれば、そこへ履歴を戻る行き先。わからなければ上の階層。
 */
export function useBackTarget(parent: ScreenLink): BackTarget {
  const key = useRouterState({
    select: (state) => state.resolvedLocation?.state.__TSR_key,
  });
  const previous = useSyncExternalStore(subscribe, () =>
    key === undefined ? undefined : previousScreens.get(key),
  );
  return resolveBackTarget(previous, parent);
}
