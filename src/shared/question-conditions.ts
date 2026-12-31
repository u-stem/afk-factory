/** ほかの問いの答えで、要るかが決まることのある問い。 */
type ConditionalQuestion = {
  readonly text: string;
  /** 選択肢。欄がなければ、自分で書いた答えかを見分けない。 */
  readonly options?: readonly string[];
  /** 答える意味がある場合。`question` の文の問いに、`option` と答えたときである。いつも意味があれば、null か、欄がない。 */
  readonly when?:
    { readonly question: string; readonly option: string } | null | undefined;
};

/**
 * 今の答えで、答える意味のある問いを選ぶ。
 *
 * 人が答える前の画面と、答えた後の画面と、件数の1行が、同じ決まりを使う。
 * 元の問いも要らなければ、その先の問いも要らない。元の問いに答えていない間も、要らない。
 * 元の問いに、選択肢のどれでもない文で答えたら、要るものとして扱う。
 * 元の問いが、前に並んでいなければ、いつも要るものとして扱う。要る問いを隠すより、要らない問いを出すほうが、害が小さいためである。
 *
 * @param questions 問い。元の問いが先に並ぶ。
 * @param answerOf 問いの位置(0から)を受け取り、今の答えを返す関数。答えていなければ、null か undefined か空。
 * @returns 問いと同じ順の、要るか。
 */
export function applicableQuestions(
  questions: readonly ConditionalQuestion[],
  answerOf: (index: number) => string | null | undefined,
): readonly boolean[] {
  const applies: boolean[] = [];
  for (const { when } of questions) {
    const asked =
      when === null || when === undefined
        ? -1
        : applies.findIndex(
            (_, index) => questions[index]?.text === when.question,
          );
    applies.push(
      asked === -1 ||
        (applies[asked] === true &&
          mayMean(answerOf(asked), when?.option, questions[asked]?.options)),
    );
  }
  return applies;
}

// 答えが、その選択肢の意味でありうるか。自分で書いた答えは、どの選択肢の意味かを読めないので、ありうるとする。
function mayMean(
  answer: string | null | undefined,
  option: string | undefined,
  options: readonly string[] = [],
): boolean {
  if (answer === null || answer === undefined || answer === "") return false;
  return answer === option || (options.length > 0 && !options.includes(answer));
}

/**
 * 人が問いに答えて承認した設計の、答えた時点で意味のあった問いと答え。
 *
 * 意味のなかった問いは、画面が出していないので、「未回答」としても見せない。
 *
 * @param questions 図解の問い。
 * @param answers 問いと同じ順の、残した答え。人が答えずに承認した設計では空。
 * @returns 出す問いと答え。
 */
export function decidedAnswers<
  Answer extends { readonly answer: string | null },
>(
  questions: readonly ConditionalQuestion[],
  answers: readonly Answer[],
): readonly Answer[] {
  const applies = applicableQuestions(
    questions,
    (index) => answers[index]?.answer,
  );
  return answers.filter((_, index) => applies[index] !== false);
}
