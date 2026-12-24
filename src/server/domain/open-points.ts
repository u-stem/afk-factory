// PR の本文の「見てほしい点」の節から、人が決める点の数を数える。
// エージェントに数を答えさせず、本文から数えるのは、本文に書いた点と数が食い違わないようにするためである。

// 節の見出しの名前。同梱のテンプレート(`pr-template.md`)の見出しと同じである。
const SECTION = "見てほしい点";

const HEADING = /^ {0,3}(#{1,6})[ \t]+(.*?)(?:[ \t]+#+)?[ \t]*$/;
const FENCE = /^ {0,3}(?:`{3,}|~{3,})/;

// 引用の印。点は、注意の囲み(`> [!IMPORTANT]`)の中に書かれるため、外してから読む。
const QUOTE = /^ {0,3}> ?/;

// いちばん外側の項目。子の項目(答えがなければどう扱うか)は、字下げがあるので当たらない。
const TOP_ITEM = /^ ?(?:[-*+]|\d+[.)])[ \t]+(.*)$/;

// 点ではない行。囲みの印、テンプレートの決まった文、空の番号、点がないことを言う文である。
const NOT_A_POINT =
  /^(?:\[![A-Z]+\]|答えが出るまで、マージしないでください。?|(?:[-*+]|\d+[.)])|(?:特に)?(?:なし|ありません)。?)?$/;

// 節の中の行。見出しの次から、同じか上の段の見出しの前までで、コメントとコードの囲みを除き、引用の印を外す。
function sectionLines(body: string): readonly string[] {
  const lines: string[] = [];
  let level: number | undefined;
  let fenced = false;
  for (const line of body
    .replaceAll(/<!--[\s\S]*?(?:-->|$)/g, "")
    .split("\n")) {
    const text = line.replace(QUOTE, "").trimEnd();
    if (FENCE.test(text)) fenced = !fenced;
    else if (!fenced) {
      const [, marks, title] = HEADING.exec(text) ?? [];
      if (marks !== undefined) {
        if (level !== undefined && marks.length <= level) return lines;
        if (level === undefined && title === SECTION) level = marks.length;
      } else if (level !== undefined) lines.push(text);
    }
  }
  return lines;
}

/**
 * PR の本文の「見てほしい点」の節に並ぶ、点の数を数える。
 *
 * 1点は、いちばん外側の箇条書きの1項目である。子の項目は数えない。
 * 箇条書きを使わずに文で書いてあれば、1点とする。
 *
 * @param body PR の本文のうち、エージェントが書いた文。
 * @returns 点の数。節がないか、「なし」と書いてあれば 0。
 */
export function openPointCount(body: string): number {
  const lines = sectionLines(body);
  const items = lines.flatMap((line) => {
    const [, text] = TOP_ITEM.exec(line) ?? [];
    return text === undefined ? [] : [text];
  });
  if (items.length > 0) {
    return items.filter((text) => !NOT_A_POINT.test(text.trim())).length;
  }
  return lines.some((line) => !NOT_A_POINT.test(line.trim())) ? 1 : 0;
}
