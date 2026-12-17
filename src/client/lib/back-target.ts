import { isOnScreen } from "@/client/lib/arrival-focus";

/** 画面へのリンクの、名前(見出し)と行き先。 */
export type ScreenLink = { readonly title: string; readonly href: string };

/** 履歴の1つの項目。TanStack Router が `history.state` に置く値から作る。 */
export type HistoryEntry = {
  /** 項目を見分ける値(`__TSR_key`)。ブラウザが自分で足した項目(ページ内のリンクなど)では、読むたびに変わるか、無い。 */
  readonly key: string | undefined;
  /** 履歴の中の位置(`__TSR_index`)。 */
  readonly index: number;
  /** 項目の URL の、パス、クエリ、ハッシュ(`#` から)をつないだもの(`ParsedLocation.href`)。オリジンは含まない。 */
  readonly href: string;
};

/** 履歴の項目に結び付ける直前の画面。`steps` は、その画面の項目まで履歴をいくつ戻るか。 */
export type PreviousScreen = ScreenLink & { readonly steps: number };

/** 「戻る」の行き先と名前。`historySteps` があれば、ブラウザの「戻る」と同じく、履歴をその数だけ戻る。 */
export type BackTarget = ScreenLink & {
  readonly historySteps: number | undefined;
};

/**
 * 画面を移るときに、移る先の履歴の項目へ、直前の画面を結び付けるかを決める。
 *
 * 1つ先の新しい項目へ移る(新しく開く)ときは、今の画面を、移る先の直前の画面にする。
 * その項目から履歴を1つ戻ると、今の画面に着くため。
 * ただし、同じページのほかのタブ(作業項目の詳細の説明、状況、作業ログ、一覧の要対応、自動、保留、終了)へ移るときは、今の項目の直前の画面を、1つ遠くなったものとして引き継ぐ。
 * タブは同じ画面の中の切り替えなので、「戻る」は、ページを開く前の画面を指したままにするため。
 * 同じ位置の項目へ置き換えるときは、今の項目の直前の画面を引き継ぐ。置き換えても、1つ前の項目は変わらないため。
 * 戻るとき、離れた位置へ飛ぶとき、鍵のない項目へ移るときは、何も変えない。
 *
 * 履歴をたどって、もとからある項目へ移る(ブラウザの「戻る」「進む」)ときも、何も変えない。
 * その項目は、開いたときに結び付けてあるか、読み込み直して分からないかのどちらかであるため。
 * また、ブラウザが自分で足した項目(ページ内のリンクなど)は位置が 0 と読まれるので、そこからたどったときの位置の差は当てにならない。
 *
 * @param from 今の項目。最初の読み込みでは undefined。
 * @param to 移る先の項目。`traversal` は、履歴をたどって、もとからある項目へ移るか。
 *   `unlinked` は、移る先を、今の画面と関わらない画面として開くか(作ったプロダクトの設定へ移るとき)。そのときは、直前の画面を結び付けない。
 * @param fromTitle 今の画面の名前。まだ知らなければ undefined。
 * @param fromPrevious 今の項目に結び付けてある直前の画面。
 * @param sameScreen 今の項目と移る先が、同じページのタブどうしか。
 * @returns 移る先の項目の鍵と、結び付ける直前の画面(undefined なら結び付けを消す)。何も変えないときは undefined。
 */
export function linkPreviousScreen(
  from: HistoryEntry | undefined,
  to: HistoryEntry & {
    readonly traversal: boolean;
    readonly unlinked?: boolean;
  },
  fromTitle: string | undefined,
  fromPrevious: PreviousScreen | undefined,
  sameScreen: boolean,
):
  | { readonly key: string; readonly previous: PreviousScreen | undefined }
  | undefined {
  if (
    from === undefined ||
    to.key === undefined ||
    to.key === from.key ||
    to.traversal
  ) {
    return undefined;
  }
  if (to.index === from.index + 1 && sameScreen) {
    return {
      key: to.key,
      previous:
        fromPrevious === undefined
          ? undefined
          : { ...fromPrevious, steps: fromPrevious.steps + 1 },
    };
  }
  if (to.index === from.index + 1) {
    return {
      key: to.key,
      previous:
        fromTitle === undefined || to.unlinked === true
          ? undefined
          : { title: fromTitle, href: from.href, steps: 1 },
    };
  }
  if (to.index === from.index) return { key: to.key, previous: fromPrevious };
  return undefined;
}

/**
 * 移り始めに、直前の画面を結び付けない印(`unlinkNextScreen`)を使うかを決める。印は、そのパスへ移るときに1度だけ使う。
 *
 * 末尾の `/` は除いて比べる。
 *
 * @param mark 結び付けない移る先のパス。印がなければ undefined。
 * @param pathname 移る先のパス。
 * @returns `unlinked` は、この移動で直前の画面を結び付けないか(`linkPreviousScreen` の `to.unlinked`)。
 *   `mark` は、この後に残す印。使ったら undefined、使わなければそのまま。
 */
export function consumeUnlinkMark(
  mark: string | undefined,
  pathname: string,
): { readonly unlinked: boolean; readonly mark: string | undefined } {
  const unlinked = mark !== undefined && isOnScreen(pathname, mark);
  return { unlinked, mark: unlinked ? undefined : mark };
}

