import { micromark } from "micromark";
import { gfm, gfmHtml } from "micromark-extension-gfm";

/**
 * Markdown を、GitHub のコメントに近い規則で HTML にする。
 * 書き込む文が、通知を起こさないかを確かめる、テストの物差しである。
 * 生の HTML は、そのまま通す(GitHub も、サニタイズするまでは通す)。
 *
 * @param markdown 描画する Markdown。
 */
export function renderLikeGithub(markdown: string): string {
  return micromark(markdown, {
    extensions: [gfm()],
    htmlExtensions: [gfmHtml()],
    allowDangerousHtml: true,
  });
}

// ブラウザが読む文字参照。数値の参照は `;` がなくても文字になる。
function decodeReferences(text: string): string {
  return text
    .replaceAll(/&#x([0-9a-f]+);?/gi, (_match, hex: string) =>
      String.fromCodePoint(Number.parseInt(hex, 16)),
    )
    .replaceAll(/&#([0-9]+);?/g, (_match, digits: string) =>
      String.fromCodePoint(Number(digits)),
    )
    .replaceAll("&commat;", "@");
}

// 中の文字を、通知にしない要素。
const INERT = new Set(["code", "pre", "a", "style", "script"]);

// GitHub が、サニタイズで残す要素。前後の文字は、別の文字の節のままである。
// これ以外の要素は、サニタイズで外れて、前後の文字がつながる。
const KEPT = new Set([
  "a",
  "b",
  "blockquote",
  "br",
  "code",
  "del",
  "details",
  "div",
  "em",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "hr",
  "i",
  "img",
  "ins",
  "kbd",
  "li",
  "ol",
  "p",
  "pre",
  "span",
  "strong",
  "sub",
  "summary",
  "sup",
  "table",
  "tbody",
  "td",
  "th",
  "thead",
  "tr",
  "ul",
]);

// HTML の字句。コメント、タグ、文字、閉じていない `<`。
const HTML_TOKEN =
  /<!--[\s\S]*?-->|<(\/?)([A-Za-z][A-Za-z0-9-]*)[^>]*>|[^<]+|</g;

/**
 * 描画した HTML の、通知になりうる `@名前` を、すべて返す。
 *
 * コード(`code`、`pre`)、リンク(`a`)、スタイルとスクリプトの中は、GitHub が通知にしないので、数えない。
 * タグの中(属性の値)も、数えない。
 * サニタイズで外れる要素(`KEPT` にない名前)の前後の文字は、つなげて読む。残る要素の前後は、つなげない。
 *
 * @param html `renderLikeGithub` が返した HTML。
 */
export function visibleMentions(html: string): readonly string[] {
  const open = new Map<string, number>();
  let visible = "";
  for (const token of html.matchAll(HTML_TOKEN)) {
    const [whole, closing, name] = token;
    if (name !== undefined) {
      const lower = name.toLowerCase();
      if (INERT.has(lower)) {
        // 開いていない要素の閉じる印は、HTML では無視される。
        open.set(
          lower,
          Math.max(0, (open.get(lower) ?? 0) + (closing === "/" ? -1 : 1)),
        );
      }
      if (KEPT.has(lower)) visible += "\n";
    } else if (
      !whole.startsWith("<!--") &&
      [...open.values()].every((depth) => depth === 0)
    ) {
      visible += whole;
    }
  }
  return (
    decodeReferences(visible).match(/@[A-Za-z0-9_][A-Za-z0-9_/.-]*/g) ?? []
  );
}

/**
 * 描画した HTML から、コード(`pre`、`code`)の外の部分を取り出す。コメントは残す。
 * 後ろに足した文が、コードの囲みに巻き込まれていないかを、確かめるために使う。
 *
 * @param html `renderLikeGithub` が返した HTML。
 */
export function textOutsideCode(html: string): string {
  return html.replaceAll(/<(pre|code)\b[^>]*>[\s\S]*?<\/\1>/gi, "");
}
