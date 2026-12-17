/**
 * 撮るたびに変わる表示(日付、時刻、経った時間、コミットの短い名前、UUID、回り続ける動き)の、画像の中の矩形と、時刻の形の書き方。
 *
 * 比べるときに、この矩形の範囲を除く。ただし、時刻の形の書き方(`shape`)は比べる。
 * 矩形に隠れた文字の書き方が変わっても、画素の比べ方では気づけないため。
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

/** 1枚の画像の矩形の並び。 */
export const rectsSchema = z.array(rectSchema);

const clockSchema = z.object({
  /** 時刻の形の書き方だけを残した文字列(`clockSpans` の `shape`)。 */
  shape: z.string(),
  /** 時刻の形が占める矩形。折り返せば、複数になる。 */
  rects: rectsSchema,
});

/** 画像に見える、時刻の形の1つ。 */
export type Clock = z.infer<typeof clockSchema>;

/**
 * 1枚の画像の、撮るたびに変わる表示。
 *
 * `rects` は、時刻の形ではない表示(`time` 要素、回り続ける動き)の矩形。
 * `clocks` は、時刻の形の矩形と書き方で、文書の順に並ぶ。ない(undefined)のは、書き方を記録する前の実行で、書き方は「分からない」ものとして扱う。
 */
export const maskSetSchema = z.object({
  rects: rectsSchema,
  clocks: z.array(clockSchema).optional(),
});

export type MaskSet = z.infer<typeof maskSetSchema>;

/**
 * 実行のフォルダの `masks.json` の中身。画像の名前(拡張子なし)ごとの表示。
 *
 * 書き方を記録する前の実行は、画像ごとに矩形の並びだけを書いていたので、それも読む。
 */
export const masksSchema = z.record(
  z.string(),
  z.union([
    maskSetSchema,
    rectsSchema.transform((rects): MaskSet => ({ rects })),
  ]),
);

export type Masks = z.infer<typeof masksSchema>;

/**
 * 画素を比べるときに除く矩形を、すべて集める。
 *
 * @param set 1枚の画像の、撮るたびに変わる表示。
 * @returns 時刻の形以外の矩形と、時刻の形の矩形。
 */
export function allRects(set: MaskSet): Rect[] {
  return [...set.rects, ...(set.clocks ?? []).flatMap((clock) => clock.rects)];
}

/**
 * 時刻の形の書き方を、文書の順に並べる。
 *
 * @param set 1枚の画像の、撮るたびに変わる表示。
 * @returns 書き方の並び。記録がなければ undefined。
 */
export function shapesOf(set: MaskSet): string[] | undefined {
  return set.clocks?.map((clock) => clock.shape);
}

/** 実行のフォルダに書く、矩形のファイルの名前。 */
export const MASKS_FILE = "masks.json";

/**
 * 撮るたびに変わる表示の形の、正規表現の元。
 *
 * 時刻の形のほかに、サーバーのポートを含む origin も、同じ仕組みで除く。
 * 時刻の書式は、画面の書式の関数(`formatDate`、`formatDateTime`、`formatReleaseTime`、`formatMinutes`)に合わせる。
 * 画面に新しい時刻の書式を足したら、ここにも足す。足し忘れると、その画面が比べるたびに一覧に出る。
 * 同じ位置から始まる形は、長いものを先に並べる。正規表現は、先に並べたものから試すため。
 */
export const CLOCK_PATTERN_SOURCE = [
  // 監査の作業項目の説明の区切りの名前は、サーバーが撮るたびに新しい UUID を付ける(`<audit-original-title-…>`)。
  // サーバーの外から決められないので、見える UUID を矩形で除く。数字の並びが時刻の形に食われないよう、最初に並べる。
  String.raw`[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}`,
  // サーバーのポートは、撮るたびに OS が選ぶ(MCP の登録の形が、画面の origin を含む)。
  // 時刻の形(`1:49` など)に先に食われないよう、最初に並べる。書き方は、数字をまとめるので `http://0.0.0.0:0` になる。
  String.raw`https?://[\w.-]+:\d+`,
  String.raw`(?:\d{4}年)?\d{1,2}月\d{1,2}日(?: \d{1,2}:\d{2})?`,
  String.raw`\d{1,2}:\d{2}`,
  "1分未満",
  // 経った時間は、後ろに文が続かない(`1時間5分`、`1時間 · $0.00`)。
  // 「3時間たっても」「1時間に作れる」「5時間の枠」のように、日本語の文字が続く形は、経った時間ではないので除く。
  String.raw`\d+時間(?:\d+分)?(?![\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Han}])`,
  String.raw`\d+分`,
].join("|");

