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

// 問いの位置、問い、今の答えの組。まだ選びのない問いは、開いたときの選びで読む。
const answeredOf = (
  questions: readonly Question[],
  choices: readonly AnswerChoice[],
) =>
  questions.map((asked, index) => ({
    index,
    asked,
    answer: answerTextOf(asked, choices[index] ?? startingChoice(asked)),
  }));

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
  const answered = answeredOf(questions, choices);
  return applicableQuestions(questions, (index) => answered[index]?.answer);
}

// 設計が、もう1つに決めている問いか。選択肢が、勧めるもの1つだけのとき。
const isSettled = ({
  options,
  recommended,
}: Pick<Question, "options" | "recommended">): boolean =>
  options.length === 1 && recommended === 1;

/** 設計の確認で、理由まで開いて並べる問いの数。問いは、影響の大きい順に並んでいる。 */
export const LEADING_QUESTIONS_MAX = 3;

/**
 * 変えなければ設計のとおりに進むので、設計の確認で、後ろに1行ずつまとめる問いを選ぶ。
 *
 * 設計がもう1つに決めている問いと、初めの数問(`LEADING_QUESTIONS_MAX`)より後の、勧めのある問いである。勧めのない問いは、人が答えないと進めないので、後ろの問いでも含めない。
 * 今の選びでは決めない。答えるたびに、問いが2つの並びの間を動かないようにするためである。
 *
 * @param questions 問い。
 * @returns 問いと同じ順の、後ろにまとめるか。
 */
export function restingQuestions(
  questions: readonly Question[],
): readonly boolean[] {
  const assumed = questionsInPlay(questions, []);
  let leading = 0;
  return questions.map((asked, index) => {
    if (isSettled(asked)) return true;
    if (asked.recommended !== null && leading >= LEADING_QUESTIONS_MAX) {
      return true;
    }
    if (assumed[index] === true) leading += 1;
    return false;
  });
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

// 今の選びで答える意味のある問いのうち、答えのあるもの。
function givenOf(
  questions: readonly Question[],
  choices: readonly AnswerChoice[],
) {
  const inPlay = questionsInPlay(questions, choices);
  return answeredOf(questions, choices).filter(
    ({ index, answer }) => inPlay[index] === true && answer !== "",
  );
}

/** 問いの文と、それへの答えの文。 */
export type SaidAnswer = { readonly question: string; readonly answer: string };

/**
 * 今の選びで答える意味のある問いと、その答え。答えていない問いは含めない。
 *
 * @param questions 問い。
 * @param choices 問いと同じ順の選び。
 */
export function saidAnswersOf(
  questions: readonly Question[],
  choices: readonly AnswerChoice[],
): readonly SaidAnswer[] {
  return givenOf(questions, choices).map(({ asked, answer }) => ({
    question: asked.text,
    answer,
  }));
}

/**
 * 今の設計に入っていない答え。文書のやり直しで、注文と一緒に伝える。
 *
 * 勧めと違う答えと、開いたときには要らなかった問いへの答えである。後のものは、勧めのとおりでも含める。今の設計は、その問いが要らないものとして書いてあるためである。
 *
 * @param questions 問い。
 * @param choices 問いと同じ順の選び。
 */
export function answersOutsideDesign(
  questions: readonly Question[],
  choices: readonly AnswerChoice[],
): readonly SaidAnswer[] {
  const assumed = questionsInPlay(questions, []);
  return givenOf(questions, choices)
    .filter(
      ({ index, asked, answer }) =>
        assumed[index] !== true ||
        answer !== answerTextOf(asked, startingChoice(asked)),
    )
    .map(({ asked, answer }) => ({ question: asked.text, answer }));
}

/**
 * 答えと、人が書いた文を、1つの文にする。答えは1件1行で並べ、文の前に置く。
 *
 * 読むエージェントには、問いの並びを渡さないので、何への答えかも書く。
 *
 * @param answers 答え。
 * @param note 人が書いた文。
 * @returns 渡す文。答えも文もなければ空。
 */
export function noteAfterAnswers(
  answers: readonly SaidAnswer[],
  note: string,
): string {
  const lines = answers.map(
    ({ question, answer }) => `「${question}」には「${answer}」`,
  );
  return [lines.join("\n"), note.trim()]
    .filter((part) => part !== "")
    .join("\n\n");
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
  return givenOf(questions, choices).map(({ index, answer }) => ({
    question: index,
    answer,
  }));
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
  const inPlay = questionsInPlay(questions, choices);
  const left = answeredOf(questions, choices).filter(
    ({ index, answer }) => inPlay[index] === true && answer === "",
  );
  const open = left.filter(({ asked }) => asked.recommended === null).length;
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
