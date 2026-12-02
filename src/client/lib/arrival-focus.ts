/** 画面を移った後に、フォーカスをどこへ移すか。`marked` の `index` は、印の付いた要素の文書の順の位置。 */
export type ArrivalFocus =
  | { readonly kind: "keep" }
  | { readonly kind: "heading" }
  | { readonly kind: "marked"; readonly index: number };

/**
 * 画面を移った後に、フォーカスを移す先を決める。
 *
 * 印(`data-arrival-focus`)の値が空の要素は、どこから来ても受ける。
 * 値がパスの要素は、そのパスの画面から来たときだけ受ける。
 * 受ける要素がいくつもあれば、文書の順で最初のものにする。なければ見出しへ移す。
 *
 * @param before 移る前の解決済みのパス。最初の読み込みが終わる前は undefined。
 * @param after 移った後の解決済みのパス。
 * @param marks 本文の中で印の付いた要素の、印の値。文書の順に並べる。
 * @returns 移る前のパスがないか、パスが変わらないときは `keep`(動かさない)。
 */
export function decideArrivalFocus(
  before: string | undefined,
  after: string | undefined,
  marks: readonly string[],
): ArrivalFocus {
  if (before === undefined || before === after) return { kind: "keep" };
  const index = marks.findIndex((mark) => mark === "" || mark === before);
  return index === -1 ? { kind: "heading" } : { kind: "marked", index };
}
