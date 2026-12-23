/** ドキュメントのページのルートの ID。共有の部品は、ルーターを import できないので、文字で持つ。 */
const DOCS_PAGE_ROUTE = "/docs/$page";

/** ルーターの状態のうち、描いている画面を決めるのに読むもの。 */
type ShownRoute = { readonly routeId: string; readonly status: string };

/**
 * ドキュメントのページを読んでいるかを決める。
 *
 * ドキュメントへ移るリンクとコマンドは、読んでいる間は動かさない。根(`/docs`)へ移ると、最初のページへ置き換わり、読んでいたページを失うため。
 * ないページ(`/docs/nope`)の「見つかりません」の画面では、偽にする。そこからは、最初のページへ移れるようにするため。
 *
 * @param matches 今のルートの並び(`useRouterState` の `matches`)。
 */
export function isReadingDocs(matches: readonly ShownRoute[]): boolean {
  return matches.some(
    (match) => match.routeId === DOCS_PAGE_ROUTE && match.status === "success",
  );
}
