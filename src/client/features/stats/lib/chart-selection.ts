/** キーを押した後の、選んでいる区切り。`handled` は、キーをグラフが受け取ったか(受け取ったら、呼ぶ側が既定の動きを止める)。 */
export type KeyResult = {
  readonly handled: boolean;
  readonly selected: number | undefined;
};

/** 押したキー。`KeyboardEvent` から、使う項目だけを取る。 */
type PressedKey = {
  readonly key: string;
  readonly altKey: boolean;
  readonly ctrlKey: boolean;
  readonly metaKey: boolean;
};

/**
 * グラフの上でキーを押したときの、選んでいる区切りを決める。
 *
 * Alt、Ctrl、Cmd を押しているときは、何もせず、受け取らない。ブラウザの「戻る」(Cmd + ←、Alt + ←)などを、止めないため。Shift は通す。
 *
 * - 左右の矢印: 隣の区切りへ移る。端では動かない。何も選んでいなければ、右は最初、左は最後を選ぶ
 * - Home と End: 最初と最後の区切りを選ぶ
 * - Escape: 選びを外す。何も選んでいなければ、受け取らない(ほかの部品が Escape を使えるように)
 *
 * @param selected 選んでいる区切りの位置。何も選んでいなければ undefined。
 * @param pressed 押したキーと、押している修飾キー。
 * @param count 区切りの数。
 * @returns キーを受け取ったかと、そのあとの選び。
 */
export function selectionAfterKey(
  selected: number | undefined,
  pressed: PressedKey,
  count: number,
): KeyResult {
  const unhandled = { handled: false, selected };
  if (count === 0 || pressed.altKey || pressed.ctrlKey || pressed.metaKey) {
    return unhandled;
  }
  const last = count - 1;
  switch (pressed.key) {
    case "ArrowRight":
      return {
        handled: true,
        selected: selected === undefined ? 0 : Math.min(selected + 1, last),
      };
    case "ArrowLeft":
      return {
        handled: true,
        selected: selected === undefined ? last : Math.max(selected - 1, 0),
      };
    case "Home":
      return { handled: true, selected: 0 };
    case "End":
      return { handled: true, selected: last };
    case "Escape":
      return selected === undefined
        ? unhandled
        : { handled: true, selected: undefined };
    default:
      return unhandled;
  }
}

/** 選びを替える出来事。 */
export type SelectionEvent =
  /** ポインターが動くか押された。`since` は、下にある区切りの枠の印。枠の外では undefined。 */
  | { readonly type: "point"; readonly since: string | undefined }
  /** ポインターがグラフの外へ出た。 */
  | { readonly type: "leave"; readonly pointerType: string }
  /** フォーカスが外れた。 */
  | { readonly type: "blur" }
  /** キーを押した。 */
  | { readonly type: "key"; readonly pressed: PressedKey };

/**
 * 選んでいる区切りの位置を、区切りの並びから引く。
 *
 * 区切りは、始まりの日で見分ける。数字を読み直した後に、位置が別の日を指さないようにするため。
 *
 * @param selected 選んでいる区切りの始まりの日。何も選んでいなければ undefined。
 * @param sinces 区切りの始まりの日の並び。古い順。
 * @returns 位置。何も選んでいないときと、その日の区切りがもうないときは undefined。
 */
export function selectedIndexOf(
  selected: string | undefined,
  sinces: readonly string[],
): number | undefined {
  const index = selected === undefined ? -1 : sinces.indexOf(selected);
  return index < 0 ? undefined : index;
}

/**
 * 出来事のあとの、選んでいる区切りを決める。
 *
 * - 指す、押す: 下の枠の区切りを選ぶ。枠の外か、並びにない日なら、そのままにする
 * - ポインターが外へ出る: 選びを外す。ただし、タッチでは外さない。指を離した直後に、読み出しが消えるため
 * - フォーカスが外れる: 選びを外す
 * - キー: `selectionAfterKey` に従う
 * 選んでいた日の区切りがもうないときは、何も選んでいないものとして扱う。
 *
 * @param current 選んでいる区切りの始まりの日。何も選んでいなければ undefined。
 * @param event 出来事。
 * @param sinces 区切りの始まりの日の並び。古い順。
 * @returns そのあとの選びと、出来事をグラフが受け取ったか(キーだけが受け取る)。
 */
export function reduceSelection(
  current: string | undefined,
  event: SelectionEvent,
  sinces: readonly string[],
): { readonly selected: string | undefined; readonly handled: boolean } {
  const index = selectedIndexOf(current, sinces);
  const kept = index === undefined ? undefined : sinces[index];
  switch (event.type) {
    case "point":
      return {
        selected:
          selectedIndexOf(event.since, sinces) === undefined
            ? kept
            : event.since,
        handled: false,
      };
    case "leave":
      return {
        selected: event.pointerType === "touch" ? kept : undefined,
        handled: false,
      };
    case "blur":
      return { selected: undefined, handled: false };
    case "key": {
      const result = selectionAfterKey(index, event.pressed, sinces.length);
      return {
        selected:
          result.selected === undefined ? undefined : sinces[result.selected],
        handled: result.handled,
      };
    }
  }
}
