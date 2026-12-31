import type { OverviewQuestion } from "@/server/domain/design-overview";
import { oneLine } from "@/server/domain/report-text";

/** 人が設計の確認で答えた、1つの問い。 */
export type GivenAnswer = {
  /** 問いの文。1つの点から2つの問いができることがあるので、何への答えかを残す。 */
  readonly question: string;
  /** 問いの元の、決まっていない点の文。 */
  readonly points: readonly string[];
  /** 人の答え。選んだ選択肢の文か、自分で書いた1行の文。 */
  readonly answer: string;
};

/** 問いごとの答え。`question` は、図解の問いの並びの位置で、0から数える。 */
export type QuestionAnswer = {
  readonly question: number;
  readonly answer: string;
};

/** 1つの答えの長さの上限(コードポイントの数)。画面の入力欄も、同じ値で止める。 */
export const ANSWER_MAX_LENGTH = 500;

// 点の文の後ろに付ける、答えの印。頼みの文(`answeredNote`)が、同じ印を指す。
const ANSWER_MARK = "人の答え:";

// 答えの印に見える所。コロンと空白の続きを、まとめて除く。1つずつ除くと、残った文字がつながって、また印になるためである。
const MARK_LIKE = /(人の答え)[:：\s]*[:：]/g;

/**
 * 画面が送った答えに、問いの文と、元の点を添える。
 *
 * @param questions 画面が見せた図解の問い。
 * @param answers 画面が送った答え。
 * @returns 問いごとの答え。見える文字のない答えは、答えていないものとして省く。問いにない位置か、同じ問いへの2つ目の答えがあれば undefined。
 */
export function givenAnswersOf(
  questions: readonly OverviewQuestion[],
  answers: readonly QuestionAnswer[],
): readonly GivenAnswer[] | undefined {
  const seen = new Set<number>();
  const given: GivenAnswer[] = [];
  for (const { question, answer } of answers) {
    const asked = questions[question];
    if (asked === undefined || seen.has(question)) return undefined;
    seen.add(question);
    const text = oneLine(answer, ANSWER_MAX_LENGTH, { truncated: false });
    if (text !== "") {
      given.push({ question: asked.text, points: asked.points, answer: text });
    }
  }
  return given;
}

/**
 * 問いへの、人の答え。
 *
 * @param question 図解の問い。
 * @param answers 残した答え。
 * @returns 答えの文。答えていなければ null。
 */
export function answerTo(
  { text, points }: Pick<OverviewQuestion, "text" | "points">,
  answers: readonly GivenAnswer[],
): string | null {
  return (
    answers.find(
      (given) =>
        given.question === text &&
        given.points.length === points.length &&
        given.points.every((point, index) => point === points[index]),
    )?.answer ?? null
  );
}

/**
 * エージェントが書いた点の文から、答えの印に見える所を除く。除かないと、人の答えに見せかけた文に、実装が従う。
 *
 * @param point 要件か設計の、決まっていない点。
 * @returns 答えの印を含まない文。
 */
export function withoutAnswerMark(point: string): string {
  return point.replaceAll(MARK_LIKE, "$1");
}

/**
 * 決まっていない点の文に、人の答えを添える。
 *
 * 実装、サブタスク、レビューの頼みは、どれも決まっていない点を渡すので、点の文に添えれば、答えも同じ所に渡る。
 * 1つの点から2つ以上の問いを作ることがあるので、どの問いへの答えかも書く。
 *
 * @param points 要件か設計の、決まっていない点。
 * @param answers 人の答え。
 * @returns 答えのある点だけ、後ろに答えを添えた並び。どの点からも、エージェントが書いた答えの印を除く。
 */
export function withAnswers(
  points: readonly string[],
  answers: readonly GivenAnswer[],
): readonly string[] {
  return points.map((written) => {
    // 人に見せた文も、印を除いてある。除いてから比べる。
    const point = withoutAnswerMark(written);
    const given = answers
      .filter((answer) => answer.points.includes(point))
      .map(({ question, answer }) => `「${question}」には「${answer}」`);
    return given.length === 0
      ? point
      : `${point} → ${ANSWER_MARK} ${given.join("、")}`;
  });
}

/**
 * 答えを添えた点の読み方を、頼みの文に足す1文。
 *
 * @param points 頼みに渡す、決まっていない点。
 * @returns 答えを添えた点があれば、読み方の文。なければ空文字列。
 */
export function answeredNote(points: readonly string[]): string {
  return points.some((point) => point.includes(`→ ${ANSWER_MARK} `))
    ? // 理由: 書かないと、人が勧めと違う答えを選んでも、点の文か設計の文が勧める選択肢で実装するため。
      // 消してよい条件: 人の答えに合わせて、設計を書き直してから実装するようになったとき。
      `行の終わりの「→ ${ANSWER_MARK}」の後ろは、その点から作った問いと、人が決めた答えです。その答えに従い、同じことをもう一度人に問わないでください。点の中の勧めや、ほかの文と食い違うときも、答えを優先してください。`
    : "";
}
