import { isOnScreen } from "@/client/lib/arrival-focus";
import type { WorkItemStatus } from "@/shared/api-types";
import { isFinished } from "@/shared/work-item-sections";

/**
 * タスクを並べる画面。
 *
 * - `open`: タスクの一覧。終わっていないタスクと、最近終了したもの
 * - `history`: 履歴。終わったタスク
 */
export type ListView = "open" | "history";

const VIEW_PATHS = {
  open: "",
  history: "/history",
} as const satisfies Record<ListView, string>;

/**
 * タスクを並べる画面のパスを作る。
 *
 * @param view 画面。
 * @param base 一覧の根のパス。全体の一覧は空、プロダクトのページは `/products/<ID>`。
 */
export function listPath(view: ListView, base = ""): string {
  return `${base}${VIEW_PATHS[view]}` || "/";
}

/**
 * タスクが並ぶ画面を決める。終わったタスクは履歴、ほかは一覧である。
 *
 * @param status タスクの状態。
 */
export function listViewOfStatus(status: WorkItemStatus): ListView {
  return isFinished(status) ? "history" : "open";
}

/**
 * パスが、一覧か履歴かを決める。末尾の `/` は除いて比べる。
 *
 * @param pathname 比べるパス。
 * @param base 一覧の根のパス。全体の一覧は空、プロダクトのページは `/products/<ID>`。
 */
export function isListViewPath(pathname: string, base: string): boolean {
  return (
    isOnScreen(pathname, listPath("open", base)) ||
    isOnScreen(pathname, listPath("history", base))
  );
}

/**
 * 一覧へ移るリンクを押したとき、動かさないかを決める。
 *
 * 動かさないのは、開いている画面(解決済み)も、移る先として待っている画面も、そのリンクの一覧のときだけ。
 * 別の画面へ移るのを待っているときは、動かすと、その移動が済んでしまうため。
 *
 * @param resolvedPath 開いている画面のパス。読み込みが済んでいなければ undefined。
 * @param targetPath 今の移る先のパス。移っていなければ、開いている画面と同じ。
 * @param base 一覧の根のパス。全体の一覧は空、プロダクトのページは `/products/<ID>`。
 */
export function staysOnList(
  resolvedPath: string | undefined,
  targetPath: string,
  base: string,
): boolean {
  const path = listPath("open", base);
  return (
    resolvedPath !== undefined &&
    isOnScreen(resolvedPath, path) &&
    isOnScreen(targetPath, path)
  );
}

// 全体の一覧と履歴、どれかのプロダクトの一覧と履歴のパス。
const LIST_PATH = /^(?:\/products\/([^/]+))?(\/history)?\/?$/;

/**
 * 開いているパスから、どの一覧のどの画面かを読む。
 *
 * @param pathname 開いているパス。問い合わせとハッシュは含めない。末尾の `/` は問わない。
 * @returns プロダクトの ID(全体の一覧なら undefined)と画面。どちらの画面でもなければ undefined。
 */
export function parseListPath(
  pathname: string,
):
  | { readonly productId: string | undefined; readonly view: ListView }
  | undefined {
  const match = LIST_PATH.exec(pathname);
  return match === null
    ? undefined
    : {
        productId: match[1],
        view: match[2] === undefined ? "open" : "history",
      };
}

/**
 * パスが、全体かどれかのプロダクトの、一覧か履歴かを決める。末尾の `/` は問わない。
 *
 * @param pathname 比べるパス。問い合わせとハッシュは含めない。
 */
export function isListPath(pathname: string): boolean {
  return LIST_PATH.test(pathname);
}
