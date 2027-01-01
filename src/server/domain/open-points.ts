// PR の本文の「あなたがすること」の節から、マージの前に人が決める点の数を数える。
// エージェントに数を答えさせず、本文から数えるのは、本文に書いた点と数が食い違わないようにするためである。

import { PR_SECTIONS } from "@/server/domain/pr-sections";
import { isMissingSetupNote } from "@/server/domain/setup-pr";

// 節の見出し。同梱のテンプレート(`pr-template.md`)と、初期設定の PR(`setupPrSections`)の見出しと同じである。
// 前に絵文字が、後ろに括弧書きが付いても、この節とみなす。
// 「見てほしい点」は、前の版の見出しである。
// 残す理由: 前の版で作った PR が開いている間、点があることを知らせ続けるため。
// 消してよい条件: 前の版で作った PR が、すべて閉じたとき。
const SECTION = new RegExp(
  `^[^\\p{L}\\p{N}]*(?:${PR_SECTIONS.yourTurn}|見てほしい点)(?:\\s*[(（].*)?$`,
  "u",
);

// マージの後にすることの行。ここから後ろは、マージの前に決める点ではない。
// 箇条書きの1項目として書かれても、この行とみなす。この言葉で始まるだけの文は、欄の名前ではない。
const AFTER_MERGE = new RegExp(
  `^ ?(?:[-*+][ \\t]+)?[*_]*${PR_SECTIONS.afterMerge}[*_]*\\s*(?:[:\uFF1A(（]|$)`,
);

const HEADING = /^ {0,3}(#{1,6})[ \t]+(.*?)(?:[ \t]+#+)?[ \t]*$/;

// コードの囲みの行。1行の中で閉じるコード(```` ```a``` ````)は、囲みではない。
const FENCE = /^ {0,3}(?:`{3,}[^`]*|~{3,}.*)$/;

// 引用の印。点は、注意の囲み(`> [!IMPORTANT]`)の中に書かれるため、外してから読む。
const QUOTE = /^ {0,3}> ?/;

// コードの範囲か、HTML のコメント。コードの中の `<!--` を、コメントの始まりと取り違えないように、一緒に当てる。
const CODE_OR_COMMENT = /`[^`\n]*`|<!--[\s\S]*?(?:-->|$)/g;

// いちばん外側の項目。子の項目(決めるのに要る事実と、勧め)は、字下げがあるので当たらない。
const TOP_ITEM = /^ ?(?:[-*+]|\d+[.)])[ \t]+(.*)$/;

// 区切り線。印が箇条書きと同じなので、項目を読む前に除く。
const RULE = /^ {0,3}(?:[-*_][ \t]*){3,}$/;

const NOT_POINTS: readonly RegExp[] = [
  // テンプレートの、書き換えていない問い
  /^\*\*〜か\*\*$/,
  // 空の行と、空の番号
  /^(?:[-*+]|\d+[.)])?$/,
  // 囲みの印と、テンプレートの決まった文
  /^\[![A-Z]+\]$/,
  /^答えが出るまで、マージしないでください。?$/,
  // 点がないことを言う文。後ろに、括弧書きの理由が付くことがある
  /^(?:(?:特に|該当|見てほしい点|(?:人が|マージの前に)?決め(?:る|てほしい)(?:こと|点))[はが]?、?)?(?:なし|ありません)。?(?:[(（][^()（）]*[)）]。?)?$/,
  // 字下げせずに書かれた、子の項目
  /^\**(?:勧め|答えがなければ)/,
  // 空の行の代わりのタグ
  /^<br ?\/?>$/,
];

function isPoint(text: string): boolean {
  const trimmed = text.trim();
  return (
    !isMissingSetupNote(trimmed) &&
    !NOT_POINTS.some((pattern) => pattern.test(trimmed))
  );
}

// 引用の印と、コードの囲みと、コメントを除いた行。
// 囲みを先に除くのは、囲みの中の `<!--` を、コメントの始まりと取り違えないためである。
function visibleLines(body: string): readonly string[] {
  let fenced = false;
  const outside = body.split("\n").flatMap((line) => {
    const text = line.replace(QUOTE, "").trimEnd();
    if (!FENCE.test(text)) return fenced ? [] : [text];
    fenced = !fenced;
    return [];
  });
  return outside
    .join("\n")
    .replaceAll(CODE_OR_COMMENT, (found) =>
      found.startsWith("`") ? found : "",
    )
    .split("\n");
}

// 節の中の行。見出しの次から、同じか上の段の見出しか、マージの後にすることの前までである。
function sectionLines(body: string): readonly string[] {
  const lines: string[] = [];
  let level: number | undefined;
  for (const text of visibleLines(body)) {
    const [, marks, title = ""] = HEADING.exec(text) ?? [];
    if (level !== undefined && AFTER_MERGE.test(marks ? title : text)) {
      return lines;
    }
    if (marks !== undefined) {
      if (level !== undefined && marks.length <= level) return lines;
      if (level === undefined && SECTION.test(title)) level = marks.length;
    } else if (level !== undefined && !RULE.test(text)) lines.push(text);
  }
  return lines;
}

/**
 * PR の本文の「あなたがすること」の節に並ぶ、マージの前に人が決める点の数を数える。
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
