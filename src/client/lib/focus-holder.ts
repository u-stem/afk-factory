/** フォーカスを持てるかを決めるのに使う、要素の性質。DOM の `Element` が満たす。 */
export type FocusCandidate = {
  readonly isConnected: boolean;
  closest(selectors: string): unknown;
};

/**
 * その要素が、フォーカスを持てないかを決める。フォーカスが行き場を失ったかと、戻す先がもうないかの両方に使う。
 *
 * 持てないとみなすのは、要素がないとき、body のとき、文書から外れたとき、
 * 押せなくした祖先(`inert`)の中にあるとき、閉じる動きの途中のダイアログ(引き出しを含む)の中にあるとき。
 * `inert` の中の要素は、`focus()` を呼んでも受けない。
 * 閉じる途中のダイアログの中の要素は、すぐに外れて、フォーカスが body に落ちる。
 *
 * @param element 調べる要素。今フォーカスのある要素か、フォーカスを戻す先の要素。
 * @param body 文書の body。フォーカスが行き場を失うと、ここへ落ちる。
 */
export function cannotHoldFocus<T extends FocusCandidate>(
  element: T | null,
  body: T,
): boolean {
  return (
    element === null ||
    element === body ||
    !element.isConnected ||
    element.closest("[inert]") !== null ||
    element.closest('[role="dialog"][data-state="closed"]') !== null
  );
}
