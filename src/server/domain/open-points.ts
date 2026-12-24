// PR の本文の「見てほしい点」の節から、人が決める点の数を数える。
// エージェントに数を答えさせず、本文から数えるのは、本文に書いた点と数が食い違わないようにするためである。

// 節の見出し。同梱のテンプレート(`pr-template.md`)と、初期設定の PR(`setupPrSections`)の見出しと同じである。
// 前に絵文字が、後ろに括弧書きが付いても、この節とみなす。
const SECTION = /^[^\p{L}\p{N}]*見てほしい点(?:\s*[(（].*)?$/u;

const HEADING = /^ {0,3}(#{1,6})[ \t]+(.*?)(?:[ \t]+#+)?[ \t]*$/;

// コードの囲みの行。1行の中で閉じるコード(```` ```a``` ````)は、囲みではない。
const FENCE = /^ {0,3}(?:`{3,}[^`]*|~{3,}.*)$/;

// 引用の印。点は、注意の囲み(`> [!IMPORTANT]`)の中に書かれるため、外してから読む。
const QUOTE = /^ {0,3}> ?/;

// コードの範囲か、HTML のコメント。コードの中の `<!--` を、コメントの始まりと取り違えないように、一緒に当てる。
const CODE_OR_COMMENT = /`[^`\n]*`|<!--[\s\S]*?(?:-->|$)/g;

// いちばん外側の項目。子の項目(答えがなければどう扱うか)は、字下げがあるので当たらない。
const TOP_ITEM = /^ ?(?:[-*+]|\d+[.)])[ \t]+(.*)$/;

const NOT_POINTS: readonly RegExp[] = [
  // 空の行と、空の番号
  /^(?:[-*+]|\d+[.)])?$/,
  // 囲みの印と、テンプレートの決まった文
  /^\[![A-Z]+\]$/,
  /^答えが出るまで、マージしないでください。?$/,
  // 点がないことを言う文。後ろに、括弧書きの理由が付くことがある
  /^(?:(?:特に|該当|見てほしい点|(?:人が)?決め(?:る|てほしい)(?:こと|点))[はが]?、?)?(?:なし|ありません)。?(?:[(（].*[)）]。?)?$/,
  // 字下げせずに書かれた、子の項目
  /^\**答えがなければ/,
  // 区切り線と、空の行の代わりのタグ
  /^(?:[-*_] ?){3,}$/,
  /^<br ?\/?>$/,
];

function isPoint(text: string): boolean {
  const trimmed = text.trim();
  return !NOT_POINTS.some((pattern) => pattern.test(trimmed));
}

// 節の中の行。見出しの次から、同じか上の段の見出しの前までで、コメントとコードの囲みを除き、引用の印を外す。
function sectionLines(body: string): readonly string[] {
  const lines: string[] = [];
  let level: number | undefined;
  let fenced = false;
  const visible = body.replaceAll(CODE_OR_COMMENT, (found) =>
    found.startsWith("`") ? found : "",
  );
  for (const line of visible.split("\n")) {
    const text = line.replace(QUOTE, "").trimEnd();
    if (FENCE.test(text)) fenced = !fenced;
    else if (!fenced) {
      const [, marks, title = ""] = HEADING.exec(text) ?? [];
      if (marks !== undefined) {
        if (level !== undefined && marks.length <= level) return lines;
        if (level === undefined && SECTION.test(title)) level = marks.length;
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
 * @param body PR の本文。末尾の、ファクトリーの記録は含まない。
 * @returns 点の数。節がないか、「なし」と書いてあれば 0。
 */
export function openPointCount(body: string): number {
  const lines = sectionLines(body);
  const items = lines.flatMap((line) => {
    const [, text] = TOP_ITEM.exec(line) ?? [];
    return text === undefined ? [] : [text];
  });
  if (items.length > 0) {
    return items.filter(isPoint).length;
  }
  return lines.some(isPoint) ? 1 : 0;
}
