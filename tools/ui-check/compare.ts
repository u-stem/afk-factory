/**
 * ui-check の画像を、基準の画像と画素で比べる。
 */
import type { Rect } from "./masks";
import type { RgbaImage } from "./png";

// チャンネルの差がこの値を超えたら、違う画素と数える。
// 同じマシンで同じページを撮ると、PNG のバイト列まで一致したので、0 にする。
const TOLERANCE = 0;

type Rgb = readonly [number, number, number];
const CHANGED: Rgb = [255, 0, 0];
const MASKED: Rgb = [191, 219, 254];
const OUTSIDE: Rgb = [255, 255, 255];
// 差分の画像の背景で、今回の画像を残す濃さ。0 なら白、1 ならそのまま。
const FADE = 0.25;

/** 2枚の画像を比べた結果。 */
export type Comparison = {
  /** 違う画素の数。矩形の範囲は数えない。 */
  readonly changedPixels: number;
  /** 違う画素の、2枚を重ねた外枠の面積に対する割合(0 から 1)。 */
  readonly ratio: number;
  /** 違う画素を示した画像。大きさは外枠。 */
  readonly diff: RgbaImage;
};

/**
 * 今回の画像を、基準の画像と比べる。
 *
 * 大きさが違えば、重なる範囲を比べ、片方にしかない画素は違う画素と数える。
 *
 * @param current 今回撮った画像。
 * @param baseline 基準の画像。
 * @param masks 比べない矩形。今回と基準の両方の矩形を合わせて渡す。
 * @returns 違う画素の数、割合、差分の画像。
 */
export function compareImages(
  current: RgbaImage,
  baseline: RgbaImage,
  masks: readonly Rect[],
): Comparison {
  const width = Math.max(current.width, baseline.width);
  const height = Math.max(current.height, baseline.height);
  const masked = maskOf(width, height, masks);
  const data = new Uint8Array(width * height * 4);
  let changedPixels = 0;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const inCurrent = x < current.width && y < current.height;
      const inBaseline = x < baseline.width && y < baseline.height;
      const at = (y * width + x) * 4;
      if (!inCurrent && !inBaseline) {
        paint(data, at, OUTSIDE);
      } else if (masked[y * width + x] === 1) {
        paint(data, at, MASKED);
      } else if (inCurrent && inBaseline && !differs(current, baseline, x, y)) {
        paintFaded(data, at, current, x, y);
      } else {
        changedPixels += 1;
        paint(data, at, CHANGED);
      }
    }
  }
  return {
    changedPixels,
    ratio: changedPixels / (width * height),
    diff: { width, height, data },
  };
}

// 矩形の範囲を 1 にした、外枠の大きさの印。画像からはみ出した部分は切る。
function maskOf(
  width: number,
  height: number,
  masks: readonly Rect[],
): Uint8Array {
  const masked = new Uint8Array(width * height);
  for (const rect of masks) {
    const left = Math.max(0, rect.x);
    const right = Math.min(width, rect.x + rect.width);
    for (
      let y = Math.max(0, rect.y);
      y < Math.min(height, rect.y + rect.height);
      y += 1
    ) {
      if (left < right) masked.fill(1, y * width + left, y * width + right);
    }
  }
  return masked;
}

function differs(a: RgbaImage, b: RgbaImage, x: number, y: number): boolean {
  const atA = (y * a.width + x) * 4;
  const atB = (y * b.width + x) * 4;
  for (let channel = 0; channel < 4; channel += 1) {
    const difference =
      (a.data[atA + channel] ?? 0) - (b.data[atB + channel] ?? 0);
    if (Math.abs(difference) > TOLERANCE) return true;
  }
  return false;
}

// 画素ごとに配列を作らないよう、差分の画像へ直接書く。大きな画像で、確保の時間が効くため。
function paint(data: Uint8Array, at: number, color: Rgb): void {
  data[at] = color[0];
  data[at + 1] = color[1];
  data[at + 2] = color[2];
  data[at + 3] = 255;
}

// 今回の画像の画素を、灰色にして薄くして書く。
function paintFaded(
  data: Uint8Array,
  at: number,
  image: RgbaImage,
  x: number,
  y: number,
): void {
  const from = (y * image.width + x) * 4;
  const luminance =
    0.299 * (image.data[from] ?? 0) +
    0.587 * (image.data[from + 1] ?? 0) +
    0.114 * (image.data[from + 2] ?? 0);
  const value = Math.round(255 - (255 - luminance) * FADE);
  data[at] = value;
  data[at + 1] = value;
  data[at + 2] = value;
  data[at + 3] = 255;
}

/** 時刻の形の書き方の並びが、基準と今回で違うこと。 */
export type ShapeChange = {
  readonly baseline: readonly string[];
  readonly current: readonly string[];
};

/**
 * 時刻の形の書き方の並びを、基準と比べる。
 *
 * 時刻の形の矩形は、画素を比べるときに除くので、書き方が変わっても画素には現れない。そこで、書き方を別に比べる。
 *
 * @param baseline 基準の書き方。記録がなければ undefined。
 * @param current 今回の書き方。記録がなければ undefined。
 * @returns 並びが違えば、その2つ。同じか、どちらかの記録がなくて比べられなければ null。
 */
export function compareShapes(
  baseline: readonly string[] | undefined,
  current: readonly string[] | undefined,
): ShapeChange | null {
  if (baseline === undefined || current === undefined) return null;
  const same =
    baseline.length === current.length &&
    baseline.every((shape, index) => shape === current[index]);
  return same ? null : { baseline, current };
}