/**
 * これから来る時刻や期限を書く文の、時刻の形の前後の文字の正規表現の元。
 *
 * この前後に挟まれた形は、撮る時刻で書き方が変わるため、書き方を固定の `<relative>` にする。
 * 解除の時刻は、撮るのが真夜中に近いと、翌日になって日付が付く。期限は、年末に近いと、翌年になって年が付く。
 * 画面にこれから来る時刻や期限の文を足したら、ここにも足す。足し忘れると、その時間帯に撮った実行が、書き方が変わったと出る。
 */
export const RELATIVE_CONTEXT = {
  before: "(?:期限: |ログインの期限が )$",
  after: "^ (?:に戻ります|に解除|に再開します|まで待ちます|より後に)",
};

/** 時刻の形が、どの文字のノードのどこから、どこまでにあるか。 */
export type ClockSpan = {
  readonly startNode: number;
  readonly startOffset: number;
  readonly endNode: number;
  readonly endOffset: number;
  /**
   * 時刻の形の書き方。数字の並びを `0` 1つにした文字列(`2026年12月7日 9:25` なら `0年0月0日 0:0`)で、時刻や日付が変わっても変わらない。
   * 経った時間(`1分未満`、`5分`、`1時間5分`)は `<duration>` にする。撮る間に経つので、形が変わるため。
   * これから来る時刻と期限(`RELATIVE_CONTEXT`)は `<relative>` にする。UUID は `<uuid>` にする。
   * ブロックを渡したときは、後ろに、同じブロックの最後までの文字(折り返さない文字では、その行の終わりまで)を足す。
   * 足す文字は、見つけた形を書き方に替え、残りの数字の並びを `0` 1つにする。
   * 矩形の中の文言が変わったことを、画素では見つけられないので、書き方の比べで見つけるため。
   */
  readonly shape: string;
  /**
   * 同じブロックの最後の文字のノードと、その中の終わりの位置。ブロックを渡さなかったときは undefined。
   * 時刻の形の後ろの文字を、同じ行にある分だけ除くために持つ(`collectRects`)。
   */
  readonly tailNode?: number | undefined;
  readonly tailOffset?: number | undefined;
};

/**
 * 文字のノードをつないだ文字列から、時刻の形を探し、ノードの中の位置で返す。
 *
 * つないでから探すのは、`Phrases` などが1つの文を別の要素に分けても見つけるため。
 * ページの中でも動かすので(`COLLECT_MASKS`)、外の名前を参照しない。
 *
 * @param texts ページの文字のノードの中身。文書の順に並べる。
 * @param source 探す形の正規表現の元。
 * @param relative これから来る時刻や期限の前後の文字(`RELATIVE_CONTEXT`)。
 * @param blockEnds 文字のノードごとの、同じブロックの最後の文字のノードの位置。省くと、終わりは延ばさない。
 * @returns 見つけた形ごとの、始まりと終わりの位置と、書き方。
 *   これから来る時刻と期限(`<relative>`)は、終わりを、同じブロックの最後の文字まで延ばす。
 */
