// PR の本文の「確認したこと」の節から、実行したと書いてあるコマンドを取り出す。
// 疑わしいものは取り出さない。取り出したものは、記録と照らして、裏づけがなければ人に知らせるので、
// 取り出しすぎると、本物のコマンドでない文を、裏づけなしと知らせてしまうため。

import { PR_SECTIONS } from "@/server/domain/pr-sections";

// 節の見出しか、折りたたみの名前に含まれる語。表の見出しは見ない。
const SECTION_KEYWORD = PR_SECTIONS.checked;

// ATX 見出し。行頭の空白は3つまで。閉じる `#` は、見出しの文に入れない。
const HEADING = /^ {0,3}(#{1,6})[ \t]+(.*?)(?:[ \t]+#+)?[ \t]*$/;

// 折りたたみの名前の行と、折りたたみの終わりの行。同梱のテンプレートは、確認したことを折りたたみに書かせる。
// 名前の行は、`<details>` と同じ行でもよい。終わりのタグは、行の初めか終わりにあるものだけを読む。文の途中のものは、タグの話をする文である。
const SUMMARY = /^\s*(?:<details\b[^>]*>\s*)?<summary>(.*)<\/summary>\s*$/i;
const FOLD_END = /^\s*<\/details>|<\/details>\s*$/i;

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

// 動かしていないこと、確かめていないこと、動かしてほしいこと、あとですることを言う文の印。
// この印を含む塊(`blocks`)のコードの範囲は、動かしたとの主張ではない。
// 誤って挙げるより、見逃すほうを選ぶので、広く当てる。「問題ありません」のような、動かしたことを言う文も、当たる。
const NOT_A_CLAIM = new RegExp(
  [
    // 動かしていない: していない、できていない、確かめていません、動かせていない、走らせてない
    "て(?:い)?(?:ない|ません|なかった|ませんでした)",
    // しない、しなかった、できない、できなかった、しませんでした、ありません、動かせませんでした
    "(?:ない|ません|なかった|ませんでした)",
    // せず、行わず、できず、通らず、流さず
    "[せわきらさ]ず",
    // 未実施、未実行、未確認、未検証、未対応
    "未(?:実施|実行|確認|検証|テスト|対応)",
    "スキップ|省略|割愛|見送|対象外|不要",
    // 頼む文
    "ください|してほしい|お願い|しておいて",
    // CI に任せる、あとですることを言う文
    "CI\\s?(?:で|に|が|は|の)?\\s?(?:確認|任せ|回|走|検証|テスト)",
    "後で|あとで|今後|次回|これから|予定|かもしれ|はず",
    // 英語
    "not run|not tested|not verified|didn't|did not|could not|couldn't|cannot|can't|unable|skipped|untested|unverified|n/a|todo|please|to be run|left to ci|by ci|on ci|in ci",
  ].join("|"),
  "i",
);

// 1行の長さの上限(文字数)。これより長い行は、読まない。コードの範囲の探し方が、行の長さの2乗に近づかないため。
const LINE_MAX_LENGTH = 2_000;

// リストの項目の始まり。
const LIST_ITEM = /^\s*(?:[-*+]|\d+[.)])\s/;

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
  if (text.length > COMMAND_MAX_LENGTH) return false;
  const body = text.replace(PROMPT, "").replace(ENV_ASSIGNMENTS, "");
  const [first, ...rest] = body.split(/\s+/);
  return first !== undefined && COMMAND_WORD.test(first) && rest.length > 0;
}

// 動かしたとの主張を、まとめて見る塊。表の1行、リストの1項目(子の項目を含む)、段落が、それぞれ1つである。
// 否定は、塊の中のどこにあっても、塊のコードの範囲すべてを、主張でなくする。
// 親の項目の子に「未実施」と書いてあるとき、親のコマンドを挙げないため。
type Block = {
  readonly indent: number;
  readonly table: boolean;
  readonly spans: string[];
  negated: boolean;
};

type Fence = { readonly char: string; readonly length: number };

// フェンスの行を読んだ後の、開いているフェンス。フェンスでない行では、今のままである。
function fenceAfter(line: string, open: Fence | undefined): Fence | undefined {
  // 正規表現の group は、`slice` で取る。group が欠ける分岐を、持たないためである。
  const [marker = "", info = ""] = FENCE.exec(line)?.slice(1) ?? [];
  if (marker === "") return open;
  if (open === undefined) {
    return { char: marker.charAt(0), length: marker.length };
  }
  const closes =
    marker.startsWith(open.char) &&
    marker.length >= open.length &&
    info.trim() === "";
  return closes ? undefined : open;
}

