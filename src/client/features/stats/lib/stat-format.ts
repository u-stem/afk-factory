import { type ShareBar, shareBar } from "@/client/features/stats/lib/share-bar";
import { formatUsd } from "@/shared/duration";
import {
  METRIC_NONE_TEXT,
  NO_RECORDING_TEXT,
  type RecordedCount,
} from "@/shared/metrics-text";

/**
 * 大きな値の一部。単位(`%`、`日`、`時間`、`分`、`/ 3`)は、数より小さく控えめに出すため、数と分けて持つ。
 *
 * - `amount`: 大きく出す数
 * - `unit`: 小さく、控えめな色で出す単位
 * - `none`: 出せない数字の印。控えめな色で、太字にしない
 */
type ValuePart = {
  readonly text: string;
  readonly kind: "amount" | "unit" | "none";
};

/** 大きな値。 */
export type StatValue = readonly ValuePart[];

/**
 * 大きな値を、1つの文字列にする。読み上げの名前に使う(`67%`、`3 / 4`、`1時間30分`)。
 *
 * @param value 大きな値。
 * @returns 部分をつないだ文字列。
 */
export function valueText(value: StatValue): string {
  return value.map((part) => part.text).join("");
}

/** 出せない数字の値。 */
export const NO_VALUE: StatValue = [{ text: METRIC_NONE_TEXT, kind: "none" }];

/**
 * 記録の揃い方を添えた件数を、大きな値にする(`12` と `件`)。
 *
 * 記録が期間の一部だけでも、断りを付けない。どの日に記録がないかは、推移の吹き出しが伝える。
 *
 * @param recorded 件数。
 * @returns 大きな値。記録がなければ、出せない数字と同じ見た目の「記録なし」。
 */
export function recordedCountValue(recorded: RecordedCount): StatValue {
  return recorded.count === null
    ? [{ text: NO_RECORDING_TEXT, kind: "none" }]
    : [
        { text: String(recorded.count), kind: "amount" },
        { text: "件", kind: "unit" },
      ];
}

/**
 * 割合を百分率で書き始める、分母の下限。
 *
 * 分母がこれより小さいと、1件の違いで割合が 20 から33ポイント動く。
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

// 大きな数字の小さな行では、「7 / 12」の途中で改行しない。狭い幅で、「7 /」と「12」に分かれるのを避ける。
function unbreakable(text: string): string {
  return text.replaceAll(" ", "\u00a0");
}

// 百分率にする。一部だけのときは、1 から 99 に収める。199 / 200 が「100%」に、1 / 200 が「0%」に丸まると、全部か1件もないように読めるため。
function percent({ numerator, denominator }: Ratio): number {
  const rounded = Math.round((numerator / denominator) * 100);
  const partial = numerator > 0 && numerator < denominator;
  return partial ? Math.min(99, Math.max(1, rounded)) : rounded;
}

/**
 * 割合を、大きな値と、その下の小さな行にする。
 *
 * - 分母が 0: 「—」。小さな行はない
 * - 分母が 1 から 4: 分子を大きく、「/ 3」を単位と同じ小さな文字で続ける。小さな行は、数えたものの名前だけにする。割合にすると、少ない数を大きく見せるため
 * - 分母が 5 以上: 「67%」。小さな行に、数えたものの名前と「8 / 12」を出す
 *
 * @param ratio 割合の分子と分母。
 * @param noun 数えたものの名前(「PR」「実行」)。小さな行に出す。数の途中では改行しない。
 * @returns 大きな値と、小さな行(なければ undefined)。
 */
export function ratioTile(
  ratio: Ratio,
  noun: string,
): {
  readonly value: StatValue;
  readonly detail: string | undefined;
} {
  if (ratio.denominator === 0) return { value: NO_VALUE, detail: undefined };
  if (ratio.denominator < PERCENT_MIN_DENOMINATOR) {
    return {
      value: [
        { text: String(ratio.numerator), kind: "amount" },
        { text: ` / ${ratio.denominator}`, kind: "unit" },
      ],
      detail: noun,
    };
  }
  return {
    value: [
      { text: String(percent(ratio)), kind: "amount" },
      { text: "%", kind: "unit" },
    ],
    detail: `${noun} ${unbreakable(countText(ratio))}`,
  };
}

/**
 * 割合を、割合の文字と、その裏づけの数に分ける。表のセルのように、2つを別の字の大きさで出すときに使う。
 *
 * 分母が小さいときの決まりは、大きな値(`ratioTile`)と同じである。割合を書かないときは、数を文字に書くので、裏づけの数は付けない。
 *
 * @param ratio 割合の分子と分母。
 * @returns 割合の文字(`67%`、`2 / 3`、`—`)と、裏づけの数(`8 / 12`。なければ undefined)。
 */
export function ratioParts(ratio: Ratio): {
  readonly text: string;
  readonly counts: string | undefined;
} {
  if (ratio.denominator === 0) {
    return { text: METRIC_NONE_TEXT, counts: undefined };
  }
  const counts = countText(ratio);
  return ratio.denominator < PERCENT_MIN_DENOMINATOR
    ? { text: counts, counts: undefined }
    : { text: `${percent(ratio)}%`, counts };
}

/**
 * 割合の下に引く棒の形を作る。百分率を書く割合にだけ、棒を引く。
 *
 * 分母が小さいときの割合を、棒の長さで見せると、確かさを実際より大きく見せるため(1 / 1 は、端まで塗った棒になる)。
 *
 * @param ratio 割合の分子と分母。
 * @returns 棒の形。引かなければ undefined。
 */