export function clockSpans(
  texts: readonly string[],
  source: string,
  relative: { readonly before: string; readonly after: string },
  blockEnds: readonly number[] = [],
  noWrap: readonly boolean[] = [],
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
  const joined = texts.join("");
  const beforeRelative = new RegExp(relative.before, "u");
  const afterRelative = new RegExp(relative.after, "u");
  // 1つ目の走査で、形ごとの書き方と、文脈での種類を決める。後ろの文字の書き方にも、同じ決め方を使うため。
  const found = Array.from(
    joined.matchAll(new RegExp(source, "gu")),
    (match) => {
      const endIndex = match.index + match[0].length;
      // 前後の文字は、長い文を全部は見ず、近くだけを見る。
      const isRelative =
        beforeRelative.test(
          joined.slice(Math.max(0, match.index - 16), match.index),
        ) || afterRelative.test(joined.slice(endIndex, endIndex + 16));
      const digitless = match[0].replace(/\d+/g, "0");
      const isDuration = /^(?:0分未満|0分|0時間(?:0分)?)$/u.test(digitless);
      // UUID は、数字以外の文字も撮るたびに変わるので、書き方は固定の `<uuid>` にする。
      const isUuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/u.test(
        match[0],
      );
      let shape = digitless;
      if (isUuid) shape = "<uuid>";
      else if (isRelative) shape = "<relative>";
      else if (isDuration) shape = "<duration>";
      return { index: match.index, endIndex, isRelative, isUuid, shape };
    },
  );
  // 範囲の文字を、書き方にそろえる。見つけた形は、その書き方に替え、残りの数字の並びは `0` 1つにする。
  // 幅や位置が変わっても、文言が変われば変わる文字列になる。
  const shapeOfText = (from: number, to: number) => {
    let text = "";
    let at = from;
    for (const item of found) {
      if (item.index < from || item.endIndex > to) continue;
      text += joined.slice(at, item.index).replace(/\d+/g, "0") + item.shape;
      at = item.endIndex;
    }
    return text + joined.slice(at, to).replace(/\d+/g, "0");
  };
  const spans: ClockSpan[] = [];
  for (const item of found) {
    const start = locate(item.index, false);
    const end = locate(item.endIndex, true);
    // 時刻の後ろの文字は、数字の幅が変わると動く(比例幅の字では `1` と `5` の幅が違う)。
    // 後ろの文字の範囲は、同じブロックの最後まで。折り返さない文字(`pre`)では、その行の終わりまで。
    const blockEnd = blockEnds[end.node];
    const hasBlockEnd = blockEnd !== undefined && blockEnd >= end.node;
    let tailEndIndex = hasBlockEnd
      ? (starts[blockEnd] ?? 0) + (texts[blockEnd]?.length ?? 0)
      : undefined;
    if (tailEndIndex !== undefined && noWrap[end.node] === true) {
      const lineEnd = joined.indexOf("\n", item.endIndex);
      if (lineEnd !== -1 && lineEnd < tailEndIndex) tailEndIndex = lineEnd;
    }
    const tail =
      tailEndIndex === undefined ? undefined : locate(tailEndIndex, true);
    // これから来る時刻と期限は、撮る時刻で幅が変わる(`9:05` と `12月10日 15:30`)。
    // 同じ行の後ろの文字(「に戻ります）」)は、その幅だけ動くので、ブロックの最後まで除く。
    // 今回と基準の矩形を合わせるので、どちらの位置の文字も、除かれる。
    // UUID は、比例幅の字で幅が変わり、折り返しの位置も動くので、同じくブロックの最後まで除く。
    // 折り返さない文字の中の UUID は、動くのが同じ行の後ろだけなので、その行の終わりまで除く。
    const endsAtTail = (item.isRelative || item.isUuid) && tail !== undefined;
    spans.push({
      startNode: start.node,
      startOffset: start.offset,
      endNode: endsAtTail ? tail.node : end.node,
      endOffset: endsAtTail ? tail.offset : end.offset,
      // 後ろの文字も書き方に入れる。矩形に隠れた文言の変わりを、画素では見つけられないため。
      shape:
        tailEndIndex === undefined
          ? item.shape
          : item.shape + shapeOfText(item.endIndex, tailEndIndex),
      tailNode: tail?.node,
      tailOffset: tail?.offset,
    });
  }
  return spans;
}

// 矩形を上下左右に広げる幅(CSS px)。文字のにじみを含めるため。
const PADDING = 2;

/**
 * ページの中で動かし、撮るたびに変わる表示を、画像の画素の座標で集める。
 *
 * 文字列にしてページに渡すので、外の名前を参照しない。使う関数は引数で受け取る。
 * `time` 要素、全文を `title` に持つコミットの短い名前(`code`)、回り続ける動き(読み込みの印など)の要素の矩形を `rects` に、文字から見つけた時刻の形の矩形と書き方を `clocks` に集める。
 * 回り続ける動きは、撮るたびに違う瞬間が写るため。動きは止めず、終わる動きは対象にしない。
 * 見えていない(矩形のない)時刻の形は、画像に写らないので、`clocks` に入れない。
 * これから来る時刻と期限は、幅が撮る時刻で変わり、同じ行の後ろの文字が動くので、同じブロックの最後の文字までを1つの形にする。
 * それ以外の時刻の形も、数字の幅が変わると後ろの文字が動くので、同じ行にある後ろの文字までを1つの形にする。
 * ブロックは、`inline` 系と `contents` の要素をさかのぼった先の、最初の要素。
 */