// 違う位置を、いくつまで一覧に出すか。
const SHAPES_SHOWN = 3;

// 長い書き方は、最初に違う文字の前から、この長さだけを出す。書き方は、矩形の中の文も含み、長くなりうるため。
const EXCERPT_BEFORE = 12;
const EXCERPT_WIDTH = 48;

// `shape` を、`other` と最初に違う文字の近くだけにして返す。短ければ、そのまま返す。
function excerpt(text: string, against: string): string {
  if (text.length <= EXCERPT_WIDTH) return text;
  let common = 0;
  while (common < text.length && text[common] === against[common]) common += 1;
  const from = Math.max(0, common - EXCERPT_BEFORE);
  const to = from + EXCERPT_WIDTH;
  return `${from > 0 ? "…" : ""}${text.slice(from, to)}${to < text.length ? "…" : ""}`;
}

/**
 * 時刻の形の書き方の違いを、一覧に添える短い文にする。
 *
 * 違う位置(1 から数える)と、その前後の書き方を、`SHAPES_SHOWN` 個まで出す。数が違えば、数も添える。
 *
 * @param change 書き方の違い。
 * @returns 1行の文。
 */
export function describeShapeChange(change: ShapeChange): string {
  const parts: string[] = [];
  const shared = Math.min(change.baseline.length, change.current.length);
  for (let index = 0; index < shared; index += 1) {
    const before = String(change.baseline[index]);
    const after = String(change.current[index]);
    if (before !== after) {
      parts.push(
        `#${index + 1} "${excerpt(before, after)}" -> "${excerpt(after, before)}"`,
      );
    }
  }
  const shown = parts.slice(0, SHAPES_SHOWN);
  if (parts.length > SHAPES_SHOWN) {
    shown.push(`(${parts.length - SHAPES_SHOWN} more)`);
  }
  if (change.baseline.length !== change.current.length) {
    shown.push(`(${change.baseline.length} -> ${change.current.length} texts)`);
  }
  return shown.join(", ");
}

/** 画像の幅と高さ(画素)。 */
export type Size = { readonly width: number; readonly height: number };

/** 1枚の画像を比べた結果の、一覧に出す形。 */
export type Outcome =
  | { readonly kind: "same"; readonly name: string }
  | { readonly kind: "missing"; readonly name: string }
  | {
      readonly kind: "changed";
      readonly name: string;
      readonly ratio: number;
      /** 差分の画像。画素に違いがなく、時刻の形の書き方だけが違うときは null。 */
      readonly diffFile: string | null;
      /** 大きさが同じなら null。 */
      readonly sizes: {
        readonly baseline: Size;
        readonly current: Size;
      } | null;
      /** 時刻の形の書き方が違うとき、その違い。同じか、比べられなければ null。 */
      readonly shapes: ShapeChange | null;
    };

type Changed = Extract<Outcome, { kind: "changed" }>;

/**
 * 比べた結果を、出力する一覧の文字列にする。
 *
 * 変わった画像を、割合の大きい順に並べる。基準にない画像は、別に並べる。
 *
 * @param outcomes 画像ごとの結果。
 * @param baselineDir 基準のフォルダ。見出しに出す。
 * @returns 改行で区切った一覧。
 */
export function formatReport(
  outcomes: readonly Outcome[],
  baselineDir: string,
): string {
  const changed = outcomes
    .filter((outcome): outcome is Changed => outcome.kind === "changed")
    .sort((a, b) => b.ratio - a.ratio || compareNames(a.name, b.name));
  const missing = outcomes.filter((outcome) => outcome.kind === "missing");
  const compared = outcomes.length - missing.length;
  const lines =
    changed.length === 0
      ? [`No visual changes against ${baselineDir} (${compared} compared)`]
      : [
          `Visual changes against ${baselineDir}: ${changed.length} of ${compared}`,
          ...changed.map(changedLine),
        ];
  if (missing.length > 0) {
    lines.push(
      `No baseline for ${missing.length}:`,
      ...missing.map((outcome) => `  ${outcome.name}`),
    );
  }
  return lines.join("\n");
}

// ロケールで順が変わらないよう、文字コードの順で比べる。
function compareNames(a: string, b: string): number {
  if (a < b) return -1;
  return a > b ? 1 : 0;
}

function changedLine(outcome: Changed): string {
  const sizes =
    outcome.sizes === null
      ? ""
      : ` (${outcome.sizes.baseline.width}x${outcome.sizes.baseline.height} -> ${outcome.sizes.current.width}x${outcome.sizes.current.height})`;
  // 画素に違いがなく、隠れた文字の書き方だけが違うときは、割合の代わりに「text」と出す。
  const label =
    outcome.shapes !== null && outcome.ratio === 0
      ? "text"
      : formatRatio(outcome.ratio);
  const line = `  ${label.padStart(7)}  ${outcome.name}  ${outcome.diffFile ?? "(no diff image)"}${sizes}`;
  if (outcome.shapes === null) return line;
  return `${line}\n${" ".repeat(11)}masked text: ${describeShapeChange(outcome.shapes)}`;
}

// 1 画素でも違えば一覧に出すので、0.01% に満たない割合も、0.00% とは書かない。
function formatRatio(ratio: number): string {
  const percent = ratio * 100;
  return percent < 0.01 ? "<0.01%" : `${percent.toFixed(2)}%`;
}
