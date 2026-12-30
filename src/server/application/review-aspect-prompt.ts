import {
  REVIEW_ASPECT_STANCES,
  type ReviewAspect,
} from "@/server/domain/review-aspect";
import { type MethodFile, reviewMethodOf } from "@/server/domain/stage-methods";

// 観点ごとの、差し替えさせない決まり。見方のファイル(`afk-review-<観点>.md`)の後に続ける。
// 理由: 影響の一覧は、人が PR で読み、設計どおりの欠陥を見逃さない決まりは、プロダクトの好みではないため。見方のファイルに置くと、差し替えで消える。
// 消してよい条件: 影響の一覧を PR に出すのをやめたとき。設計の行は、設計どおりの欠陥を、ほかの観点がいつも挙げると確かめたとき。
const FIXED_RULES: Partial<Record<ReviewAspect, string>> = {
  impact:
    "この変更で動きが変わる、ほかの場所、状態、場合をすべて挙げ、1つずつ、壊れないかを見ます。挙げた場所は、問題がなくても、見た結果を添えて、報告の `checked` に「**影響**: 」で始めて書いてください。1件に収まらなければ、3件までに分けてください。",
  design: "設計どおりでも、壊れる所は指摘にしてください。",
};

// 使う人の立場で、食い違いの書き方と印を決める行。
// 理由: 差し替えで消えると、好みの違いまで重い印が付き、再レビューで、書く指摘を絞る決まりが守られないことがあるため。
// 消してよい条件: 報告の `label` の欄の決まり(`reviewReportFieldLines`)だけで、画面の指摘の印が揃うと確かめたとき。
const UI_FINDING_LINE =
  "    - 食い違いは、決まりの文書の場所(ファイルと節)か、先例のファイルを本文に添えて、指摘にしてください。決まりの文書に反するものは、実害がなければ `nits` にしてください。再レビューで、書く指摘の範囲や印を絞るよう頼んだときは、その決まりに従ってください。";

// 見方のファイルの1行目を、立場の名前の後に続けられるか。見出し、箇条書き、番号で始まる行は、続けると読めない。
const OPENING_SENTENCE = /^[^\s\d#*>|`+・-].*。$/;

// 1つの観点の行。見方のファイルが、いくつもの行を持つときは、続きを子の行にする。
// 空の行は除く。段落を分けると、子が親から離れて読めるためである。
function linesOfAspect(
  aspect: ReviewAspect,
  methods: readonly MethodFile[],
): string[] {
  const lines = (reviewMethodOf(aspect, methods) ?? "")
    .split(/\r?\n/)
    .filter((line) => line.trim() !== "");
  const [first = ""] = lines;
  const opening = OPENING_SENTENCE.test(first) ? first : "";
  return [
    `  - \`${aspect}\`: ${REVIEW_ASPECT_STANCES[aspect]}です。${opening}${FIXED_RULES[aspect] ?? ""}`,
    ...(opening === "" ? lines : lines.slice(1)).map((line) => `    ${line}`),
    ...(aspect === "ui" ? [UI_FINDING_LINE] : []),
  ];
}

/**
 * 当てはまる観点の立場に、1つずつ立って読ませる行。PR のレビューと、PR 前のレビューが共有する。
 *
 * 子の箇条書きは、親の行と1つの段落に入れる。段落を分けると、子が親から離れて読める。
 *
 * @param aspects 変更に当てはまる観点(`aspectsOf`)。読ませる順。
 * @param methods この実行に渡した手法のファイル。観点の見方(`afk-review-<観点>.md`)を使う。
 * @returns 頼みに足す行。
 */
export function aspectLines(
  aspects: readonly ReviewAspect[],
  methods: readonly MethodFile[],
): string {
  return [
    "- 次の立場(観点)に、上から1つずつ立って読んでください。立場ごとに、「この変更なら、何が起きると困るか」を先に挙げ、それが起きる入力、状態、場所を探して、変更を崩しにかかってください。",
    ...aspects.flatMap((aspect) => linesOfAspect(aspect, methods)),
    // 理由: 見方は、プロダクトとリポジトリが差し替えられるので、書かないと、印や書く場所の決まりまで、差し替えた文が変えうるため。
    // 消してよい条件: 見方のファイルを、差し替えられなくしたとき。
    "  - 立場ごとの見方が、この頼みの決まりと食い違うときは、決まりを優先してください。",
    "  - 指摘には、壊れる具体的な場面(入力、状態、場所)を書いてください。見つからない立場は、指摘なしでかまいません。何を探したかを、報告の `checked` に、すべての立場をまとめて1件で書いてください。",
  ].join("\n");
}

/**
 * 指摘に、気づいた観点を付けさせる行。報告の欄の決まり(`reviewReportFieldLines`)が使う。
 *
 * @param aspects レビューに見させた観点。
 * @returns 欄の決まりの1行。
 */
export function aspectFieldLine(aspects: readonly ReviewAspect[]): string {
  // 理由: 書かないと、どの観点が不具合を見つけているかを数えられず、観点を足すか外すかを決められないため。
  // 消してよい条件: 観点ごとの指摘の数を、`afktory metrics` に出すのをやめたとき。
  return `  - \`aspect\`(観点): その点に気づいた立場です。${aspects.map((aspect) => `\`${aspect}\``).join("、")} のどれかを1つ書いてください。2つ以上に当たるときは、害が起きる側を選びます。`;
}
