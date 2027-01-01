import {
  DESIGN_OVERVIEW_TEXTS,
  type DesignView,
} from "@/shared/gate-document-text";

/** 設計の要点。API の設計の `overview` である。 */
export type DesignOverviewView = NonNullable<DesignView["overview"]>;

/** 変わるものを見せる図。 */
export type DesignFigureView = NonNullable<
  DesignOverviewView["change"]["figure"]
>;

/**
 * 承認した後に、人がすることの並び。PR のマージも、段の1つにする。
 *
 * マージの前にすることか、後にすることかは、マージの段との順番で伝わる。することがほかにない設計でも、マージの1段は残る。
 *
 * @param yourTurn エージェントが書いた、マージのほかにすること。
 * @param splits サブタスクに分ける設計か。PR は、サブタスクごとにできる。
 * @returns する順の文。
 */
export function stepsAfterApproval(
  yourTurn: DesignOverviewView["yourTurn"],
  splits: boolean,
): readonly string[] {
  const textsAt = (timing: (typeof yourTurn)[number]["at"]) =>
    yourTurn.filter(({ at }) => at === timing).map(({ text }) => text);
  return [
    ...textsAt("before_merge"),
    splits ? DESIGN_OVERVIEW_TEXTS.mergeEach : DESIGN_OVERVIEW_TEXTS.merge,
    ...textsAt("after_merge"),
  ];
}

/**
 * 「新しく増える」の印を付けるか。すべてが新しければ、印は何も見分けないので、付けない。
 *
 * @param items 流れの段か、表の行。印を持たない図の段と行は、新しいとは数えない。
 */
export function marksAdded(
  items: readonly { readonly added?: boolean }[],
): boolean {
  return items.some(({ added }) => !added);
}

// 端末が、半角の2つ分の幅で出す文字。漢字、かな、ハングル、全角の記号と英数字、絵文字である。
const WIDE =
  /[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe6f\uff00-\uff60\uffe0-\uffe6\u{20000}-\u{3fffd}]|\p{Emoji_Presentation}/u;

/**
 * コマンドの出力の1行を、幅の決まる片に分ける。
 *
 * 等幅の書体でも、全角の文字の幅は、半角の2つ分にそろわない。そのまま並べると、表の列がずれるので、画面が、全角の1文字ずつに幅を付ける。
 *
 * @param line 出力の1行。
 * @returns 左からの片。`wide` は、全角の1文字か。半角の続きは、1つの片にまとめる。
 */
export function terminalCells(
  line: string,
): readonly { readonly text: string; readonly wide: boolean }[] {
  const cells: { text: string; wide: boolean }[] = [];
  for (const letter of line) {
    const wide = WIDE.test(letter);
    const last = cells.at(-1);
    if (wide || last === undefined || last.wide) {
      cells.push({ text: letter, wide });
    } else {
      last.text += letter;
    }
  }
  return cells;
}