/**
 * 画面の移り始めに、移る先の履歴の項目へ、直前の画面を結び付ける(`linkPreviousScreen`)。結び付けない印(`consumeUnlinkMark`)も使う。
 *
 * 1度の移動で2度呼ばれることがある。置き換え(`redirect`)が起きる移動は、置き換える前の先と、置き換えた後の先で呼ぶ。
 * どちらも `from` は移る前の画面のままで、置き換えた後の項目は、同じ位置で、別の鍵を持つ。
 * そのため、置き換えた後の項目にも、移る前の画面が結び付く。置き換える前の項目の鍵は、使われないまま残る。
 *
 * @param screens 履歴の項目の鍵ごとの、直前の画面。結び付けたとき、これを書き換える。
 * @param unlinkMark 結び付けない印(`unlinkNextScreen`)の、移る先のパス。なければ undefined。
 * @param move 今の移動。`from` は今の項目(最初の読み込みでは undefined)、`to` は移る先の項目。
 *   `toPathname` は移る先のパス。`traversal` は、履歴をたどって、もとからある項目へ移るか。
 *   `fromTitle` は今の画面の名前。`sameScreen` は、今の項目と移る先が、同じページのタブどうしか。
 * @returns `mark` は、この後に残す印。`changed` は、`screens` を書き換えたか。
 */
export function recordNavigationStart(
  screens: Map<string, PreviousScreen>,
  unlinkMark: string | undefined,
  move: {
    readonly from: HistoryEntry | undefined;
    readonly to: HistoryEntry;
    readonly toPathname: string;
    readonly traversal: boolean;
    readonly fromTitle: string | undefined;
    readonly sameScreen: boolean;
  },
): { readonly mark: string | undefined; readonly changed: boolean } {
  const { unlinked, mark } = consumeUnlinkMark(unlinkMark, move.toPathname);
  const update = linkPreviousScreen(
    move.from,
    { ...move.to, traversal: move.traversal, unlinked },
    move.fromTitle,
    move.from?.key === undefined ? undefined : screens.get(move.from.key),
    move.sameScreen,
  );
  if (update === undefined) return { mark, changed: false };
  if (update.previous === undefined) {
    screens.delete(update.key);
  } else {
    screens.set(update.key, update.previous);
  }
  return { mark, changed: true };
}

/**
 * 位置が表す画面を見分ける鍵を作る。2つの位置の鍵が同じなら、同じページのタブどうしである(`linkPreviousScreen` の `sameScreen`)。
 *
 * ルートの直下のマッチ(ページのルート)と、そのパラメーターで決める。
 * タブを持つページ(作業項目の詳細、全体の一覧、プロダクトのページ)は、タブを子のルートにしているので、どのタブでも同じ鍵になる。
 * プロダクトの設定は、ルートの直下の別のルートなので、プロダクトのページと別の画面になる。
 *
 * @param matches ルーターが位置に合わせたマッチ。根から順。
 * @param pathname 位置のパス。ページのルートに合わないとき(404 の画面など)は、パスで見分ける。
 * @returns 画面の鍵。
 */
export function screenKey(
  matches: readonly {
    readonly routeId: string;
    readonly params: Readonly<Record<string, unknown>>;
  }[],
  pathname: string,
): string {
  const page = matches[1];
  return page === undefined
    ? pathname
    : `${page.routeId} ${JSON.stringify(page.params)}`;
}

/**
 * 「戻る」の行き先と名前を決める。
 *
 * @param previous 今の項目に結び付けてある直前の画面。直接開いたときと、読み込み直した後は undefined。
 * @param parent 直前の画面がわからないときに移る、上の階層。
 * @returns 直前の画面がわかれば、そこへ履歴を戻る行き先。わからなければ上の階層。
 */
export function resolveBackTarget(
  previous: PreviousScreen | undefined,
  parent: ScreenLink,
): BackTarget {
  return previous === undefined
    ? { ...parent, historySteps: undefined }
    : {
        title: previous.title,
        href: previous.href,
        historySteps: previous.steps,
      };
}

/**
 * 覚えた直前の画面のうち、名前が変わるものを、付け直した値にして返す。
 *
 * 画面の見出しが後から変わったとき(プロダクトの名前を変えたときなど)に、「戻る」に古い名前を残さないために使う。
 *
 * @param screens 履歴の項目の鍵ごとの、覚えた直前の画面。
 * @param retitle 画面の行き先(パス、クエリ、ハッシュ)から、今の名前を返す関数。undefined を返した画面は変えない。
 * @returns 名前が変わる項目の鍵と、付け直した画面の組。変わるものがなければ空の配列。
 */
export function retitleScreens(
  screens: ReadonlyMap<string, PreviousScreen>,
  retitle: (href: string) => string | undefined,
): readonly (readonly [string, PreviousScreen])[] {
  const changes: (readonly [string, PreviousScreen])[] = [];
  for (const [key, screen] of screens) {
    const title = retitle(screen.href);
    if (title === undefined || title === screen.title) continue;
    changes.push([key, { ...screen, title }]);
  }
  return changes;
}
