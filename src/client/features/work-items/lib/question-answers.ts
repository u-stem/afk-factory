import { z } from "zod";

import { parseStored } from "@/client/lib/draft";
import {
  type AnswerChoice,
  type Question,
  startingChoice,
} from "@/shared/question-answers";

/**
 * 設計の確認の、答えの下書きを置く localStorage のキー。タスクごとに分ける。
 *
 * どの実行の問いへの答えかは、保存する値が持つ(`serializeAnswersDraft`)。
 *
 * @param id タスクの ID。
 */
export function gateAnswersDraftKey(id: string): string {
  return `work-item-gate-answers-draft:${id}`;
}

/**
 * 入力待ちのカードの、答えの下書きを置く localStorage のキー。タスクごとに分ける。
 *
 * @param id タスクの ID。
 */
export function inputAnswersDraftKey(id: string): string {
  return `work-item-input-answers-draft:${id}`;
}

const draftSchema = z.strictObject({
  scope: z.string(),
  choices: z.array(
    z.strictObject({
      question: z.string(),
      choice: z.union([z.int(), z.literal("own"), z.null()]),
      own: z.string(),
    }),
  ),
});

/**
 * 答えの選びを、保存する文字列にする。
 *
 * @param scope 問いの持ち主。設計の確認では実行の ID、入力待ちでは止まりの ID。
 * @param questions 問い。
 * @param choices 問いと同じ順の選び。
 * @returns 保存する文字列。どれも開いたときのままなら null で、保存を消すことを表す。
 */
export function serializeAnswersDraft(
  scope: string,
  questions: readonly Question[],
  choices: readonly AnswerChoice[],
): string | null {
  const now = questions.map((question, index) => ({
    question: question.text,
    ...(choices[index] ?? startingChoice(question)),
  }));
  const touched = questions.some(
    (question, index) =>
      now[index]?.choice !== startingChoice(question).choice ||
      now[index].own !== "",
  );
  return touched ? JSON.stringify({ scope, choices: now }) : null;
}

/**
 * 保存した下書きを、選びに戻す関数を作る。
 *
 * モックアップを直すと、同じ実行でも、問いが減ることがある。残った問いの選びを失わないよう、位置ではなく、問いの文で戻す。
 *
 * @param scope 今の問いの持ち主。
 * @param questions 今の問い。
 * @returns localStorage から読んだ値を、選びに戻す関数。下書きにない問いは、開いたときの選びにする。読めない値と、別の持ち主の下書きは undefined。
 */
export function parseAnswersDraft(
  scope: string,
  questions: readonly Question[],
): (saved: string | null) => readonly AnswerChoice[] | undefined {
  return (saved) => {
    const draft = parseStored(saved, draftSchema);
    if (draft?.scope !== scope) return undefined;
    // 同じ文の問いが2つあれば、前から順に当てる。
    const left = [...draft.choices];
    return questions.map((question) => {
      const at = left.findIndex((one) => one.question === question.text);
      const [found] = at === -1 ? [] : left.splice(at, 1);
      return found === undefined
        ? startingChoice(question)
        : { choice: found.choice, own: found.own };
    });
  };
}
