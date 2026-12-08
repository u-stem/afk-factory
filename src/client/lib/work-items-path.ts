import { isListViewPath } from "@/client/lib/list-tabs";

// 作業項目の詳細のパス(説明のタブと実行のタブ)。末尾の `/` は許す。
const DETAIL_PATH = /^\/items\/[^/]+(?:\/runs)?\/?$/;

/**
 * パスが、サイドバーの「作業項目」に属する画面かを決める。
 *
 * 一覧の4つのタブ(`/attention`、`/auto`、`/held`、`/done`)と、タブを決める前の `/`、
 * 作業項目の詳細のどちらのタブ(`/items/$id` と `/items/$id/runs`)も含む。
 *
 * @param pathname 比べるパス。末尾の `/` は除いて比べる。
 * @returns 「作業項目」を選ばれた状態にするなら true。
 */
export function isWorkItemsPath(pathname: string): boolean {
  return isListViewPath(pathname, "") || DETAIL_PATH.test(pathname);
}
