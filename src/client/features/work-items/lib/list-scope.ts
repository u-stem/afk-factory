/** 一覧に並べる範囲。プロダクトのページと、フィルターが絞る。 */
export type ListScope = {
  /** 絞るプロダクトの ID(効いているプロダクトで比べる)。undefined なら絞らない。 */
  readonly productId: string | undefined;
  /** フィルターに当たる、終わっていないタスクの ID。フィルターをかけていなければ undefined。 */
  readonly matches: ReadonlySet<string> | undefined;
};

/**
 * タスクが、一覧に並べる範囲に入るかを決める。
 *
 * @param item 調べるタスク。
 * @param scope 並べる範囲。
 */
export function isInScope(
  item: { readonly id: string; readonly productId: string | null },
  { productId, matches }: ListScope,
): boolean {
  return (
    (productId === undefined || item.productId === productId) &&
    (matches === undefined || matches.has(item.id))
  );
}
