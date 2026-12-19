/**
 * 印の種類。どの印も、日本語の端末で1桁の文字である。
 *
 * - `done`: できた、済み、動いている
 * - `attention`: 利用者の手が要る
 * - `failed`: 失敗
 * - `running`: 進行中
 * - `idle`: 休み、対象外、どちらでもない
 */
export const MARK_KINDS = [
  "done",
  "attention",
  "failed",
  "running",
  "idle",
] as const;

/** 印の種類。 */
export type MarkKind = (typeof MARK_KINDS)[number];

// 印の文字。`●○→│` は、日本語の端末で2桁になるので使わない。
export const MARK_GLYPHS: Record<MarkKind, string> = {
  done: "✓",
  attention: "!",
  failed: "✗",
  running: "›",
  idle: "-",
};

/** 文字に付ける装飾。色を使わないときは、どれも文字をそのまま返す。 */
export type Style = {
  readonly bold: (text: string) => string;
  readonly dim: (text: string) => string;
  readonly red: (text: string) => string;
  readonly green: (text: string) => string;
  readonly yellow: (text: string) => string;
  /** 利用者が打つコマンドに使う水色。ほかの文字には使わない。 */
  readonly cyan: (text: string) => string;
  /** 色と太字を付けるか。印を付ける(`marked`)ときでも、色を切っていれば false になる。 */
  readonly colored: boolean;
  /** 印を付けるか。端末に出すときだけ true で、色を切っていても true になる。 */
  readonly marked: boolean;
  /** 印を1つ返す。印を付けないとき(`marked` が false)は空文字。 */
  readonly mark: (kind: MarkKind) => string;
};

/**
 * 色を使うかを決める。
 *
 * 端末に出すときだけ使い、`--no-color` が付いているか、`NO_COLOR` が空でなければ使わない(https://no-color.org)。
 * `TERM=dumb` の端末は、制御列を解せないので使わない。
 *
 * @param isTty 出力先が端末か。パイプやファイルなら false。
 * @param env 環境変数。
 * @param noColorFlag `--no-color` が付いているか。
 */
export function colorEnabled(
  isTty: boolean,
  env: Readonly<Record<string, string | undefined>>,
  noColorFlag = false,
): boolean {
  if (!isTty || noColorFlag) return false;
  const noColor = env["NO_COLOR"];
  if (noColor !== undefined && noColor !== "") return false;
  return env["TERM"] !== "dumb";
}

function wrap(open: number, close: number): (text: string) => string {
  return (text) => `\u001b[${open}m${text}\u001b[${close}m`;
}

const NO_PAINT = (text: string): string => text;

const PLAIN_PAINTS = {
  bold: NO_PAINT,
  dim: NO_PAINT,
  red: NO_PAINT,
  green: NO_PAINT,
  yellow: NO_PAINT,
  cyan: NO_PAINT,
};

const COLORED_PAINTS = {
  bold: wrap(1, 22),
  dim: wrap(2, 22),
  red: wrap(31, 39),
  green: wrap(32, 39),
  yellow: wrap(33, 39),
  cyan: wrap(36, 39),
};

// 印の色。休みの印だけは、色ではなく薄さで表す。
function markPaints(paints: typeof PLAIN_PAINTS): Record<MarkKind, string> {
  return {
    done: paints.green(MARK_GLYPHS.done),
    attention: paints.yellow(MARK_GLYPHS.attention),
    failed: paints.red(MARK_GLYPHS.failed),
    running: paints.cyan(MARK_GLYPHS.running),
    idle: paints.dim(MARK_GLYPHS.idle),
  };
}

const PLAIN_MARKS = markPaints(PLAIN_PAINTS);
const COLORED_MARKS = markPaints(COLORED_PAINTS);

function styleOf(
  paints: typeof PLAIN_PAINTS,
  marks: Record<MarkKind, string>,
  marked: boolean,
  colored: boolean,
): Style {
  return {
    ...paints,
    colored,
    marked,
    mark: (kind) => (marked ? marks[kind] : ""),
  };
}

const PLAIN_STYLE = styleOf(PLAIN_PAINTS, PLAIN_MARKS, false, false);
const MARKED_STYLE = styleOf(PLAIN_PAINTS, PLAIN_MARKS, true, false);
const COLORED_STYLE = styleOf(COLORED_PAINTS, COLORED_MARKS, true, true);

/**
 * 装飾の組を返す。
 *
 * 色は、端末に出し、かつ切られていないときだけ付ける。
 * 印は、色を切っていても、端末に出すときは付ける。パイプとファイルには、色も印も付けない。
 *
 * @param enabled 色を使うか(`colorEnabled`)。色を使うなら、端末に出している。
 * @param isTty 出力先が端末か。色を使わないときだけ、印を付けるかを決める。既定は、色を使うかと同じ。
 */
export function createStyle(enabled: boolean, isTty = enabled): Style {
  if (enabled) return COLORED_STYLE;
  return isTty ? MARKED_STYLE : PLAIN_STYLE;
}

/**
 * 文の頭に印を付ける。印を付けないときは、文をそのまま返す。
 *
 * @param style 装飾の組。
 * @param kind 印の種類。
 * @param text 印の後ろに続ける文。
 */
export function withMark(style: Style, kind: MarkKind, text: string): string {
  return style.marked ? `${style.mark(kind)} ${text}` : text;
}