export function ratioBar(ratio: Ratio): ShareBar | undefined {
  return ratio.denominator < PERCENT_MIN_DENOMINATOR
    ? undefined
    : shareBar(ratio.numerator, ratio.denominator);
}

/**
 * 割合を、箱の1行の値にする。大きな値と同じ決まりで、百分率の後ろに数を添える(`67%（8 / 12）`)。
 *
 * @param ratio 割合の分子と分母。
 * @returns 書いた文字列。
 */
export function ratioRowText(ratio: Ratio): string {
  const { text, counts } = ratioParts(ratio);
  return counts === undefined ? text : `${text}（${counts}）`;
}

/**
 * 割合を、数を添えずに短く書く(`67%`)。幅の狭い所で、割合だけを比べるときに使う。
 *
 * 分母が小さいときの決まりは、箱の1行の値(`ratioRowText`)と同じである。
 *
 * @param ratio 割合の分子と分母。
 * @returns 書いた文字列。
 */
export function ratioShortText(ratio: Ratio): string {
  return ratioParts(ratio).text;
}

/**
 * 金額が、全体のどれだけかを、百分率で書く(`59%`)。金額の横に添える。
 *
 * 並べた割合を足して読めるように、1%に満たないものは「<1%」にする。
 * 件数の割合(`ratioParts`)と違い、分母の大きさでは書き分けない。金額は、1件の違いで大きく動く数ではないため。
 *
 * @param part 金額。
 * @param total 全体の金額。
 * @returns 書いた文字列。全体が 0 なら undefined。
 */
export function amountShareText(
  part: number,
  total: number,
): string | undefined {
  if (total <= 0) return undefined;
  return part > 0 && part / total < 0.005
    ? "<1%"
    : `${percent({ numerator: part, denominator: total })}%`;
}

const MINUTE_MS = 60_000;
const HOURS_PER_DAY = 24;
const MINUTES_PER_HOUR = 60;

// 分の単位に丸める。時計のずれで負になっても、0 として扱う。
function roundedMinutes(ms: number): number {
  return Math.max(0, Math.round(ms / MINUTE_MS));
}

/**
 * 経った時間を、数と単位に分けて書く。長い時間は日と時間にする(`2日3時間`)。
 *
 * 分の単位に丸めてから分ける。1日以上は分を、書かない。
 * 1分に満たなければ「<1」と「分」にする。大きな値に「1分」と書くと、丸めた1分と区別できないため。
 * 画面に出す中央値と平均のための書き方で、`formatMinutes` とは、切り捨てずに丸める点が違う。
 *
 * @param ms 経った時間(ミリ秒)。出せない数字は null。
 * @returns 数と単位の並び。null は「—」。
 */
export function durationParts(ms: number | null): StatValue {
  if (ms === null) return NO_VALUE;
  const total = roundedMinutes(ms);
  if (total < 1) return unitParts([["<1", "分"]]);
  const hours = Math.floor(total / MINUTES_PER_HOUR);
  const minutes = total % MINUTES_PER_HOUR;
  if (hours === 0) return unitParts([[String(minutes), "分"]]);
  if (hours < HOURS_PER_DAY) {
    return unitParts([
      [String(hours), "時間"],
      [String(minutes), "分"],
    ]);
  }
  return unitParts([
    [String(Math.floor(hours / HOURS_PER_DAY)), "日"],
    [String(hours % HOURS_PER_DAY), "時間"],
  ]);
}

// 数と単位の組を、並べる。0 の単位は書かない。ただし、最初の組は、0 でも書く(呼ぶ側が、0 にならない最初の組を渡す)。
function unitParts(pairs: readonly (readonly [string, string])[]): StatValue {
  return pairs
    .filter(([amount], index) => index === 0 || amount !== "0")
    .flatMap(([amount, unit]) => [
      { text: amount, kind: "amount" as const },
      { text: unit, kind: "unit" as const },
    ]);
}

/**
 * 経った時間を、文字列で書く(`2日3時間`)。箱の1行の値に使う。
 *
 * @param ms 経った時間(ミリ秒)。出せない数字は null。
 * @returns 書いた文字列。null は「—」。1分に満たなければ「1分未満」。
 */
export function durationText(ms: number | null): string {
  if (ms === null) return METRIC_NONE_TEXT;
  if (roundedMinutes(ms) < 1) return "1分未満";
  // 数と単位が交互に並ぶので、空白を置かずに続けると「2日3時間」になる。
  return durationParts(ms)
    .map((part) => part.text)
    .join("");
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

// セントを書かなくなる金額。これより高いと、セントは、読む人の判断を変えない。
const WHOLE_USD_MIN = 100;

/**
 * 金額を短く書く(`$6.21`、`$2,273`)。100ドル以上は、セントを書かない。
 *
 * 大きな数字と、内訳の要点に使う。セントまで足し合わせる箱と表は、`usdText` を使う。
 *
 * @param usd 金額(米ドル)。
 * @returns 書いた文字列。
 */
export function shortUsdText(usd: number): string {
  // セントに丸めてから比べる。99.996 が「$100.00」にならないようにするため。
  return Math.round(usd * 100) / 100 < WHOLE_USD_MIN
    ? formatUsd(usd)
    : `$${Math.round(usd).toLocaleString("en-US")}`;
}

/**
 * 名前の後ろに、添える言葉を括弧で付ける。
 *
 * @param name 行か見出しの名前。
 * @param note 添える言葉。undefined なら、名前のまま返す。
 */
export function withNote(name: string, note: string | undefined): string {
  return note === undefined ? name : `${name}（${note}）`;
}
