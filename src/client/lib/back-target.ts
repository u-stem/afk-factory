/** 画面へのリンクの、名前(見出し)と行き先。 */
export type ScreenLink = { readonly title: string; readonly href: string };

/** 履歴の1つの項目。TanStack Router が `history.state` に置く値から作る。 */
export type HistoryEntry = {
  /** 項目を見分ける値(`__TSR_key`)。ブラウザが自分で足した項目(ページ内のリンクなど)では、読むたびに変わるか、無い。 */
  readonly key: string | undefined;
  /** 履歴の中の位置(`__TSR_index`)。 */
  readonly index: number;
  readonly href: string;
};

/** 「戻る」の行き先と名前。`viaHistory` なら、ブラウザの「戻る」と同じく履歴を1つ戻る。 */
export type BackTarget = ScreenLink & { readonly viaHistory: boolean };

/**
 * 画面を移るときに、移る先の履歴の項目へ、直前の画面を結び付けるかを決める。
 *
 * 1つ先の項目へ移る(新しく開く、ブラウザの「進む」)ときは、今の画面を、移る先の直前の画面にする。
 * その項目から履歴を1つ戻ると、今の画面に着くため。
 * 同じ位置の項目へ置き換えるときは、今の項目の直前の画面を引き継ぐ。置き換えても、1つ前の項目は変わらないため。
 * 戻るとき、離れた位置へ飛ぶとき、鍵のない項目へ移るときは、何も変えない。
 *
 * @param from 今の項目。最初の読み込みでは undefined。
 * @param to 移る先の項目。
 * @param fromTitle 今の画面の名前。まだ知らなければ undefined。
 * @param fromPrevious 今の項目に結び付けてある直前の画面。
 * @returns 移る先の項目の鍵と、結び付ける直前の画面(undefined なら結び付けを消す)。何も変えないときは undefined。
 */
export function linkPreviousScreen(
  from: HistoryEntry | undefined,
  to: HistoryEntry,
  fromTitle: string | undefined,
  fromPrevious: ScreenLink | undefined,
):
  | { readonly key: string; readonly previous: ScreenLink | undefined }
  | undefined {
  if (from === undefined || to.key === undefined || to.key === from.key) {
    return undefined;
  }
  if (to.index === from.index + 1) {
    return {
      key: to.key,
      previous:
        fromTitle === undefined
          ? undefined
          : { title: fromTitle, href: from.href },
    };
  }
  if (to.index === from.index) return { key: to.key, previous: fromPrevious };
  return undefined;
}

/**
 * 「戻る」の行き先と名前を決める。
 *
 * @param previous 今の項目に結び付けてある直前の画面。直接開いたときと、読み込み直した後は undefined。
 * @param parent 直前の画面がわからないときに移る、上の階層。
 * @returns 直前の画面がわかれば、そこへ履歴を戻る行き先。わからなければ上の階層。
 */
export function resolveBackTarget(
  previous: ScreenLink | undefined,
  parent: ScreenLink,
): BackTarget {
  return previous === undefined
    ? { ...parent, viaHistory: false }
    : { ...previous, viaHistory: true };
}
