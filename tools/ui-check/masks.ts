/**
 * 撮るたびに変わる表示(日付、時刻、経った時間、回り続ける動き)の、画像の中の矩形。
 *
 * 比べるときに、この矩形の範囲を除く。
 * 本番のコードにも DOM にも手を入れず、撮る直前に、ページの文字から時刻の形を探し、回り続ける動きの要素とあわせて測る。
 */
import { z } from "zod";

const rectSchema = z.object({
  x: z.number().int(),
  y: z.number().int(),
  width: z.number().int().nonnegative(),
  height: z.number().int().nonnegative(),
});

/** 画像の画素の座標での矩形。 */
export type Rect = z.infer<typeof rectSchema>;

/** 1 枚の画像の矩形の並び。 */
export const rectsSchema = z.array(rectSchema);

/** 実行のフォルダの `masks.json` の中身。画像の名前(拡張子なし)ごとの矩形の並び。 */
export const masksSchema = z.record(z.string(), rectsSchema);

export type Masks = z.infer<typeof masksSchema>;

/** 実行のフォルダに書く、矩形のファイルの名前。 */
export const MASKS_FILE = "masks.json";

/**
 * 撮るたびに変わる表示の形の、正規表現の元。
 *
 * 画面の書式の関数(`formatDateTime`、`formatDateTimeInYear`、`formatDateInYear`、`formatResetTime`、`formatMonthDay`、`formatMinutes`)に合わせる。
 * 画面に新しい時刻の書式を足したら、ここにも足す。足し忘れると、その画面が比べるたびに一覧に出る。
 * 同じ位置から始まる形は、長いものを先に並べる。正規表現は、先に並べたものから試すため。
 */
export const CLOCK_PATTERN_SOURCE = [
  String.raw`(?:\d{4}年)?\d{1,2}月\d{1,2}日(?: \d{1,2}:\d{2})?`,
  String.raw`(?:\d{4}\/)?\d{2}\/\d{2}`,
  String.raw`\d{1,2}:\d{2}`,
  "1 分未満",
  String.raw`\d+ 時間(?: \d+ 分)?`,
  String.raw`\d+ 分`,
].join("|");

/** 時刻の形が、どの文字のノードのどこから、どこまでにあるか。 */
export type ClockSpan = {
  readonly startNode: number;
  readonly startOffset: number;
  readonly endNode: number;
  readonly endOffset: number;
};

/**
 * 文字のノードをつないだ文字列から、時刻の形を探し、ノードの中の位置で返す。
 *
 * つないでから探すのは、`Phrases` などが 1 つの文を別の要素に分けても見つけるため。
 * ページの中でも動かすので(`COLLECT_MASKS`)、外の名前を参照しない。
 *
 * @param texts ページの文字のノードの中身。文書の順に並べる。
 * @param source 探す形の正規表現の元。
 * @returns 見つけた形ごとの、始まりと終わりの位置。
 */
export function clockSpans(
  texts: readonly string[],
  source: string,
): ClockSpan[] {
  const starts: number[] = [];
  let length = 0;
  for (const text of texts) {
    starts.push(length);
    length += text.length;
  }
  // 始まりは、その文字を持つノードにする。終わりは、直前の文字を持つノードにする。
  // 空のノードを挟んでも、文字のあるノードを指すため。
  const locate = (index: number, isEnd: boolean) => {
    let node = 0;
    for (let i = 0; i < starts.length; i += 1) {
      const start = starts[i] ?? 0;
      if (isEnd ? start < index : start <= index) node = i;
    }
    return { node, offset: index - (starts[node] ?? 0) };
  };
  const spans: ClockSpan[] = [];
  for (const match of texts.join("").matchAll(new RegExp(source, "gu"))) {
    const start = locate(match.index, false);
    const end = locate(match.index + match[0].length, true);
    spans.push({
      startNode: start.node,
      startOffset: start.offset,
      endNode: end.node,
      endOffset: end.offset,
    });
  }
  return spans;
}

// 矩形を上下左右に広げる幅(CSS px)。文字のにじみを含めるため。
const PADDING = 2;

/**
 * ページの中で動かし、撮るたびに変わる表示の矩形を、画像の画素の座標で集める。
 *
 * 文字列にしてページに渡すので、外の名前を参照しない。使う関数は引数で受け取る。
 * `time` 要素と、文字から見つけた時刻の形に加えて、回り続ける動き(読み込みの印など)の要素も集める。
 * 回り続ける動きは、撮るたびに違う瞬間が写るため。動きは止めず、終わる動きは対象にしない。
 */
function collectRects(
  spansOf: typeof clockSpans,
  source: string,
  padding: number,
): string {
  const scale = window.devicePixelRatio;
  const rects: Array<{ x: number; y: number; width: number; height: number }> =
    [];
  const add = (box: DOMRect) => {
    if (box.width === 0 || box.height === 0) return;
    // 左と上は切り捨て、右と下は切り上げた端から幅と高さを出す。幅だけを切り上げると、右と下が 1 画素に満たない分だけ足りなくなるため。
    const x = Math.floor((box.left + window.scrollX - padding) * scale);
    const y = Math.floor((box.top + window.scrollY - padding) * scale);
    const right = Math.ceil(
      (box.left + window.scrollX + box.width + padding) * scale,
    );
    const bottom = Math.ceil(
      (box.top + window.scrollY + box.height + padding) * scale,
    );
    rects.push({ x, y, width: right - x, height: bottom - y });
  };
  for (const element of Array.from(document.querySelectorAll("time"))) {
    for (const box of Array.from(element.getClientRects())) add(box);
  }
  const nodes: Text[] = [];
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
    if (node instanceof Text) nodes.push(node);
  }
  for (const span of spansOf(
    nodes.map((node) => node.data),
    source,
  )) {
    const start = nodes[span.startNode];
    const end = nodes[span.endNode];
    if (start === undefined || end === undefined) continue;
    const range = document.createRange();
    range.setStart(start, span.startOffset);
    range.setEnd(end, span.endOffset);
    for (const box of Array.from(range.getClientRects())) add(box);
  }
  for (const animation of document.getAnimations()) {
    const effect = animation.effect;
    if (!(effect instanceof KeyframeEffect)) continue;
    if (effect.getComputedTiming().iterations !== Infinity) continue;
    if (effect.target instanceof Element) {
      add(effect.target.getBoundingClientRect());
    }
  }
  return JSON.stringify(rects);
}

/** ページで評価すると、矩形の並びの JSON の文字列を返す式。 */
export const COLLECT_MASKS = `(${collectRects.toString()})(${clockSpans.toString()}, ${JSON.stringify(CLOCK_PATTERN_SOURCE)}, ${PADDING})`;
