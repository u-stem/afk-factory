/** ページの中の見出し。`id` は、リンクの `#` の後ろに取る名前である。 */
export type DocHeading = {
  readonly id: string;
  readonly text: string;
  readonly level: 2 | 3;
};

/** 1つのページの Markdown を、画面に置く部分ごとに分けたもの。 */
export type DocText = {
  readonly title: string;
  /** 題のすぐ下の1行。題の下に、大きめの文字で出す。 */
  readonly lead: string;
  /** 題とリード文を除いた、残りの Markdown。 */
  readonly body: string;
  readonly headings: readonly DocHeading[];
};

/**
 * 見出しが、リンクの `#` の後ろに取る名前を作る。
 *
 * GitHub と同じ規則にする。同じ Markdown のリンクが、GitHub でも画面でも、同じ見出しに着くようにするため。
 * 同じ名前の見出しに番号を付ける規則は、持たない。1つのページに同じ見出しを書かないことを、文書のテストが守る。
 *
 * @param heading 見出しの文字。バッククォートを含んでよい。
 */
export function headingAnchor(heading: string): string {
  return heading
    .replaceAll("`", "")
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}\p{Pc}\- ]/gu, "")
    .replaceAll(" ", "-");
}

// 題の行、空行、リード文の1行、空行。残りが本文になる。
const HEAD = /^# (.+)\n\n(?![#>|`-])(.+)\n(?:\n|$)/;

const FENCE = /^```/;

const HEADING = /^(#{2,3}) (.+)$/;

/**
 * ガイドのページの Markdown を、題、リード文、本文、見出しに分ける。
 *
 * 読むのは、リポジトリにコミットした文書だけである。形が違えば、投げて、文書のテストで気づけるようにする。
 *
 * @param markdown ページの全文。
 */
export function parseDocText(markdown: string): DocText {
  const head = HEAD.exec(markdown);
  const title = head?.[1];
  const lead = head?.[2];
  if (head === null || title === undefined || lead === undefined) {
    throw new Error(
      "A guide page must start with a title and one line of lead",
    );
  }
  const body = markdown.slice(head[0].length);
  return { title, lead, body, headings: headingsOf(body) };
}

function headingsOf(body: string): readonly DocHeading[] {
  let fenced = false;
  const headings: DocHeading[] = [];
  for (const line of body.split("\n")) {
    if (FENCE.test(line)) fenced = !fenced;
    const match = fenced ? null : HEADING.exec(line);
    const text = match?.[2];
    if (text === undefined) continue;
    headings.push({
      id: headingAnchor(text),
      text: text.replaceAll("`", ""),
      level: match?.[1] === "##" ? 2 : 3,
    });
  }
  return headings;
}
