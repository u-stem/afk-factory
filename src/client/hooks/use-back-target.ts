import {
  type ParsedLocation,
  useRouter,
  useRouterState,
} from "@tanstack/react-router";
import { useEffect, useSyncExternalStore } from "react";

import {
  type BackTarget,
  consumeUnlinkMark,
  type HistoryEntry,
  linkPreviousScreen,
  type PreviousScreen,
  resolveBackTarget,
  retitleScreens,
  screenKey,
  type ScreenLink,
} from "@/client/lib/back-target";
import { subscribeNavigationStart } from "@/client/lib/navigation-start";

// 今の画面の名前。`useDocumentTitle` が、画面を描くたびに知らせる。
let currentTitle: string | undefined;

// 履歴の項目の鍵(`__TSR_key`)ごとの、その項目へ移る直前の画面。
// モジュールに持つので、読み込み直すと空に戻る。そのときの「戻る」は上の階層へ移る。
const previousScreens = new Map<string, PreviousScreen>();
const listeners = new Set<() => void>();
// 次に移るときに、直前の画面を結び付けない移る先のパス。そのパスへ移り始めたときに1度だけ使う(consumeUnlinkMark)。
let unlinkedPath: string | undefined;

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

function screenOf(router: Router, location: ParsedLocation): string {
  return screenKey(router.matchRoutes(location), location.pathname);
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
 * 覚えた直前の画面の名前を、付け直す。画面の見出しが変わったとき(プロダクトの名前を変えたときなど)に呼ぶ。
 *
 * 覚えた名前は、その画面を離れたときの見出しなので、後で見出しが変わっても、そのままでは古い名前が「戻る」に残るため。
 * 名前が変わる画面があったときだけ、「戻る」に知らせる(`retitleScreens`)。
 *
 * @param retitle 覚えた画面の行き先(パス、クエリ、ハッシュ)から、今の名前を返す関数。undefined を返した画面は、名前を変えない。
 */
export function retitleRememberedScreens(
  retitle: (href: string) => string | undefined,
): void {
  const changes = retitleScreens(previousScreens, retitle);
  if (changes.length === 0) return;
  for (const [key, screen] of changes) previousScreens.set(key, screen);
  for (const listener of listeners) listener();
}

/**
 * 次に `pathname` の画面へ移るとき、今の画面を、直前の画面として結び付けない。その画面の「戻る」は、上の階層へ移る。
 *
 * 移る先が、今の画面と関わらない画面のときに、移る直前に呼ぶ。
 * 例: 作ったプロダクトの設定へ移るとき。作る前の画面へ戻ると、どのプロダクトの設定かが食い違うため。
 * 移れなかったときは印が残るが、後でそのパスを開いたときも、上の階層へ戻るだけである。
 *
 * @param pathname 移る先のパス。
 */
export function unlinkNextScreen(pathname: string): void {
  unlinkedPath = pathname;
}

/**
 * 画面を移るたびに、移る先の履歴の項目へ、直前の画面を結び付ける。アプリの枠で1度だけ呼ぶ。
 *
 * 移り始め(`subscribeNavigationStart`)に記録する。このときは、まだ前の画面が出ていて、その名前を覚えているため。
 * 置き換え(`redirect`)が起きる移動では、2度記録する。置き換える前の先は、置き換えで履歴の項目の鍵が替わるので使われず、
 * 置き換えた後の先に、移る前の画面が結び付く。どちらも、移る前の画面は変わらない。
 */
export function useTrackPreviousScreens(): void {
  const router = useRouter();

  useEffect(
    () =>
      subscribeNavigationStart(router, ({ fromLocation, toLocation }) => {
        const from =
          fromLocation === undefined ? undefined : toEntry(fromLocation);
        const to = toEntry(toLocation);
        // 新しく開くときは、ルーターがブラウザの履歴へ書き込むのを次のマイクロタスクまで遅らせるので、
        // ブラウザはまだ今の項目を表示している。移る先の項目を表示しているなら、履歴をたどって着いた。
        const traversal = to.key !== undefined && to.key === shownEntryKey();
        const { unlinked, mark } = consumeUnlinkMark(
          unlinkedPath,
          toLocation.pathname,
        );
        unlinkedPath = mark;
        const update = linkPreviousScreen(
          from,
          { ...to, traversal, unlinked },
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
