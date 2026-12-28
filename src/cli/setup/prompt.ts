/** 利用者に、1行の答えを聞く口。端末のときだけ持つ。 */
export type LinePrompt = {
  /** 次の1行を読む。入力が閉じていれば undefined。 */
  readonly readLine: () => Promise<string | undefined>;
};

/**
 * 聞いた答えが、「はい」か。
 *
 * @param answer 答えの1行。入力が閉じていれば undefined で、「いいえ」とみなす。
 * @param fallback 何も入力せずに Enter を押したときの答え。
 */
export function isYes(answer: string | undefined, fallback: boolean): boolean {
  if (answer === undefined) return false;
  const text = answer.trim().toLowerCase();
  if (text === "") return fallback;
  return text === "y" || text === "yes";
}
