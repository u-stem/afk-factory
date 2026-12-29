/** 不具合の本文を、決めるのに読む段落と、その後の根拠に分けたもの。 */
export type DefectText = {
  /** どんなときに誰が何に困るか。本文から分けられなければ undefined。 */
  readonly summary: string | undefined;
  /** 根拠と直し方の Markdown。なければ空文字。 */
  readonly evidence: string;
};

// 段落ではない始まり。見出し、太字の見出し、箇条書き、表、囲みコード、引用である。
const NOT_A_PARAGRAPH = /^(?:#|\*\*|[-*+] |\d+[.)] |\||```|~~~|>)/u;

/**
 * 不具合の本文を、最初の段落と、残りに分ける。
 *
 * 監査への指示は、最初の段落に、どんなときに誰が何に困るかを書かせる(`attributionInstructions`)。
 * 最初のまとまりが段落でなければ、指示どおりに書かれていないので、分けない。
 *
 * @param body 本文の Markdown。監査のエージェントが書いた文である。
 */
export function defectTextOf(body: string): DefectText {
  const text = body.trim();
  if (text === "" || NOT_A_PARAGRAPH.test(text)) {
    return { summary: undefined, evidence: text };
  }
  const gap = /\n[ \t]*\n/u.exec(text);
  if (gap === null) return { summary: text, evidence: "" };
  return {
    summary: text.slice(0, gap.index),
    evidence: text.slice(gap.index + gap[0].length).trim(),
  };
}
