import { isListViewPath } from "@/client/lib/list-paths";

// タスクの詳細のパス(説明、調査結果、状況、作業ログのタブ)。末尾の `/` は許す。
const DETAIL_PATH = /^\/items\/[^/]+(?:\/(?:runs|result|log))?\/?$/;

/**
 * パスが、サイドバーの「タスク」に属する画面かを決める。
 *
 * 一覧(`/`)と履歴(`/history`)、タスクの詳細のどのタブ(`/items/$id`、`/items/$id/result`、`/items/$id/runs`、`/items/$id/log`)も含む。
 *
 * @param pathname 比べるパス。末尾の `/` は除いて比べる。
 * @returns 「タスク」を選ばれた状態にするなら true。
 */
export function isWorkItemsPath(pathname: string): boolean {
  return isListViewPath(pathname, "") || DETAIL_PATH.test(pathname);
}
