// PR の本文の「確認したこと」の節から、実行したと書いてあるコマンドを取り出す。
// 疑わしいものは取り出さない。取り出したものは、記録と照らして、裏づけがなければ人に知らせるので、
// 取り出しすぎると、本物のコマンドでない文を、裏づけなしと知らせてしまうため。

// 節の見出しに含まれる語。表の見出しではなく、節の見出しで見る。
const SECTION_KEYWORD = "確認したこと";

// ATX 見出し。行頭の空白は3つまで。閉じる `#` は、見出しの文に入れない。
const HEADING = /^ {0,3}(#{1,6})[ \t]+(.*?)(?:[ \t]+#+)?[ \t]*$/;

// コードのフェンスの行。
const FENCE = /^ {0,3}(`{3,}|~{3,})(.*)$/;

// 取り出すコマンドの長さの上限(文字数)。これより長いコードの範囲は、コマンドとみなさない。
const COMMAND_MAX_LENGTH = 300;

// 1つの本文から取り出すコマンドの数の上限。
const COMMANDS_MAX = 50;

// 先頭語の形。小文字で始まる、英数字と `_` `.` `-` だけの語である。
const COMMAND_WORD = /^[a-z][\w.-]*$/;

// 先頭の `$ ` と、`NAME=value ` の形の環境変数の指定。
const PROMPT = /^\$\s+/;
const ENV_ASSIGNMENTS = /^(?:[A-Za-z_]\w*=\S*\s+)+/;

// 動かしていないこと、動かしてほしいことを言う行の印。この行のコードの範囲は、動かしたとの主張ではない。
const NOT_A_CLAIM =
  /していません|していない|しなかった|できません|できなかった|できていない|未実施|未実行|未確認|行っていません|行わなかった|スキップ|省略|ください|してほしい|not run|not tested|skipped|untested/i;

// コメントを取り除く。閉じていないコメントは、本文の終わりまでを取り除く。
function withoutComments(text: string): string {
  return text.replaceAll(/<!--[\s\S]*?(?:-->|$)/g, "");
}

// 行の中のコードの範囲の中身。バッククォートの数が同じ並びで閉じる。
// `\` の直後のバッククォートは、コードの始まりではない。
function codeSpans(line: string): readonly string[] {
  const spans: string[] = [];
  let at = 0;
  while (at < line.length) {
    if (line[at] === "\\") {
      at += 2;
      continue;
    }
    if (line[at] !== "`") {
      at += 1;
      continue;
    }
    let open = 0;
    while (line[at + open] === "`") open += 1;
    let close = -1;
    let search = at + open;
    while (search < line.length) {
      if (line[search] !== "`") {
        search += 1;
        continue;
      }
      let run = 0;
      while (line[search + run] === "`") run += 1;
      if (run === open) {
        close = search;
        break;
      }
      search += run;
    }
    if (close === -1) {
      at += open;
      continue;
    }
    spans.push(line.slice(at + open, close));
    at = close + open;
  }
  return spans;
}

// 範囲の中身を、表示される形にする。両端に空白が1つずつあり、中身が空白だけでなければ、1つずつ除く。
// 表のセルの `\|` は、表を読む側が `|` に戻すので、戻す。
function displayed(span: string, inTable: boolean): string {
  const text = inTable ? span.replaceAll("\\|", "|") : span;
  return text.startsWith(" ") && text.endsWith(" ") && text.trim() !== ""
    ? text.slice(1, -1)
    : text;
}

// コマンドらしい中身か。先頭語が小文字で始まる語で、引数か副コマンドの空白が続くものだけである。
function looksLikeCommand(text: string): boolean {
  const body = text.replace(PROMPT, "").replace(ENV_ASSIGNMENTS, "");
  const [first, ...rest] = body.split(/\s+/);
  return (
    first !== undefined &&
    COMMAND_WORD.test(first) &&
    rest.length > 0 &&
    text.length <= COMMAND_MAX_LENGTH
  );
}

/**
 * PR の本文から、「確認したこと」の節に書いてある、コマンドらしいコードの範囲を取り出す。
 *
 * 節は、見出しに「確認したこと」を含む行から、同じか上の段の次の見出しの前までである。
 * 節の下の、深い段の見出しは、節の中に入る。コメント(`<!-- -->`)と、コードのフェンスの中は読まない。
 * コードの範囲は、本文の行の中のバッククォートで囲んだ文である。
 * コマンドらしいとは、先頭語が小文字で始まる語で、空白に続く引数があることである(先頭の `$ ` と環境変数の指定は除いて見る)。
 * 節の外の範囲は取り出さない。「`bun dev` で試せます」のような、案内の文を、実行したとの主張にしないため。
 * 「実行していません」「未実施」のように、動かしていないと書いた行(`NOT_A_CLAIM`)と、動かしてほしいと頼む行も、取り出さない。
 *
 * @param body PR の本文。
 * @returns 範囲の中身を、現れた順に、同じものを1つにして返す。50件までで、300文字を超える範囲は含めない。
 */
export function verifiedCommands(body: string): readonly string[] {
  const found: string[] = [];
  let fence: { readonly char: string; readonly length: number } | undefined;
  let sectionLevel: number | undefined;
  for (const line of withoutComments(body.replaceAll("\r\n", "\n")).split(
    "\n",
  )) {
    const fenced = FENCE.exec(line);
    if (fence !== undefined) {
      if (
        fenced !== null &&
        fenced[1]?.startsWith(fence.char) === true &&
        (fenced[1]?.length ?? 0) >= fence.length &&
        fenced[2]?.trim() === ""
      ) {
        fence = undefined;
      }
      continue;
    }
    if (fenced !== null) {
      const marker = fenced[1] ?? "";
      fence = { char: marker.charAt(0), length: marker.length };
      continue;
    }
    const heading = HEADING.exec(line);
    if (heading !== null) {
      const level = heading[1]?.length ?? 0;
      if (heading[2]?.includes(SECTION_KEYWORD) === true) {
        sectionLevel = Math.min(sectionLevel ?? level, level);
      } else if (sectionLevel !== undefined && level <= sectionLevel) {
        sectionLevel = undefined;
      }
      continue;
    }
    if (sectionLevel === undefined) continue;
    if (NOT_A_CLAIM.test(line)) continue;
    const inTable = line.trimStart().startsWith("|");
    for (const span of codeSpans(line)) {
      const text = displayed(span, inTable).trim();
      if (looksLikeCommand(text) && !found.includes(text)) found.push(text);
    }
  }
  return found.slice(0, COMMANDS_MAX);
}
