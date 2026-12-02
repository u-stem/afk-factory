/**
 * 印(`data-arrival-focus`)の値のうち、どこから来ても受けることを表すもの。
 *
 * 印を値なしで書いても、この値として読まれる。
 */
export const ANY_ARRIVAL = "";

/** 画面を移った後に、フォーカスをどこへ移すか。`marked` の `index` は、印の付いた要素の文書の順の位置。 */
export type ArrivalFocus =
  | { readonly kind: "keep" }
  | { readonly kind: "heading" }
  | { readonly kind: "marked"; readonly index: number };

/**
 * 画面を移った後に、フォーカスを移す先を決める。
 *
 * 印(`data-arrival-focus`)の値が `ANY_ARRIVAL` の要素は、どこから来ても受ける。
 * 値がパスの要素は、そのパスの画面から来たときだけ受ける。
 * 受ける要素がいくつもあれば、文書の順で最初のものにする。なければ見出しへ移す。
 * パスは、末尾の `/` を除いて比べる。
 *
 * @param before 移る前の解決済みのパス。最初の読み込みが終わる前は undefined。
 * @param after 移った後の解決済みのパス。同じパスのままの更新かを見分けるためだけに使う。undefined なら動かさない。
 * @param marks 本文の中で印の付いた要素の、印の値。文書の順に並べる。
 * @returns 移る前か後のパスがないか、パスが変わらないときは `keep`(動かさない)。
 *   受ける要素があれば `marked`。`index` は `marks` の位置で、受ける要素のうち文書の順で最初のもの。
 *   受ける要素がなければ `heading`(見出しへ移す)。
 */
export function decideArrivalFocus(
  before: string | undefined,
  after: string | undefined,
  marks: readonly string[],
): ArrivalFocus {
  if (before === undefined || after === undefined) return { kind: "keep" };
  const left = withoutTrailingSlash(before);
  if (left === withoutTrailingSlash(after)) return { kind: "keep" };
  const index = marks.findIndex(
    (mark) => mark === ANY_ARRIVAL || withoutTrailingSlash(mark) === left,
  );
  return index === -1 ? { kind: "heading" } : { kind: "marked", index };
}

// 直接開いた URL は、末尾の `/` が付いたまま解決済みのパスになる。
// ルーターは末尾の `/` の有無だけが違う URL を書き換えないため(Transitioner の trimPathRight での比べ方)。
// 印の値も、末尾の `/` の有無を問わずに比べられるよう、両方を揃える。
// 比べるためだけの形なので、ルート(`/`)は空になる。両方を同じ規則で揃えるので、比べた結果は変わらない。
function withoutTrailingSlash(path: string) {
  return path.replace(/\/+$/, "");
}
