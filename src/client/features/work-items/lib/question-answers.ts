import { z } from "zod";

import { parseStored } from "@/client/lib/draft";
import type { DesignView } from "@/shared/gate-document-text";

/** 人が選んで答える問い。設計の確認と、入力待ちのカードが使う。 */
export type Question = Pick<
  NonNullable<DesignView["overview"]>["questions"][number],
  "text" | "options" | "recommended" | "reason"
>;

/** 1つの問いへの選び。`choice` は、選択肢の位置(0から)か、自分で書くか、まだ選んでいないか。`own` は、自分で書いた文。 */
export type AnswerChoice = {
  readonly choice: number | "own" | null;
  readonly own: string;
};

/**
 * 問いの、開いたときの選び。勧めがあれば、その選択肢を選んでおく。選択肢がなければ、書く欄を出しておく。
 */
export function startingChoice({
  options,
  recommended,
}: Pick<Question, "options" | "recommended">): AnswerChoice {
  if (options.length === 0) return { choice: "own", own: "" };
  return { choice: recommended === null ? null : recommended - 1, own: "" };
}

/**
 * 選びから、答えの文を作る。
 *
 * @returns 選んだ選択肢か、書いた文。前後の空白は除く。まだ答えていなければ空文字列。
 */
export function answerTextOf(
  { options }: Pick<Question, "options">,
  { choice, own }: AnswerChoice,
): string {
  if (choice === "own") return own.trim();
  return choice === null ? "" : (options[choice] ?? "");
}

/**
 * 送る答え。答えていない問いは含めない。
 *
 * @param questions 問い。
 * @param choices 問いと同じ順の選び。
 */
export function answersToSend(
  questions: readonly Question[],
  choices: readonly AnswerChoice[],
): readonly { readonly question: number; readonly answer: string }[] {
  return questions.flatMap((asked, question) => {
    const answer = answerTextOf(
      asked,
      choices[question] ?? startingChoice(asked),
    );
    return answer === "" ? [] : [{ question, answer }];
  });
}

/**
 * まだ答えていない問いの数。
 *
 * 設計の確認では、勧めのある点は、答えなくても、勧める選択肢で進む。勧めのない点は、実装が止まって問うことがある。
 *
 * @param questions 問い。
 * @param choices 問いと同じ順の選び。
 * @returns `recommended` は勧めのある問い、`open` は勧めのない問いの数。
 */
export function unansweredOf(
  questions: readonly Question[],
  choices: readonly AnswerChoice[],
): { readonly recommended: number; readonly open: number } {
  const left = questions.filter(
    (asked, index) =>
      answerTextOf(asked, choices[index] ?? startingChoice(asked)) === "",
  );
  const open = left.filter(({ recommended }) => recommended === null).length;
  return { recommended: left.length - open, open };
}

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
