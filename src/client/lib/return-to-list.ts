import { isOnScreen } from "@/client/lib/arrival-focus";
import type { BackTarget } from "@/client/lib/back-target";

type ListPath = "/proposals" | "/scheduled-checks";

/** ルーターのうち、戻るのに使う部分。 */
type Router = {
  readonly state: { readonly location: { readonly pathname: string } };
  readonly history: { readonly go: (steps: number) => void };
  readonly subscribe: (event: "onResolved", listener: () => void) => () => void;
  readonly navigate: (to: {
    readonly to: ListPath;
    readonly replace: true;
  }) => Promise<void>;
  readonly invalidate: () => Promise<void>;
};

// 履歴を戻り、着いた画面の読み込みが終わるまで待つ。
function goBack(router: Router, steps: number): Promise<void> {
  return new Promise((resolve) => {
    const stop = router.subscribe("onResolved", () => {
      stop();
      resolve();
    });
    router.history.go(-steps);
  });
}

/**
 * 詳細で決めた後に、一覧へ戻る。一覧の読み込みは、移動の中で終わる。
 *
 * 一覧から来ていれば、ブラウザの「戻る」と同じく戻り、流した位置を保つ。続けて次を決められるようにするため。
 * 直接開いていれば、詳細の履歴を、一覧で置き換える。
 * 決めている間にほかの画面へ移っていたら、その画面から動かさず、読み直すだけにする。
 *
 * @param router ルーター。
 * @param screens `detail` は決めていた詳細のパス、`list` は戻る一覧のパス。
 * @param back 詳細の「戻る」の行き先(`useBackTarget`)。
 */
export async function returnToList(
  router: Router,
  screens: {
    readonly detail: string;
    readonly list: ListPath;
  },
  back: BackTarget,
): Promise<void> {
  const { detail, list } = screens;
  if (!isOnScreen(router.state.location.pathname, detail)) {
    await router.invalidate().catch(() => undefined);
    return;
  }
  if (back.historySteps !== undefined && isOnScreen(back.href, list)) {
    await goBack(router, back.historySteps);
    return;
  }
  await router.navigate({ to: list, replace: true }).catch(() => undefined);
}
