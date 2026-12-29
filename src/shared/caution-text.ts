/** 画面と `afkctl` が、注意が必要な変更に付ける名前。PR の本文の見出しにも、同じ語を書く。 */
export const CAUTION_LABEL = "注意が必要な変更";

/**
 * 注意が必要な変更の種類の並び。API の実行の `changeSummary.flags` である。
 *
 * 端末では洗った値(`Safe`)を、画面では洗わない値を受けるので、読むだけの形で受ける。
 */
export type CautionView = readonly {
  /** 種類の短い名前。統計の表の行の名前と同じ(「マイグレーション」「依存」)。 */
  readonly label: string;
}[];

/**
 * 注意が必要な変更を、1行にする。
 *
 * @param flags API の実行の `changeSummary.flags`。
 * @returns 「注意が必要な変更: マイグレーション、依存」の形の文。1つもなければ undefined。
 */
export function cautionLine(flags: CautionView): string | undefined {
  return flags.length === 0
    ? undefined
    : `${CAUTION_LABEL}: ${flags.map((flag) => flag.label).join("、")}`;
}
