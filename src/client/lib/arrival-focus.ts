/**
 * 印(`data-arrival-focus`)の値のうち、どこから来ても受けることを表すもの。
 *
 * 印を値なしで書いても、この値として読まれる。
 */
export const ANY_ARRIVAL = "";

/**
 * 履歴を戻って着いたかを答える。リンクで進んだときと、履歴を進んだときは false である。
 *
 * 作業項目の詳細どうしのように、互いにリンクする画面では、直前の画面のパスだけでは、戻ったのか進んだのかを見分けられない。
 *
 * @param before 移る前の画面の、履歴の中の位置。まだ解決していなければ undefined。
 * @param after 移った後の画面の、履歴の中の位置。
 */
export function wentBack(
  before: number | undefined,
  after: number | undefined,
): boolean {
  return before !== undefined && after !== undefined && after < before;
}

/** 画面を移った後に、フォーカスをどこへ移すか。`marked` の `index` は、印の付いた要素の文書の順の位置。 */
export type ArrivalFocus =
  | { readonly kind: "keep" }
  | { readonly kind: "heading" }
  | { readonly kind: "marked"; readonly index: number };

/**
 * 画面を移った後に、フォーカスを移す先を決める。
 *
 * 印(`data-arrival-focus`)の値が `ANY_ARRIVAL` の要素は、どこから来ても受ける。
 * 値がパスの要素は、そのパスの画面か、その下のタブ(`/items/a` に対する `/items/a/runs`)から来たときだけ受ける。
 * 値には、パスを空白で区切って複数書ける。どれか1つに当たれば受ける(3つ以上のタブの、選ばれたタブが、ほかのタブから来たときに受けるため)。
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
  if (!movedToAnotherScreen(before, after)) return { kind: "keep" };
  const index = marks.findIndex((mark) =>
    mark
      .split(" ")
      .some(
        (screen) => screen === ANY_ARRIVAL || isScreenOrTabOf(before, screen),
      ),
  );
  return index === -1 ? { kind: "heading" } : { kind: "marked", index };
}

/**
 * 2つのパスの間で、別の画面へ移ったかを決める。末尾の `/` は除いて比べる。
 *
 * 枠が着いた画面へフォーカスを移すか(`decideArrivalFocus`)と、
 * 閉じたダイアログ、パレット、引き出しが開く前の要素へフォーカスを戻すかの両方を、これで決める。
 * 同じ規則にしないと、どちらも移さずにフォーカスが行き場を失うか、両方が移して後の方が先の方を上書きする。
 *
 * @param before 移る前のパス。閉じる部品では、開いたときのパス。
 * @param after 移った後のパス。閉じる部品では、閉じ終えたときのパス。
 */
export function movedToAnotherScreen(before: string, after: string): boolean {
  return withoutTrailingSlash(before) !== withoutTrailingSlash(after);
}

/**
 * 今のパスが、指定した画面のパスかを決める。比べ方は `movedToAnotherScreen` と同じで、末尾の `/` は除く。
 *
 * 待つ間に画面を移っていないかを、処理の後で確かめるときに使う。
 *
 * @param pathname 今のパス。
 * @param screen 画面のパス。
 */
export function isOnScreen(pathname: string, screen: string): boolean {
  return !movedToAnotherScreen(pathname, screen);
}

/**
 * 移す先が読み上げに戻るのを待った後に、まだフォーカスを移してよいかを決める。
 *
 * 待つ間に、利用者か別の部品がフォーカスを動かしていれば、移さない。後から引き戻すと、その操作を邪魔するため。
 * フォーカスが行き場を失っただけ(閉じたダイアログや引き出しと一緒に、フォーカスのあった要素が外れた)なら、移す。
 * 要素の型は問わない。比べるのは同じものかどうかだけである。
 *
 * @param state.startedOn 待ち始めたときに、フォーカスのあった要素。
 * @param state.now 待ち終えたときに、フォーカスのある要素。
 * @param state.nowLost 今のフォーカスが、行き場を失っているか(決め方は `cannotHoldFocus`)。
 * @param state.movedDuringWait 待つ間に、どこかの要素がフォーカスを受けたか。
 * @returns 待つ間にフォーカスを受けた要素がなく、今のフォーカスが待ち始めと同じか、行き場を失っているときだけ true。
 */
export function shouldFocusAfterWait<T>(state: {
  startedOn: T | null;
  now: T | null;
  nowLost: boolean;
  movedDuringWait: boolean;
}): boolean {
  if (state.movedDuringWait) return false;
  return state.nowLost || state.now === state.startedOn;
}

/**
 * 今のパスが、指定した画面か、その下のタブ(`/items/a` に対する `/items/a/runs`)かを決める。末尾の `/` は除いて比べる。
 *
 * 根(`/`)は、根だけに当てる。どのパスも `/` の下にあるため。
 *
 * @param pathname 今のパス。
 * @param screen 画面のパス。
 */
export function isScreenOrTabOf(pathname: string, screen: string): boolean {
  const path = withoutTrailingSlash(pathname);
  const top = withoutTrailingSlash(screen);
  return path === top || (top !== "" && path.startsWith(`${top}/`));
}

// 直接開いた URL は、末尾の `/` が付いたまま解決済みのパスになる。
// ルーターは末尾の `/` の有無だけが違う URL を書き換えないため(Transitioner の trimPathRight での比べ方)。
// 印の値も、末尾の `/` の有無を問わずに比べられるよう、両方を揃える。
// 比べるためだけの形なので、ルート(`/`)は空になる。両方を同じ規則で揃えるので、比べた結果は変わらない。
function withoutTrailingSlash(path: string) {
  return path.replace(/\/+$/, "");
}
