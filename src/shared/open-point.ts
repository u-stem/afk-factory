/** 人の答えの前に付く語。サーバーが、点の文に同じ語で答えを添える(`withAnswers`。`src/server/domain/gate-answers.ts`)。 */
export const ANSWER_LABEL = "人の答え";
const ANSWER_SEPARATOR = ` → ${ANSWER_LABEL}: `;
// 勧めを付けられない点の、かっこの中の初めの文。サーバーが、要件のエージェントに、同じ文で書かせる(`requirementsReportPrompt`)。
const NO_ADVICE = "勧めなし。";

/** 決まっていない点を、見せるために分けたもの。 */
export type OpenPoint = {
  /** 問い。分けられない点では、書かれたとおりの文。 */
  readonly question: string;
  /** 勧めと、その理由。勧めを付けられない点では、そのわけ。 */
  readonly advice: string | null;
  /** 人の答え。設計と一緒に承認した要件の点が持つ。 */
  readonly answer: string | null;
};

const OPENING = /[(（]/;
const CLOSING = /[)）]/;
const ENDS_CLOSED = /[)）]$/;
const ENDS_WITH_MARK = /[。.?？!！]$/;

// 文の終わりのかっこと対になる、開きかっこの位置。文がかっこで終わらないか、対がなければ -1。
function openingOfLastPair(text: string): number {
  if (!ENDS_CLOSED.test(text)) return -1;
  let depth = 0;
  for (let at = text.length - 1; at >= 0; at -= 1) {
    const character = text.charAt(at);
    if (CLOSING.test(character)) depth += 1;
    else if (OPENING.test(character)) depth -= 1;
    if (depth === 0) return at;
  }
  return -1;
}

/**
 * 点から、人の答えを除く。
 *
 * @param point 決まっていない点の文。
 */
export function withoutAnswer(point: string): string {
  return point.split(ANSWER_SEPARATOR, 1).join("");
}

/**
 * 決まっていない点を、問いと、勧めと、人の答えに分ける。見せるためだけに使い、点の文そのものは変えない。
 *
 * 点は「問い(勧め。理由)。」の形で書くよう、エージェントに頼んでいる。問いの中にもかっこが入るので、文の終わりのかっこと、その対で分ける。
 * 形が違う点は、分けずに、書かれたとおりに返す。
 *
 * @param point 決まっていない点の文。
 * @returns 分けた点。勧めの終わりに文末の記号がなければ、句点を補う。
 */
export function readOpenPoint(point: string): OpenPoint {
  const text = withoutAnswer(point);
  const answer =
    text === point ? null : point.slice(text.length + ANSWER_SEPARATOR.length);
  const sentence = text.trim().replace(/。$/, "");
  const at = openingOfLastPair(sentence);
  const question = sentence.slice(0, Math.max(at, 0)).trim();
  const advice = sentence.slice(at + 1, -1).trim();
  if (question === "" || advice === "") {
    return { question: text, advice: null, answer };
  }
  return {
    question,
    advice: ENDS_WITH_MARK.test(advice) ? advice : `${advice}。`,
    answer,
  };
}

/**
 * 勧めを付けられないと書いてある点かを答える。承認しても決まらず、実装が止まって問うことがある点である。
 *
 * 印を頼む前に書かれた点は、勧めがなくても、印がないので false になる。
 *
 * @param point 決まっていない点の文。
 */
export function lacksAdvice(point: string): boolean {
  return readOpenPoint(point).advice?.startsWith(NO_ADVICE) ?? false;
}
