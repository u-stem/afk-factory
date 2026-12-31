import { OVERVIEW_SIZES as SIZES } from "@/server/domain/overview";

/**
 * 図解の部品の欄の説明を作る。設計の図解と、タスクの説明の図解の頼みが、同じ文を使う。
 *
 * @param uses 部品をいつ使うかの文。頼みごとに違うものだけを受ける。
 * @returns 頼みの文の行。`blocks` の欄の説明のすぐ後に置く。
 */
export function overviewPartLines(uses: {
  readonly flow: string;
  readonly list: string;
}): string[] {
  return [
    `  - \`flow\`: 流れと分岐。${uses.flow}\`trunk\` は、きっかけから順に${SIZES.trunk}つまで。\`branches\` は、最後の所から分かれる場合で、${SIZES.branches}つまで。\`when\` は場合、\`action\` はすること、\`note\` は補足、\`result\` はどう終わるかです。分かれなければ、\`branches\` は空にします。`,
    `  - \`table\`: 場合ごとの違い。列は${SIZES.columns}つまで、行は${SIZES.rows}つまでで、どの行も、見出しと同じ数の列にします。中の1つずつにも \`tone\` を付けます。ふつうは \`plain\` です。`,
    `  - \`numbers\`: 上限や回数など、判断に使う数。${SIZES.numbers}つまで。\`value\` は「2回」「10分」のように、単位まで書きます。`,
    // 理由: 数だけを限ると、変わらないものを思いつくだけ並べ、語だけなので、何が変わらないのかも読めなかったため。
    // 消してよい条件: この行の後ろの2文を外した図解でも、変わらないことが、変わると思いそうなものだけになり、文で書かれるのを確かめたとき。
    `  - \`list\`: 短い文の並び。${uses.list}${SIZES.list}つまで。語ではなく、それだけで意味の通る文にします。変わらないことは、変わると思われそうなものだけを書きます。`,
    `  - \`steps\`: 順番のある手順。人が確かめる順などに使います。${SIZES.steps}つまで。`,
    "  - `diagram`: Mermaid の文。もの同士のつながりなど、ほかの部品で表せないときだけ使います。",
  ];
}

/** 図解の部品の、長さの上限と、色の意味の決まり。欄の説明の後に置く。 */
export const OVERVIEW_PART_RULES = [
  `- 図の部品の長さの上限: \`title\` は${SIZES.title}文字、札(\`text\` と \`tone\` の組)と \`value\` と表の見出しは${SIZES.mark}文字、\`action\` と手順の \`text\` と表の中と \`list\` の1つずつは${SIZES.text}文字、\`note\` は${SIZES.note}文字。超えた答えは、受け取りません。`,
  // 理由: 止まることのすべてに `caution` を付けると、赤が並び、戻せない変更が目立たないため。
  // 消してよい条件: 色の意味の説明を外した図解でも、`caution` が、戻せないことと失敗につながることだけに付くことを確かめたとき。
  "- `tone` は、色の意味です。`main` はこの変更がすること、`good` は済むことと変わらないこと、`person` は読む人が手を動かすこと、`caution` は戻せないことと、費用や失敗につながること、`plain` はどれでもないこと。色が多いと目立たないので、迷ったら `plain` にしてください。",
] as const;