// 見出しを読んだ後の、読んでいる節の段。節の外では undefined。
function levelAfter(
  level: number | undefined,
  depth: number,
  title: string,
): number | undefined {
  if (title.includes(SECTION_KEYWORD)) return Math.min(level ?? depth, depth);
  return level !== undefined && depth <= level ? undefined : level;
}

// 行を読んだ後に、確認したことの折りたたみの中にいるか。
function foldedAfter(line: string, folded: boolean): boolean {
  const [name] = SUMMARY.exec(line)?.slice(1) ?? [];
  return name === undefined
    ? folded && !FOLD_END.test(line)
    : name.includes(SECTION_KEYWORD);
}

// 確認したことの節と折りたたみの、中の行。塊の切れ目になる行(見出し、フェンス、折りたたみのタグ)は、空の行にする。
function checkedLines(body: string): readonly string[] {
  const lines: string[] = [];
  let fence: Fence | undefined;
  let level: number | undefined;
  let folded = false;
  for (const line of withoutComments(body.replaceAll("\r\n", "\n")).split(
    "\n",
  )) {
    if (line.length > LINE_MAX_LENGTH) continue;
    const next = fenceAfter(line, fence);
    if (fence !== undefined || next !== undefined) {
      fence = next;
      lines.push("");
      continue;
    }
    const [hashes = "", title = ""] = HEADING.exec(line)?.slice(1) ?? [];
    if (hashes !== "") {
      level = levelAfter(level, hashes.length, title);
      lines.push("");
    } else {
      if (level !== undefined || folded) {
        lines.push(line.replace(SUMMARY, "").replace(FOLD_END, ""));
      }
      folded = foldedAfter(line, folded);
    }
  }
  return lines;
}

/**
 * PR の本文から、「確認したこと」の節に書いてある、コマンドらしいコードの範囲を取り出す。
 *
 * 節は、見出しに「確認したこと」を含む行から、同じか上の段の次の見出しの前までと、名前に「確認したこと」を含む折りたたみの中である。
 * 折りたたみは、中の最初の `</details>` までを読む。折りたたみの中に折りたたみがあれば、中のものから後ろは読まない。
 * 節の下の、深い段の見出しは、節の中に入る。コメント(`<!-- -->`)と、コードのフェンスの中は読まない。
 * 2,000文字を超える行は読まない。
 * コードの範囲は、本文の行の中のバッククォートで囲んだ文である。
 * コマンドらしいとは、先頭語が小文字で始まる語で、空白に続く引数があることである(先頭の `$ ` と環境変数の指定は除いて見る)。
 * 節の外の範囲は取り出さない。「`bun dev` で試せます」のような、案内の文を、実行したとの主張にしないため。
 * 動かしていないこと、確かめていないこと、動かしてほしいことを言う文(`NOT_A_CLAIM`)を含む塊の範囲も、取り出さない。
 * 塊は、表の1行、リストの1項目(子の項目を含む)、段落である。
 *
 * @param body PR の本文。
 * @returns 範囲の中身を、現れた順に、同じものを1つにして返す。50件までで、300文字を超える範囲は含めない。
 */
export function verifiedCommands(body: string): readonly string[] {
  const blocks: Block[] = [];
  let current: Block | undefined;
  for (const line of checkedLines(body)) {
    if (line.trim() === "") {
      current = undefined;
      continue;
    }
    const indent = line.length - line.trimStart().length;
    const table = line.trimStart().startsWith("|");
    // 表の行は、1行ずつの塊。リストの項目は、同じか浅い字下げの項目で、新しい塊になる。
    if (
      current === undefined ||
      table ||
      current.table ||
      (LIST_ITEM.test(line) && indent <= current.indent)
    ) {
      current = { indent, table, spans: [], negated: false };
      blocks.push(current);
    }
    if (NOT_A_CLAIM.test(line)) current.negated = true;
    for (const span of codeSpans(line)) {
      const text = displayed(span, table).trim();
      if (looksLikeCommand(text)) current.spans.push(text);
    }
  }
  const found = new Set(
    blocks.filter((block) => !block.negated).flatMap((block) => block.spans),
  );
  return [...found].slice(0, COMMANDS_MAX);
}
