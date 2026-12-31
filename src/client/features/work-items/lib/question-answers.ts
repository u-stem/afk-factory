import { z } from "zod";

import { parseStored } from "@/client/lib/draft";
import type { DesignView } from "@/shared/gate-document-text";
import { applicableQuestions } from "@/shared/question-conditions";

type OverviewQuestion = NonNullable<
  DesignView["overview"]
>["questions"][number];

/** 人が選んで答える問い。設計の確認と、入力待ちのカードが使う。場合(`when`)と、設計の書き直しが要る選択肢(`redoOptions`)は、設計の問いだけが持つ。 */
export type Question = Pick<
  OverviewQuestion,
  "text" | "options" | "recommended" | "reason"
> &
  Partial<Pick<OverviewQuestion, "when" | "redoOptions">>;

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

// 問いと同じ順の、今の答え。まだ選びのない問いは、開いたときの選びで読む。
const answerTextsOf = (
  questions: readonly Question[],
  choices: readonly AnswerChoice[],
): readonly string[] =>
  questions.map((asked, index) =>
    answerTextOf(asked, choices[index] ?? startingChoice(asked)),
  );

/**
 * 今の選びで、答える意味のある問いを選ぶ(`applicableQuestions`)。
 *
 * @param questions 問い。
 * @param choices 問いと同じ順の選び。
 * @returns 問いと同じ順の、画面に出して、送るか。
 */
export function questionsInPlay(
  questions: readonly Question[],
  choices: readonly AnswerChoice[],
): readonly boolean[] {
  const answers = answerTextsOf(questions, choices);
  return applicableQuestions(questions, (index) => answers[index]);
}

/**
 * 設計が、もう1つに決めている問いか。選択肢が、勧めるもの1つだけのとき。
 *
 * @param question 問い。
 */
export function isSettled({
  options,
  recommended,
}: Pick<Question, "options" | "recommended">): boolean {
  return options.length === 1 && recommended === 1;
}

/**
 * 選んだ答えのうち、今の設計ではできないもの。
 *
 * @param questions 問い。
 * @param choices 問いと同じ順の選び。
 * @returns 先に並ぶ問いの、選んだ選択肢の文。なければ undefined。
 */
export function choiceBeyondDesign(
  questions: readonly Question[],
  choices: readonly AnswerChoice[],
): string | undefined {
  const inPlay = questionsInPlay(questions, choices);
  return questions
    .flatMap(({ options, redoOptions = [] }, index) => {
      const choice = choices[index]?.choice;
      return inPlay[index] === true &&
        typeof choice === "number" &&
        redoOptions.includes(choice + 1)
        ? options.slice(choice, choice + 1)
        : [];
    })
    .at(0);
}

/**
 * 勧めと違う答えを、設計のやり直しの注文にする。1件1行で、何への答えかも書く。
 *
 * やり直しの頼みには、画面で選んだ答えは渡らないためである。勧めのとおりの答えは、今の設計に入っているので、書かない。
 *
 * @param questions 問い。
 * @param choices 問いと同じ順の選び。
 * @returns 注文の文。違う答えがなければ空。
 */
export function changedAnswersText(
  questions: readonly Question[],
  choices: readonly AnswerChoice[],
): string {
  const inPlay = questionsInPlay(questions, choices);
  const answers = answerTextsOf(questions, choices);
  return questions
    .flatMap((asked, index) => {
      const answer = answers[index];
      return inPlay[index] !== true ||
        answer === "" ||
        answer === answerTextOf(asked, startingChoice(asked))
        ? []
        : [`「${asked.text}」には「${answer}」`];
    })
    .join("\n");
}

/**
 * 送る答え。答えていない問いと、今の選びでは答える意味のない問いは含めない。
 *
 * @param questions 問い。
 * @param choices 問いと同じ順の選び。
 */
export function answersToSend(
  questions: readonly Question[],
  choices: readonly AnswerChoice[],
): readonly { readonly question: number; readonly answer: string }[] {
  const inPlay = questionsInPlay(questions, choices);
  return answerTextsOf(questions, choices).flatMap((answer, question) =>
    inPlay[question] === true && answer !== "" ? [{ question, answer }] : [],
  );
}

/**
 * まだ答えていない問いの数。今の選びでは答える意味のない問いは、数えない。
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
  const answers = answerTextsOf(questions, choices);
  const inPlay = questionsInPlay(questions, choices);
  const left = questions.filter(
    (_asked, index) => inPlay[index] === true && answers[index] === "",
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
