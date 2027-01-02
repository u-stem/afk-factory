import { isOneOf } from "@/server/domain/is-one-of";
import { oneLine } from "@/server/domain/report-text";

/**
 * 画面の撮影の上限。設定にはしない。
 *
 * - `capMs`: コマンドを1回流す時間
 * - `screens`: 画面の数
 * - `imageBytes`: 画像1枚の大きさ
 * - `imageSide`: 画像の1辺の長さ(ピクセル)
 * - `listBytes`: 画面の一覧(`screens.json`)の大きさ
 * - `nameLength`: 画面の名前の長さ(コードポイントの数)
 */
export const SCREENSHOT_LIMITS = {
  capMs: 3 * 60_000,
  screens: 6,
  imageBytes: 4 * 1024 * 1024,
  imageSide: 16_384,
  listBytes: 64 * 1024,
  nameLength: 40,
} as const;

/** 画面を撮る幅。広い幅と狭い幅である。何ピクセルにするかは、コマンドが決める。 */
export const SCREENSHOT_WIDTHS = ["wide", "narrow"] as const;

export type ScreenshotWidth = (typeof SCREENSHOT_WIDTHS)[number];

/**
 * 撮れなかったか、一部しか撮れなかった理由の値。
 *
 * - `no_script`: 台本が、普通のファイルとしてなかったので、流さなかった
 * - `command_failed`: コマンドが 0 以外で終わったか、コマンドを流す VM を使えなくなった
 * - `timed_out`: コマンドが時間の上限までに終わらなかった
 * - `time_short`: 実行の時間が足りず、流さなかったか、途中で実行の上限に達した
 * - `not_restored`: 録画のコマンドの後に、作業のフォルダを戻せないままなので、流さなかった
 * - `no_list`: 画面の一覧(`screens.json`)がないか、決まりに合わない
 * - `no_images`: 使える画像が1枚もない。前の画像を消せず、流さなかったときも含む
 * - `missing_images`: コマンドは成功したが、ないか、使えない画像がある
 * - `unreadable_record`: 保存した記録を読み戻せなかった(読み戻すときだけ付ける。書き込みでは使わない)
 */
const SCREENSHOT_REASONS = [
  "no_script",
  "command_failed",
  "timed_out",
  "time_short",
  "not_restored",
  "no_list",
  "no_images",
  "missing_images",
  "unreadable_record",
] as const;

/** 撮れなかったか、一部しか撮れなかった理由。 */
export type ScreenshotReason = (typeof SCREENSHOT_REASONS)[number];

/** 値が `ScreenshotReason` かを答える。DB の列は検査しないので、読み戻すときに使う。 */
export function isScreenshotReason(
  value: string | null,
): value is ScreenshotReason {
  return isOneOf(SCREENSHOT_REASONS, value);
}

/** 撮った画面の、名前と、幅ごとの画像の有無。名前は、エージェントが書いた、信頼しない文である。 */
export type CapturedScreen = {
  readonly name: string;
} & Readonly<Record<ScreenshotWidth, boolean>>;

/** 撮った結果。画面は、画像を1枚でも残したときだけ持つ。 */
export type ScreenshotResult =
  | {
      /** すべて撮れた。 */
      readonly outcome: "captured";
      readonly reason: null;
      readonly screens: readonly CapturedScreen[];
    }
  | {
      /** 使える画像は残したが、足りないか、コマンドが最後まで終わらなかった。 */
      readonly outcome: "partial";
      readonly reason: ScreenshotReason;
      readonly screens: readonly CapturedScreen[];
    }
  | {
      readonly outcome: "not_captured";
      readonly reason: ScreenshotReason;
      readonly screens: null;
    };

/**
 * 画面の撮影の記録。実行ごとに1件である。
 *
 * コマンドを流す前に、途中(`started`)の行を書き、終えたら結果(`finished`)に書き換える。
 */
export type RunScreenshots = {
  readonly runId: string;
  /** 撮ったか、撮ろうとした、検証済みの先頭のコミット。その実行が PR を作ったか、更新した時点の、PR の先頭である。 */
  readonly headSha: string;
  /** 並べて見る見本を持つ、設計を書いた実行の ID。親のタスクの実行のことも、もう消えていることもある。 */
  readonly mockupRunId: string;
  /** 撮ったときに、人がその設計を承認していたか。 */
  readonly mockupApproved: boolean;
  /** 始めた時刻。 */
  readonly createdAt: Date;
} & (
  | { readonly state: "started" }
  | ({
      readonly state: "finished";
      /** コマンドの後に、作業のフォルダを戻せず、まだ片づけていないか。省くと、片づいている。 */
      readonly needsRestore?: boolean;
    } & ScreenshotResult)
);

