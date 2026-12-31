import type { OverviewQuestion } from "@/server/domain/design-overview";
import { oneLine } from "@/server/domain/report-text";

/** 人が設計の確認で答えた、決まっていない点の1件。 */
export type PointAnswer = {
  /** 点の文。要件か設計に書いてある、元の文である。 */
  readonly point: string;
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

/**
 * 問いごとの答えを、元の点ごとの答えにする。
 *
 * @param questions 画面が見せた図解の問い。
 * @param answers 画面が送った答え。
 * @returns 点ごとの答え。問いにない位置か、同じ問いへの2つ目の答えか、空の答えがあれば undefined。
 */
export function pointAnswersOf(
  questions: readonly OverviewQuestion[],
  answers: readonly QuestionAnswer[],
): readonly PointAnswer[] | undefined {
  const byPoint = new Map<string, string>();
  const seen = new Set<number>();
  for (const { question, answer } of answers) {
    const asked = questions[question];
    const text = oneLine(answer, ANSWER_MAX_LENGTH, { truncated: false });
    if (asked === undefined || seen.has(question) || text === "") {
      return undefined;
    }
    seen.add(question);
    for (const point of asked.points) byPoint.set(point, text);
  }
  return [...byPoint].map(([point, answer]) => ({ point, answer }));
}

// エージェントが書いた点の文から、答えの印を除く。
const withoutMark = (point: string) => point.replaceAll(ANSWER_MARK, "");

/**
 * 決まっていない点の文に、人の答えを添える。
 *
 * 実装、サブタスク、レビューの頼みは、どれも決まっていない点を渡すので、点の文に添えれば、答えも同じ所に渡る。
 * エージェントが書いた点の文に、答えの印と同じ語があれば、人の答えに見えないように除く。答えが1つもないときも、同じである。
 *
 * @param points 要件か設計の、決まっていない点。
 * @param answers 人の答え。
 * @returns 答えのある点だけ、後ろに答えを添えた並び。
 */
export function withAnswers(
  points: readonly string[],
  answers: readonly PointAnswer[],
): readonly string[] {
  // 人が答えたのは、印を除いて見せた文なので、除いてから比べる。
  const byPoint = new Map(
    answers.map(({ point, answer }) => [withoutMark(point), answer]),
  );
  return points.map((written) => {
    const point = withoutMark(written);
    const answer = byPoint.get(point);
    return answer === undefined ? point : `${point} → ${ANSWER_MARK} ${answer}`;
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
      `行の終わりに「→ ${ANSWER_MARK}」が付いた点は、人がそう決めました。その答えに従い、もう一度人に問わないでください。点の中の勧めや、ほかの文と食い違うときも、答えを優先してください。`
    : "";
}
