import { formatUsd } from "@/shared/duration";
import { METRIC_NONE_TEXT } from "@/shared/metrics-text";

/**
 * 大きな値の一部。単位(`%`、`日`、`時間`、`分`)は、数より小さく控えめに出すため、数と分けて持つ。
 * 並べて読むと、普通の書き方の文字列になる。
 */
type ValuePart = {
  readonly text: string;
  /** 単位なら true。 */
  readonly unit: boolean;
};

/** 大きな値。 */
export type StatValue = readonly ValuePart[];

/** 出せない数字の値。 */
export const NO_VALUE: StatValue = [{ text: METRIC_NONE_TEXT, unit: false }];

/**
 * 割合を百分率で書き始める、分母の下限。
 *
 * 分母がこれより小さいと、1件の違いで割合が 20 から 33 ポイント動く。
 * 数が少ないうちは、割合ではなく、数をそのまま見せる。
 */
const PERCENT_MIN_DENOMINATOR = 5;

/** 割合の分子と分母。API の割合の形。 */
type Ratio = {
  readonly numerator: number;
  readonly denominator: number;
};

function countText({ numerator, denominator }: Ratio): string {
  return `${numerator} / ${denominator}`;
}

function percent({ numerator, denominator }: Ratio): number {
  return Math.round((numerator / denominator) * 100);
}

/**
 * 割合を、大きな値と、その下の小さな行にする。
 *
 * - 分母が 0: 「—」。小さな行はない
 * - 分母が 1 から 4: 「2 / 3」の数のまま。小さな行はない。割合にすると、少ない数を大きく見せるため
 * - 分母が 5 以上: 「67%」。小さな行に「8 / 12」を出す
 *
 * @param ratio 割合の分子と分母。
 * @returns 大きな値と、小さな行(なければ undefined)。
 */
export function ratioTile(ratio: Ratio): {
  readonly value: StatValue;
  readonly detail: string | undefined;
} {
  if (ratio.denominator === 0) return { value: NO_VALUE, detail: undefined };
  if (ratio.denominator < PERCENT_MIN_DENOMINATOR) {
    return {
      value: [{ text: countText(ratio), unit: false }],
      detail: undefined,
    };
  }
  return {
    value: [
      { text: String(percent(ratio)), unit: false },
      { text: "%", unit: true },
    ],
    detail: countText(ratio),
  };
}

/**
 * 割合を、明細の1行の値にする。大きな値と同じ決まりで、百分率の後ろに数を添える(`67%（8 / 12）`)。
 *
 * @param ratio 割合の分子と分母。
 * @returns 書いた文字列。
 */
export function ratioRowText(ratio: Ratio): string {
  if (ratio.denominator === 0) return METRIC_NONE_TEXT;
  if (ratio.denominator < PERCENT_MIN_DENOMINATOR) return countText(ratio);
  return `${percent(ratio)}%（${countText(ratio)}）`;
}

const MINUTE_MS = 60_000;
const HOURS_PER_DAY = 24;
const MINUTES_PER_HOUR = 60;

/**
 * 経った時間を、数と単位に分けて書く。長い時間は日と時間にする(`2 日 3 時間`)。
 *
 * 分の単位に丸めてから分ける。1 日以上は分を、書かない。
 * 画面に出す中央値と平均のための書き方で、実行の時間(`formatMinutes`)とは、日を使う点が違う。
 *
 * @param ms 経った時間(ミリ秒)。出せない数字は null。
 * @returns 数と単位の並び。null は「—」。1分未満は「1 分未満」。
 */
export function durationParts(ms: number | null): StatValue {
  if (ms === null) return NO_VALUE;
  const total = Math.round(ms / MINUTE_MS);
  if (total < 1) {
    return [
      { text: "1", unit: false },
      { text: "分未満", unit: true },
    ];
  }
  const hours = Math.floor(total / MINUTES_PER_HOUR);
  const minutes = total % MINUTES_PER_HOUR;
  if (hours === 0) return unitParts([[minutes, "分"]]);
  if (hours < HOURS_PER_DAY) {
    return unitParts([
      [hours, "時間"],
      [minutes, "分"],
    ]);
  }
  return unitParts([
    [Math.floor(hours / HOURS_PER_DAY), "日"],
    [hours % HOURS_PER_DAY, "時間"],
  ]);
}

// 0 の単位は書かない。ただし、最初の単位は、0 でも書く(呼ぶ側が、0 にならない最初の単位を渡す)。
function unitParts(pairs: readonly (readonly [number, string])[]): StatValue {
  return pairs
    .filter(([amount], index) => index === 0 || amount > 0)
    .flatMap(([amount, unit]) => [
      { text: String(amount), unit: false },
      { text: unit, unit: true },
    ]);
}

/**
 * 経った時間を、文字列で書く(`2 日 3 時間`)。明細の1行の値に使う。
 *
 * @param ms 経った時間(ミリ秒)。出せない数字は null。
 * @returns 書いた文字列。
 */
export function durationText(ms: number | null): string {
  // 数と単位が交互に並ぶので、空白で続けると「2 日 3 時間」になる。
  return durationParts(ms)
    .map((part) => part.text)
    .join(" ");
}

/**
 * 金額を書く(`$2.31`)。
 *
 * @param usd 金額(米ドル)。出せない数字は null。
 * @returns 書いた文字列。null は「—」。
 */
export function usdText(usd: number | null): string {
  return usd === null ? METRIC_NONE_TEXT : formatUsd(usd);
}

/**
 * 平均を、小数1桁で書く(`0.5`)。
 *
 * @param average 平均。出せない数字は null。
 * @returns 書いた文字列。null は「—」。
 */
export function averageText(average: number | null): string {
  return average === null ? METRIC_NONE_TEXT : average.toFixed(1);
}
