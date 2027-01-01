import { mockupReviewLines } from "@/server/application/mockup-prompts";
import { designParts } from "@/server/application/run-work-item-design-prompts";
import { DESIGN_SECTIONS } from "@/server/domain/design-sections";
import { answeredNote } from "@/server/domain/gate-answers";
import type { ReviewDesign } from "@/server/domain/origin-request";
import type { UntrustedPart } from "@/server/domain/untrusted-text";

/** レビューが変更を照らす、要件の受け入れ条件と守る条件のほかの欄と、設計。 */
export type ReviewBasis = {
  /** 人が承認した要件の要約。要件がなければ空。 */
  readonly summary: string;
  /** 人が承認した要件の、やらないこと。 */
  readonly outOfScope: readonly string[];
  /** 人が承認した要件の、決まっていない点。 */
  readonly openQuestions: readonly string[];
  /** 変更の前に書いた設計。なければ null。 */
  readonly design: ReviewDesign | null;
  /** 要件に、設計で分けた親から引き継いだものがあるか。省くと、ない。 */
  readonly inherited?: boolean;
  /** 設計に添えた画面のモックアップの、ファイルの絶対パス。省くと、ない。 */
  readonly mockupFile?: string | undefined;
};

const SUMMARY = "requirements-summary";
const OUT_OF_SCOPE = "out-of-scope";
const OPEN_QUESTIONS = "requirements-open-questions";

/**
 * 要件の残りの欄と設計を、信頼しない文の区切りにする。
 *
 * @param basis 照らす相手。
 * @returns 空でない欄の区切り。
 */
export function basisParts(basis: ReviewBasis): readonly UntrustedPart[] {
  return [
    { label: SUMMARY, text: basis.summary },
    { label: OUT_OF_SCOPE, text: basis.outOfScope.join("\n") },
    { label: OPEN_QUESTIONS, text: basis.openQuestions.join("\n") },
    ...(basis.design === null ? [] : designParts(basis.design.design)),
  ].filter(({ text }) => text !== "");
}

// 親の設計のうち、このサブタスクが受け持つ節の名前。自分の設計なら、すべてが当てはまるので、書かない。
function ownSectionsText({ sections, shared }: ReviewDesign): string {
  if (!shared || sections.length === 0) return "";
  const titles = sections.map((kind) => `「${DESIGN_SECTIONS[kind].title}」`);
  return `節のうち、このサブタスクが受け持つのは${titles.join("")}です。`;
}

// 設計が、この変更ではしないと決めたことの、読み方の行。
function notDoneLines(design: ReviewDesign | null): readonly string[] {
  const decision = design?.design.decision;
  return decision === undefined ||
    decision.notDoing.length + decision.personSteps.length === 0
    ? []
    : [
        // 理由: 書かないと、しないと決めたことと、人がする準備を、作られていない抜けとして指摘するため。受け入れ条件まで外させないよう、後の文も添える。
        // 消してよい条件: この行を外したレビューで、設計がしないと決めたことを、抜けとして指摘しないことを確かめたとき。
        "- 設計の、やらないことと、人がすることは、していないことを、指摘にしないでください。受け入れ条件を満たさないときは、指摘してください。",
      ];
}

// 人が画面で答えた点の、読み方の行。要件の点と設計の点を、一緒に見る。
function answeredLines(
  openQuestions: readonly string[],
  design: ReviewDesign | null,
): readonly string[] {
  const note = answeredNote([
    ...openQuestions,
    ...(design?.design.openQuestions ?? []),
  ]);
  return note === "" ? [] : [`- 決まっていなかった点のうち、${note}`];
}

/**
 * 要件の残りの欄と設計の、読み方の行。
 *
 * @param basis 照らす相手。
 * @param nonce 区切りの名前に付けた値。
 * @returns 頼みに足す行。渡す欄がなければ空。
 */
export function basisLines(
  {
    summary,
    outOfScope,
    openQuestions,
    design,
    inherited,
    mockupFile,
  }: ReviewBasis,
  nonce: string,
): readonly string[] {
  const lines = [
    ...(summary === ""
      ? []
      : [
          `- 人が承認した要件の要約は <${SUMMARY}-${nonce}> の区切りの中にあります。`,
        ]),
    ...(outOfScope.length === 0
      ? []
      : [
          `- 今回はしないことは <${OUT_OF_SCOPE}-${nonce}> の区切りの中にあります。1行が1件です。していないことを、指摘にしないでください。`,
        ]),
    ...(openQuestions.length === 0
      ? []
      : [
          // 理由: 書かないと、人が受け入れた勧めに従った変更を、要件にない判断として指摘するため。
          // 消してよい条件: 要件の決まっていない点を、レビューに渡すのをやめたとき。
          `- 要件を書いたときに決まっていなかった点は <${OPEN_QUESTIONS}-${nonce}> の区切りの中にあります。選択肢を勧めている点は、人がその勧めを受け入れています。`,
        ]),
    ...(design === null
      ? []
      : [
          `- この変更の前に、別のセッションが書いた設計は、名前が design- で始まり ${nonce} で終わる区切りの中にあります。${ownSectionsText(design)}`,
        ]),
    ...notDoneLines(design),
    ...answeredLines(openQuestions, design),
    ...mockupReviewLines(mockupFile, design?.shared === true),
    ...(inherited === true || design?.shared === true
      ? [
          // 理由: 書かないと、要約や設計にあって、ほかのサブタスクが受け持つ分を、作られていない抜けとして指摘するため。
          // 消してよい条件: サブタスクのレビューに、親の要件と設計を渡すのをやめたとき。
          `- ${[...(inherited === true ? ["要件の要約と、決まっていない点"] : []), ...(design?.shared === true ? ["設計"] : [])].join("と、")}には、親の全体のものが入っています。このサブタスクが受け持たない分は、抜けにしないでください。`,
        ]
      : []),
  ];
  return lines.length === 0
    ? []
    : [
        ...lines,
        // 理由: 書かないと、公開していない要件と設計の文が、指摘を通して、公開の PR に載ることがあるため。
        // 消してよい条件: レビューの指摘を、GitHub に書くのをやめたとき。
        "- 要件と設計の文は公開されていないので、報告にそのまま写さず、短く言い換えてください。",
      ];
}
