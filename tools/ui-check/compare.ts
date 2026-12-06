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

/** 2 枚の画像を比べた結果。 */
export type Comparison = {
  /** 違う画素の数。矩形の範囲は数えない。 */
  readonly changedPixels: number;
  /** 違う画素の、2 枚を重ねた外枠の面積に対する割合(0 から 1)。 */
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
      let color: Rgb;
      if (masked[y * width + x] === 1) {
        color = MASKED;
      } else if (!inCurrent && !inBaseline) {
        color = OUTSIDE;
      } else if (inCurrent && inBaseline && !differs(current, baseline, x, y)) {
        color = faded(current, x, y);
      } else {
        changedPixels += 1;
        color = CHANGED;
      }
      const at = (y * width + x) * 4;
      data.set(color, at);
      data[at + 3] = 255;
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

// 今回の画像の画素を、灰色にして薄くする。
function faded(image: RgbaImage, x: number, y: number): Rgb {
  const at = (y * image.width + x) * 4;
  const luminance =
    0.299 * (image.data[at] ?? 0) +
    0.587 * (image.data[at + 1] ?? 0) +
    0.114 * (image.data[at + 2] ?? 0);
  const value = Math.round(255 - (255 - luminance) * FADE);
  return [value, value, value];
}

/** 画像の幅と高さ(画素)。 */
export type Size = { readonly width: number; readonly height: number };

/** 1 枚の画像を比べた結果の、一覧に出す形。 */
export type Outcome =
  | { readonly kind: "same"; readonly name: string }
  | { readonly kind: "missing"; readonly name: string }
  | {
      readonly kind: "changed";
      readonly name: string;
      readonly ratio: number;
      readonly diffFile: string;
      /** 大きさが同じなら null。 */
      readonly sizes: {
        readonly baseline: Size;
        readonly current: Size;
      } | null;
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
    .sort((a, b) => b.ratio - a.ratio || a.name.localeCompare(b.name));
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

function changedLine(outcome: Changed): string {
  const sizes =
    outcome.sizes === null
      ? ""
      : ` (${outcome.sizes.baseline.width}x${outcome.sizes.baseline.height} -> ${outcome.sizes.current.width}x${outcome.sizes.current.height})`;
  return `  ${formatRatio(outcome.ratio).padStart(7)}  ${outcome.name}  ${outcome.diffFile}${sizes}`;
}

// 1 画素でも違えば一覧に出すので、0.01% に満たない割合も、0.00% とは書かない。
function formatRatio(ratio: number): string {
  const percent = ratio * 100;
  return percent < 0.01 ? "<0.01%" : `${percent.toFixed(2)}%`;
}