function collectRects(
  spansOf: typeof clockSpans,
  source: string,
  relative: { before: string; after: string },
  padding: number,
): string {
  const scale = window.devicePixelRatio;
  type PageRect = { x: number; y: number; width: number; height: number };
  const rects: PageRect[] = [];
  const clocks: Array<{ shape: string; rects: PageRect[] }> = [];
  const add = (box: DOMRect, into: PageRect[]) => {
    if (box.width === 0 || box.height === 0) return;
    // 左と上は切り捨て、右と下は切り上げた端から幅と高さを出す。幅だけを切り上げると、右と下が 1 画素に満たない分だけ足りなくなるため。
    // 座標は、見えている範囲(ビューポート)の左上が原点。スクロールの位置は足さない。
    // 撮る画像は、見えている範囲だけを撮る操作の後(目次を押した後など)も、スクロールした位置の見えている範囲になるため。
    // ページ全体を撮る画像は、スクロールの位置が 0 なので、どちらでも同じになる。
    const x = Math.floor((box.left - padding) * scale);
    const y = Math.floor((box.top - padding) * scale);
    const right = Math.ceil((box.left + box.width + padding) * scale);
    const bottom = Math.ceil((box.top + box.height + padding) * scale);
    into.push({ x, y, width: right - x, height: bottom - y });
  };
  for (const element of Array.from(document.querySelectorAll("time"))) {
    for (const box of Array.from(element.getClientRects())) add(box, rects);
  }
  // レビューした版(コミットの短い名前)は、見本の PR のコミットごとに、撮るたびに変わる。
  // 全文(40桁)を `title` に持つ `code` 要素だけを、時刻と同じく除く。
  for (const element of Array.from(document.querySelectorAll("code[title]"))) {
    if (!/^[0-9a-f]{40}$/.test(element.getAttribute("title") ?? "")) continue;
    for (const box of Array.from(element.getClientRects())) add(box, rects);
  }
  const nodes: Text[] = [];
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
    if (node instanceof Text) nodes.push(node);
  }
  // 文字のノードごとに、同じブロックの最後の文字のノードを求める。
  // ブロックは、行の中に収まる表示(`inline` 系と `contents`)をさかのぼった先の、最初の要素である。
  const blockOf = (node: Text): Element | null => {
    let element = node.parentElement;
    while (
      element !== null &&
      /^(?:inline|contents)/.test(getComputedStyle(element).display)
    ) {
      element = element.parentElement;
    }
    return element;
  };
  const blocks = nodes.map(blockOf);
  const lastOfBlock = new Map<Element | null, number>();
  blocks.forEach((block, index) => lastOfBlock.set(block, index));
  const blockEnds = blocks.map((block) => lastOfBlock.get(block) ?? 0);
  // 折り返さない文字(`pre` の中のコードなど)か。折り返しは動かず、動くのは同じ行の後ろだけである。
  const noWrap = nodes.map((node) => {
    const parent = node.parentElement;
    return (
      parent !== null &&
      /^(?:pre|nowrap)$/.test(getComputedStyle(parent).whiteSpace)
    );
  });
  for (const span of spansOf(
    nodes.map((node) => node.data),
    source,
    relative,
    blockEnds,
    noWrap,
  )) {
    const start = nodes[span.startNode];
    const end = nodes[span.endNode];
    if (start === undefined || end === undefined) continue;
    const range = document.createRange();
    range.setStart(start, span.startOffset);
    range.setEnd(end, span.endOffset);
    const ownBoxes = Array.from(range.getClientRects());
    const own: PageRect[] = [];
    for (const box of ownBoxes) add(box, own);
    // 時刻の後ろの文字は、数字の幅の違いで横に動く。時刻と同じ行にある分だけを、同じ形に足す。
    // ブロックの最後まで除かないのは、次の行以降は、折り返しが変わらなければ動かないため。
    const tailNode =
      span.tailNode === undefined ? undefined : nodes[span.tailNode];
    const tailOffset = span.tailOffset ?? 0;
    const hasTail =
      tailNode !== undefined &&
      span.tailNode !== undefined &&
      (span.tailNode > span.endNode ||
        (span.tailNode === span.endNode && tailOffset > span.endOffset));
    if (hasTail) {
      const after = document.createRange();
      after.setStart(end, span.endOffset);
      after.setEnd(tailNode, tailOffset);
      for (const box of Array.from(after.getClientRects())) {
        const middle = box.top + box.height / 2;
        if (ownBoxes.some((own) => middle >= own.top && middle <= own.bottom)) {
          add(box, own);
        }
      }
    }
    if (own.length > 0) clocks.push({ shape: span.shape, rects: own });
  }
  for (const animation of document.getAnimations()) {
    const effect = animation.effect;
    if (!(effect instanceof KeyframeEffect)) continue;
    if (effect.getComputedTiming().iterations !== Infinity) continue;
    if (effect.target instanceof Element) {
      add(effect.target.getBoundingClientRect(), rects);
    }
  }
  return JSON.stringify({ rects, clocks });
}

/**
 * ページで評価すると、撮るたびに変わる表示(`MaskSet` の形)の JSON の文字列を返す式。
 *
 * 回り続ける動きは、止めずに矩形だけを測る。止めると、現れるときの動きが途中の姿で写るため。
 */
export const COLLECT_MASKS = `(${collectRects.toString()})(${clockSpans.toString()}, ${JSON.stringify(CLOCK_PATTERN_SOURCE)}, ${JSON.stringify(RELATIVE_CONTEXT)}, ${PADDING})`;
