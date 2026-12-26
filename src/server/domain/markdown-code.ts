import { withoutImageReferences } from "@/server/domain/image-references";

/**
 * 文を、Markdown の1つのコードの範囲にする。
 *
 * PR の本文に、リポジトリ、エージェント、人から来た文を載せるときに使う。
 * 中身は、HTML としても、通知の宛先(`@org/team`)や課題の参照(`#12`)としても読まれない。
 * 改行は空白にする。空の行で段落が切れると、範囲の外に出るため。
 * 中身の ` より長い ` の並びで囲む。中身が ` で始まるか終わるときは、囲みとつながらないよう空白で離す(両端の空白は1つずつ表示から除かれる)。
 *
 * @param text 包む文。空でないこと。
 * @returns コードの範囲。1行になる。
 */
export function codeSpan(text: string): string {
  const flat = text.replaceAll(/[\r\n]+/g, " ");
  const longest = Math.max(
    0,
    ...(flat.match(/`+/g) ?? []).map((run) => run.length),
  );
  const fence = "`".repeat(longest + 1);
  const padded =
    flat.startsWith("`") || flat.endsWith("`") ? ` ${flat} ` : flat;
  return `${fence}${padded}${fence}`;
}

/**
 * 作業項目の画像への参照を除いてから、コードの範囲にする。PR の本文に、エージェントかリポジトリの文を載せるときに使う。
 *
 * 除くのは、囲む前である。後で除くと、囲みのバッククォートが中身とつながり、範囲が壊れて、中身が Markdown として読まれるため。
 *
 * @param text 包む文。空でないこと。
 * @param hidden 除くと空になるときに、代わりに書く、決まった文。
 * @param max 文字数の上限。超えた分は切って `…` を足す。省くと、切らない。
 * @returns コードの範囲か、`hidden`。
 */
export function codeSpanWithoutImages(
  text: string,
  hidden: string,
  max?: number,
): string {
  const shown = withoutImageReferences(text);
  if (shown === text) return codeSpan(clip(text, max));
  const rest = shown.trim();
  return rest === "" ? hidden : codeSpan(clip(rest, max));
}

/**
 * 信頼しない文を、コードブロックに入れる。囲みの記号は3個に固定する。
 *
 * 中身の、バッククォートが3個以上続く所は、2個に畳む。中身が囲みを閉じて外へ出ることはなくなり、文は縮むだけで、伸びない。
 * 囲みを中身の並びより長くすると、バッククォートだらけの文で、作業項目の説明の上限を超えるため、やめた。
 * エージェントへの守りは、この畳みではなく、中身から推測できない名前の区切り(`fenceUntrusted`)にある。
 *
 * @param text 入れる文。
 */
export function foldedCodeBlock(text: string): string {
  const mark = "```";
  return [mark, text.replace(/`{3,}/g, "``"), mark].join("\n");
}

// 文字数を上限に切る。サロゲートペアの途中では切らない。上限がなければ、切らない。
function clip(text: string, max: number | undefined): string {
  if (max === undefined) return text;
  const chars = Array.from(text);
  return chars.length > max ? `${chars.slice(0, max).join("")}…` : text;
}

/**
 * リポジトリ、エージェント、レジストリから来た文を、PR の本文の記録に書くために、コードの範囲にする。
 *
 * `<` と `>` を含む文は、書かず、`hidden` に置き換える。
 * 記録の終わりのタグ(`</details>`)や、折りたたみの始まりを、本文に残さないため。
 * コードの範囲にしても、文字は本文に残り、記録を書き換える処理が、それを記録の構造として読みうる。
 * 作業項目の画像への参照は、囲む前に除く(`codeSpanWithoutImages`)。
 * 記録に書く、リポジトリ、エージェント、レジストリの文は、`codeSpan` ではなく、この関数で包む。
 *
 * @param text 包む文。空でないこと。
 * @param hidden 書けない文の代わりに書く、決まった文。
 * @param max 文字数の上限。超えた分は切って `…` を足す。省くと、切らない。
 * @returns コードの範囲か、`hidden`。
 */
export function safeSpan(text: string, hidden: string, max?: number): string {
  if (/[<>]/.test(text)) return hidden;
  return codeSpanWithoutImages(text, hidden, max);
}

// フェンスの行。行頭の空白は3つまで。それ以上の字下げは、コードの塊の行で、フェンスではない。
const FENCE_LINE = /^ {0,3}(?:`{3,}|~{3,})/;

/**
 * 閉じずに終わったコードのフェンスを、末尾で閉じる。
 *
 * エージェントが書いた文の後ろに、ファクトリーの文を足すとき、文がフェンスを開いたままだと、足した文がコードとして描かれる。
 * 文を長さで切った後にも、同じことが起きる。
 * 閉じる行は、開いた行と同じ種類(バッククォートかチルダ)、同じ長さ、同じ字下げにする。
 * リストの項目の中のフェンスは、項目と同じ字下げで開く。字下げのない閉じる行は、項目の外に出て、新しいフェンスを開いてしまう。
 *
 * 次のフェンスは、閉じずに、そのまま返す。閉じる行が、元の文より悪くなりうるため。
 * - 引用(`>`)の中のフェンス。行頭が `>` の行は、フェンスと読まない。引用は、次の空の行で終わり、フェンスも一緒に終わる
 * - 字下げが4つ以上のフェンス(入れ子のリストの中)。読まない。リストの項目が終われば、フェンスも終わる
 * - 字下げのあるフェンスの後に、それより浅い字下げの行が来たもの。リストの項目が、その行で終わり、フェンスも終わったとみなす
 * 開いたフェンスがなければ、そのまま返す。
 *
 * @param text 閉じるフェンスを探す文。
 * @returns 開いたフェンスが残っていれば、閉じる行を足した文。ほかは、そのまま。
 */
export function closeCodeFence(text: string): string {
  let open: { readonly marker: string; readonly indent: number } | undefined;
  for (const line of text.split("\n")) {
    const indent = line.length - line.trimStart().length;
    if (
      open !== undefined &&
      open.indent > 0 &&
      line.trim() !== "" &&
      indent < open.indent
    ) {
      open = undefined;
    }
    const match = FENCE_LINE.exec(line);
    if (match === null) continue;
    const marker = match[0].trimStart();
    const rest = line.slice(match[0].length);
    if (open === undefined) {
      // バッククォートのフェンスの説明に、バッククォートは書けない。書いてあれば、行内のコードである。
      if (!(marker.startsWith("`") && rest.includes("`"))) {
        open = { marker, indent };
      }
    } else if (
      marker.charAt(0) === open.marker.charAt(0) &&
      marker.length >= open.marker.length &&
      rest.trim() === ""
    ) {
      open = undefined;
    }
  }
  if (open === undefined) return text;
  return `${text.endsWith("\n") ? text : `${text}\n`}${" ".repeat(open.indent)}${open.marker}`;
}