/**
 * 画像のファイルの名前を返す。
 *
 * @param number 画面の並び順の番号。1 から振る。
 * @param width 幅。
 */
export function screenshotFileName(
  number: number,
  width: ScreenshotWidth,
): string {
  return `${number}-${width}.png`;
}

/**
 * コマンドが書いた画面の名前を、残す形にする。1行に畳み、長さを切る。
 *
 * @param names `screens.json` の名前。並びは、画像の番号の順。
 * @returns 残す名前。画面がないか、多すぎるか、名前が空か重なれば undefined。
 */
export function screenNamesOf(
  names: readonly string[],
): readonly string[] | undefined {
  const kept = names.map((name) =>
    oneLine(name, SCREENSHOT_LIMITS.nameLength, { truncated: false }),
  );
  const usable =
    kept.length > 0 &&
    kept.length <= SCREENSHOT_LIMITS.screens &&
    !kept.includes("") &&
    new Set(kept).size === kept.length;
  return usable ? kept : undefined;
}

/**
 * 残した画像のファイルの名前を並べる。
 *
 * @param screens 撮った画面。並びは、画像の番号の順。
 */
export function screenshotFilesOf(
  screens: readonly CapturedScreen[],
): readonly string[] {
  return screens.flatMap((screen, index) =>
    SCREENSHOT_WIDTHS.filter((width) => screen[width]).map((width) =>
      screenshotFileName(index + 1, width),
    ),
  );
}

/**
 * コマンドの終わり方と、確かめた画像から、撮った結果を決める。
 *
 * コマンドが失敗しても、使える画像は残す。画像は1枚ずつ独立しているためである。
 *
 * @param failed コマンドが失敗した理由。0 で終われば undefined。
 * @param screens 一覧の画面ごとの、使える画像の有無。一覧を読めなければ undefined。
 */
export function screenshotResultOf(
  failed: ScreenshotReason | undefined,
  screens: readonly CapturedScreen[] | undefined,
): ScreenshotResult {
  const files = screens === undefined ? 0 : screenshotFilesOf(screens).length;
  if (screens === undefined || files === 0) {
    const reason = failed ?? (screens === undefined ? "no_list" : "no_images");
    return { outcome: "not_captured", reason, screens: null };
  }
  const missing =
    files < screens.length * SCREENSHOT_WIDTHS.length
      ? "missing_images"
      : undefined;
  const reason = failed ?? missing;
  return reason === undefined
    ? { outcome: "captured", reason: null, screens }
    : { outcome: "partial", reason, screens };
}

// PNG の印と、その後に続く、IHDR の塊の長さと種類。
const PNG_START = [
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44,
  0x52,
];
// 終わりを示す、IEND の塊の全体。途中で切れたファイルは、これで終わらない。
const PNG_END = [0, 0, 0, 0, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82];
// IHDR の、幅と高さの位置。
const WIDTH_AT = 16;
const HEIGHT_AT = 20;
// 印、IHDR の塊、IEND の塊だけの長さ。これより短いファイルは、縦横を読めない。
const PNG_MIN_BYTES = 45;

/**
 * 画像のファイルの中身を、使える画像と見なせるかを答える。大きさと、PNG の先頭と終わりと、縦横を確かめる。
 *
 * 中身は、リポジトリのコマンドが書いた、信頼しないデータである。撮った後と、画面に返すときの両方で使う。
 * 間の塊は読まない。壊れていれば、画面が描けないだけである。
 *
 * @param data ファイルの中身。
 */
export function isUsableScreenshot(data: Uint8Array): boolean {
  const { imageBytes, imageSide } = SCREENSHOT_LIMITS;
  if (data.byteLength < PNG_MIN_BYTES || data.byteLength > imageBytes) {
    return false;
  }
  const hasAt = (offset: number, expected: readonly number[]) =>
    expected.every((byte, index) => data[offset + index] === byte);
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  return (
    hasAt(0, PNG_START) &&
    hasAt(data.byteLength - PNG_END.length, PNG_END) &&
    [WIDTH_AT, HEIGHT_AT]
      .map((offset) => view.getUint32(offset))
      .every((side) => side > 0 && side <= imageSide)
  );
}
