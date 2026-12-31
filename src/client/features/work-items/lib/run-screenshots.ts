import type { Run } from "@/client/features/work-items/api/work-items-api";

/** 実行の回に出す、画面の撮影の記録。 */
export type RunScreenshotsRecord = NonNullable<Run["screenshots"]>;

/** 画像を1枚でも残した撮影の記録。 */
export type CapturedScreenshots = Exclude<
  RunScreenshotsRecord,
  { readonly outcome: "not_captured" }
>;

/** 撮った画面の、名前と、幅ごとの画像の有無。名前は、エージェントが書いた文なので、文字としてだけ出す。 */
type CapturedScreen = CapturedScreenshots["screens"][number];

/** 画面を撮る幅。 */
export type ScreenshotWidth = Exclude<keyof CapturedScreen, "name">;

/** 撮れなかったか、一部しか撮れなかった理由の値。 */
export type ScreenshotReason = NonNullable<RunScreenshotsRecord["reason"]>;

/** 見本と画像の上に置く名前。後ろに、撮ったコミットを添える。拡大のダイアログの題にも使う。 */
export const SCREENSHOTS_LABEL = "実装した画面";

/** 並べる見本が、親のタスクのものであることを伝える文。 */
export const PARENT_MOCKUP_NOTE = "親のタスク全体のモックアップです。";

/** 並べる見本が、もう残っていないときの文。 */
export const MOCKUP_GONE_TEXT = "モックアップは残っていません。";

/** 選んだ画像が、撮れていないときの文。 */
export const SCREENSHOT_MISSING_TEXT = "この画像は撮れていません。";

/** 画像を読めなかったときに、画像の代わりに出す文。 */
export const SCREENSHOT_LOAD_FAILED_TEXT = "画像を読み込めませんでした";

const WIDTH_LABELS: Readonly<Record<ScreenshotWidth, string>> = {
  wide: "広い幅",
  narrow: "狭い幅",
};

/** 幅の選択肢。並べる順である。 */
export const WIDTH_OPTIONS: readonly {
  readonly value: ScreenshotWidth;
  readonly label: string;
}[] = [
  { value: "wide", label: WIDTH_LABELS.wide },
  { value: "narrow", label: WIDTH_LABELS.narrow },
];

// 理由の値ごとに決まった文の部品。コマンドの出力は、混ぜない。
// `cause` は、後ろに「ため」を続ける。`result` は、画像が1枚もないときに、その後ろに続ける文。
const NOT_KEPT = "画面の画像を残せませんでした。";
const NOT_RUN = "画面を撮影していません。";
const REASONS: Readonly<
  Record<ScreenshotReason, { readonly cause: string; readonly result: string }>
> = {
  no_script: { cause: "撮る画面の台本がなかった", result: NOT_RUN },
  command_failed: { cause: "撮影のコマンドが失敗した", result: NOT_KEPT },
  timed_out: {
    cause: "撮影のコマンドが時間内に終わらなかった",
    result: NOT_KEPT,
  },
  time_short: { cause: "実行の時間が足りなかった", result: NOT_KEPT },
  not_restored: {
    cause: "録画の後に作業のフォルダを元に戻せなかった",
    result: NOT_RUN,
  },
  no_list: { cause: "撮った画面の一覧を読めなかった", result: NOT_KEPT },
  no_images: { cause: "画像のファイルを用意できなかった", result: NOT_KEPT },
  missing_images: {
    cause: "画像のファイルがないか使えなかった",
    result: NOT_KEPT,
  },
  unreadable_record: {
    cause: "撮影の記録を読めなかった",
    result: "画面の画像を表示できません。",
  },
};

/**
 * 画像が1枚もない理由を伝える1文。
 *
 * @param reason 撮れなかった理由の値。
 */
export function notCapturedText(reason: ScreenshotReason): string {
  const { cause, result } = REASONS[reason];
  return `${cause}ため${result}`;
}

/**
 * 一部の画像が足りないことを、枚数と理由で伝える文。
 *
 * 一覧の画像がすべてあっても、コマンドが最後まで終わらなければ、足りない画面がありうる。そのときは、枚数を言わずに、そう伝える。
 *
 * @param record 画像を残した記録。
 * @returns 文。すべて撮れていれば undefined。
 */
export function missingImagesText(
  record: CapturedScreenshots,
): string | undefined {
  if (record.reason === null) return undefined;
  const { cause } = REASONS[record.reason];
  const total = record.screens.length * WIDTH_OPTIONS.length;
  const missing = record.screens
    .flatMap((screen) => WIDTH_OPTIONS.map(({ value }) => screen[value]))
    .filter((captured) => !captured).length;
  return missing === 0
    ? `${cause}ため足りない画面があるかもしれません。`
    : `${total}枚のうち${missing}枚を撮れませんでした。${cause}ためです。`;
}

/**
 * 並べる見本の名前。見出しと、枠の読み上げの名前に使う。
 *
 * @param approved 撮ったときに、人が見本の設計を承認していたか。
 */
export function comparedMockupLabel(approved: boolean): string {
  return approved ? "承認したモックアップ" : "モックアップ（人は未承認）";
}

/**
 * 画像の名前。どの画面のどの幅かを言う。見出しと、読み上げの名前に使う。
 *
 * @param name 画面の名前。
 * @param width 幅。
 */
export function screenshotLabel(name: string, width: ScreenshotWidth): string {
  return `${name}（${WIDTH_LABELS[width]}）`;
}

/** 見せる画像の選び。`screen` は、画面の並びの位置で、0 から始まる。 */
export type ScreenshotChoice = {
  readonly screen: number;
  readonly width: ScreenshotWidth;
};

/**
 * 開いたときに見せる画像を決める。撮れた画像のうち、並びの先頭のもので、同じ画面では広い幅を先にする。
 *
 * @param screens 撮った画面。
 */
export function firstScreenshot(
  screens: readonly CapturedScreen[],
): ScreenshotChoice {
  const choices = screens.flatMap((_, screen) =>
    WIDTH_OPTIONS.map(({ value }) => ({ screen, width: value })),
  );
  return (
    choices.find(({ screen, width }) => screens[screen]?.[width] === true) ?? {
      screen: 0,
      width: "wide",
    }
  );
}

/**
 * 選ばれた値を、幅として読む。
 *
 * @param value 選択肢の値。
 * @returns 幅。選択肢にない値なら undefined。
 */
export function parseScreenshotWidth(
  value: string,
): ScreenshotWidth | undefined {
  return WIDTH_OPTIONS.find((option) => option.value === value)?.value;
}
