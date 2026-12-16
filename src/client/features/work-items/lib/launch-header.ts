import type { SectionMark } from "@/client/features/work-items/lib/work-log";

// 見出しの部品の幅の見積もり(px)。13px の字で、実際に撮って測った値。
// 名前は、全角の字を 12.5px、半角の字を 6px で数える。
const FULL_WIDTH_PX = 12.5;
const HALF_WIDTH_PX = 6;
// 時刻(「12月16日 16:36」)と、短い形の版(「v2.1.348」)と、費用(「$12.34」まで)。
const TIME_PX = 95;
const VERSION_PX = 55;
// 見出しが `LONG_VERSION_FROM_PX` 以上の幅なら、版は長い形(「Claude Code 2.1.348」)になる(`LaunchVersion` の `@md`)。
const LONG_VERSION_PX = 130;
const LONG_VERSION_FROM_PX = 448;
const COST_PX = 38;
// 印の幅(アイコンと文字)。閉じている間だけ出るが、費用が開閉で出入りしないよう、いつも数える。
const MARK_PX: Readonly<Record<SectionMark, number>> = {
  ended_error: 84,
  has_error: 73,
  running: 40,
};
// 部品の間のすき間と、矢印と、見出しの左右の余白。
const GAP_PX = 8;
const CHEVRON_PX = 16;
const PADDING_PX = 16;

// 費用を消す見出しの幅(rem)と、そのクラス。Tailwind は、クラスを文字列として拾うので、組み立てずに全部を書く。
// 幅は、見出し(`@container`)の幅で、この幅より狭いと、費用を見えなくする(読み上げには残す)。
// 24.5rem までは 0.5rem ごと、それより広い段は 1rem ごとにする。
const COST_HIDDEN_BELOW = [
  [17, "@max-[17rem]:sr-only"],
  [17.5, "@max-[17.5rem]:sr-only"],
  [18, "@max-[18rem]:sr-only"],
  [18.5, "@max-[18.5rem]:sr-only"],
  [19, "@max-[19rem]:sr-only"],
  [19.5, "@max-[19.5rem]:sr-only"],
  [20, "@max-[20rem]:sr-only"],
  [20.5, "@max-[20.5rem]:sr-only"],
  [21, "@max-[21rem]:sr-only"],
  [21.5, "@max-[21.5rem]:sr-only"],
  [22, "@max-[22rem]:sr-only"],
  [22.5, "@max-[22.5rem]:sr-only"],
  [23, "@max-[23rem]:sr-only"],
  [23.5, "@max-[23.5rem]:sr-only"],
  [24, "@max-[24rem]:sr-only"],
  [24.5, "@max-[24.5rem]:sr-only"],
  [25, "@max-[25rem]:sr-only"],
  [26, "@max-[26rem]:sr-only"],
  [27, "@max-[27rem]:sr-only"],
  [28, "@max-[28rem]:sr-only"],
  [29, "@max-[29rem]:sr-only"],
  [30, "@max-[30rem]:sr-only"],
  [31, "@max-[31rem]:sr-only"],
  [32, "@max-[32rem]:sr-only"],
  [33, "@max-[33rem]:sr-only"],
  [34, "@max-[34rem]:sr-only"],
  [35, "@max-[35rem]:sr-only"],
  [36, "@max-[36rem]:sr-only"],
  [37, "@max-[37rem]:sr-only"],
  [38, "@max-[38rem]:sr-only"],
] as const;

// 版が長い形になる幅(`@min-md`)のうち、長い形が入らない幅で、費用を消す段。
// 短い形の版が入る幅(448px 未満)で、長い形では入らない見出しは、長い形になった幅の続きで、費用を消す。
const COST_HIDDEN_LONG_VERSION = [
  [29, "@min-md:@max-[29rem]:sr-only"],
  [30, "@min-md:@max-[30rem]:sr-only"],
  [31, "@min-md:@max-[31rem]:sr-only"],
  [32, "@min-md:@max-[32rem]:sr-only"],
  [33, "@min-md:@max-[33rem]:sr-only"],
  [34, "@min-md:@max-[34rem]:sr-only"],
  [35, "@min-md:@max-[35rem]:sr-only"],
  [36, "@min-md:@max-[36rem]:sr-only"],
  [37, "@min-md:@max-[37rem]:sr-only"],
] as const;

// 表から、見積もりの幅(rem)以上の、いちばん狭い段のクラスを選ぶ。どの段も狭ければ、いちばん広い段にする。
function stepOf(
  table: readonly (readonly [number, string])[],
  rem: number,
): string {
  return table.reduce((chosen, step) => (chosen[0] >= rem ? chosen : step))[1];
}

// 全角の字を 12.5px、半角の字を 6px として、文字列の幅を見積もる。
function textPx(text: string): number {
  return Array.from(text).reduce(
    (sum, char) =>
      sum + (char.charCodeAt(0) < 128 ? HALF_WIDTH_PX : FULL_WIDTH_PX),
    0,
  );
}

/**
 * 起動の見出しで、費用を見えなくするクラスを選ぶ。
 *
 * 費用は、版より先に消す。名前と時刻と印と矢印は、縮めず、切らない。
 * そのため、名前、時刻、版、印、費用、矢印が、1行にすべて入る幅を見積もり、それより狭い見出しでは、費用を消す。
 * 名前(「PR 前のレビュー」は長い)と、印の種類が、必要な幅を決める。見積もりは、実際の描画で確かめる値の上に、余裕を持たせている。
 * 印は、閉じている間だけ出る。開閉で費用が出入りしないよう、印は、開閉によらず数える。
 *
 * @param label 見出しに書く、起動の名前。
 * @param marks 区切りの印(`sectionMarksOf`)。開いているかによらず渡す。
 * @returns 見えなくするクラス(`@max-[22.5rem]:sr-only` のような形)。見積もりより広い幅のうち、いちばん近い段を選ぶ。
 */
export function costHiddenClassOf(
  label: string,
  marks: readonly SectionMark[],
): string {
  const marksPx = marks.reduce((sum, mark) => sum + GAP_PX + MARK_PX[mark], 0);
  const needPx =
    textPx(label) +
    GAP_PX +
    TIME_PX +
    GAP_PX +
    VERSION_PX +
    marksPx +
    GAP_PX +
    COST_PX +
    GAP_PX +
    CHEVRON_PX +
    PADDING_PX;
  // 短い形の版で入る幅は、`LONG_VERSION_FROM_PX` 未満である。そこまでで入らないなら、長い形の版が入る幅まで、費用を出さない。
  if (needPx >= LONG_VERSION_FROM_PX) {
    return stepOf(
      COST_HIDDEN_BELOW,
      (needPx + LONG_VERSION_PX - VERSION_PX) / 16,
    );
  }
  const short = stepOf(COST_HIDDEN_BELOW, needPx / 16);
  // 短い形の版が入る見出しでも、`LONG_VERSION_FROM_PX` 以上の幅では、版が長い形になる。長い形が入る幅まで、費用を消す。
  const longPx = needPx + LONG_VERSION_PX - VERSION_PX;
  if (longPx <= LONG_VERSION_FROM_PX) return short;
  return `${short} ${stepOf(COST_HIDDEN_LONG_VERSION, longPx / 16)}`;
}
