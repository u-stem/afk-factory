import {
  type AskedQuestion,
  lineOf,
  readQuestion,
} from "@/server/domain/asked-question";

/**
 * 入力待ちの止まりの種類。エージェントの最後の文から、別のエージェントが分ける。
 *
 * - `decide`: 人が決めないと進めない。`questions` が1つ以上ある
 * - `settled`: 頼まれたことがもう済んでいて、変えることがない
 * - `stuck`: どちらでもなく、作業が終わらなかった
 */
export const BRIEF_KINDS = ["decide", "settled", "stuck"] as const;

export type BriefKind = (typeof BRIEF_KINDS)[number];

/** 入力待ちの止まりの要点。エージェントの長い文を読まなくても、人が次にすることを決められるようにする。どの文も、信頼しない文である。 */
export type InputBrief = {
  readonly kind: BriefKind;
  /** 結論の1文。 */
  readonly headline: string;
  /** 判断の材料。確かめた結果と、残っている問題。 */
  readonly facts: readonly string[];
  /** 人に決めてほしいこと。 */
  readonly questions: readonly AskedQuestion[];
};

/** 要点の、件数と長さ(コードポイントの数)の上限。 */
export const BRIEF_SIZES = {
  headline: 60,
  facts: 4,
  fact: 50,
  questions: 10,
} as const;

/**
 * 要点を作る起動の、金額と時間の上限。設定では変えられない。
 *
 * 実際の止まりの文を測った値(0.02〜0.07米ドル、4〜17秒)に、強い effort を選んだときの分を足しても収まるように決めた。
 */
export const BRIEF_LIMITS = {
  budgetUsd: 0.5,
  timeoutMs: 2 * 60_000,
} as const;

/**
 * エージェントの答えを、要点として読む。
 *
 * どの文からも、見えない文字を除いて1行にし、空の項目を落とす。
 * 種類は、問いの有無に合わせる。問いがあるのに「決めることがない」と出すと、人が答えずに終えるためである。
 *
 * @param draft 形と長さを確かめた答え。形が合わなければ undefined。
 * @returns 要点。結論の文が空なら undefined。
 */
export function readBrief(
  draft: InputBrief | undefined,
): InputBrief | undefined {
  const headline = lineOf(draft?.headline ?? "");
  if (draft === undefined || headline === "") return undefined;
  const questions = draft.questions
    .map(readQuestion)
    .filter((question) => question !== undefined);
  return {
    kind: kindOf(draft.kind, questions.length),
    headline,
    facts: draft.facts.map(lineOf).filter((fact) => fact !== ""),
    questions,
  };
}

function kindOf(kind: BriefKind, questions: number): BriefKind {
  if (questions > 0) return "decide";
  return kind === "decide" ? "stuck" : kind;
}
