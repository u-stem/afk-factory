import { REPLY_BODY_MAX_LENGTH } from "@/server/domain/change-request";
import { INVISIBLE, proseText } from "@/server/domain/markdown-prose";
import { isFullName } from "@/server/domain/repository-name";
import { truncateText } from "@/server/domain/untrusted-text";

/** GitHub に載せる返信の本文に残す、元の文の長さの上限(コードポイントの数)。答えの文の上限と同じにし、決まった形の答えは切らない。 */
export const RENDERED_BODY_MAX_LENGTH = REPLY_BODY_MAX_LENGTH;

/** 本文を切ったときに、末尾へ足す、ファクトリーの文。 */
export const TRUNCATION_NOTE =
  "（長いため、ここから先は省略しました。続きはファクトリーの画面で読めます。）";

/**
 * 本文のすべての行の頭に付ける、ファクトリーが決めた引用の印。空行にも付ける。
 *
 * 本文の行が、エージェントの選んだ文字で始まらないようにするため。
 * コメントの行頭の文字を読んで動く自動化(`bors merge`、`ok to test`、`/deploy` など)に、エージェントの文を、命令として渡さない。
 */
export const BODY_QUOTE_LEAD = "> ";

// 切るときに、語の途中を避けて空白まで戻る長さの上限(コードポイントの数)。URL を途中で切らないため。
const BACKOFF_LENGTH = 100;

// 行の区切りとして読む文字。CRLF、CR、NEL、垂直タブ、改ページ、行と段落の区切り。
const LINE_BREAKS = /\r\n|[\r\u0085\v\f\p{Zl}\p{Zp}]/gu;

// 取り除く文字のうち、`INVISIBLE`(制御文字、書式の文字、何も描かない文字)のほかのもの。私用領域と、対にならないサロゲート。
const UNUSABLE = /[\p{Co}\p{Cs}]/gu;

// URL に見える並びの始まりから、空白までの ASCII の並び。
// スキームのある URL、`www.`、メールなどのスキーム(`mailto:` など)を拾う。
// スキームの前に文字があっても拾う(`xhttps://` も URL として扱い、`https` と一致しないものとして止める)。
const URL_LIKE =
  /(?:[A-Za-z][A-Za-z0-9+.-]*:\/\/|www\.|\b(?:mailto|xmpp|javascript|vbscript|data):(?=[\x21-\x7E]))[\x21-\x7E]*/gi;

// URL の終わりから外す、文の区切りの記号と閉じ括弧と引用符。
const URL_TRAILING = /[.,;:!?)\]}>'"*_~]+$/;

/**
 * `renderReplyBody` の答え。
 *
 * - `text`: GitHub に載せてよい本文。すべての行が `BODY_QUOTE_LEAD` で始まる、1つの引用である。`plain` は、同じ本文の、エスケープの前の文で、引用の印も付けず、同じリポジトリの URL を除いたもの(関所3の確かめに使う)
 * - `held`: 止める。`url` は、同じリポジトリの github.com の外を指す URL(や、URL に見える並び)が本文にあること
 */
export type RenderedBody =
  | {
      readonly kind: "text";
      readonly text: string;
      readonly plain: string;
    }
  | { readonly kind: "held"; readonly reason: "url" };

// 同じリポジトリの github.com を指す URL か。大文字と小文字は区別しない。
// リポジトリ名の続きは、`/`、`?`、`#` のどれかで始まること(`o/r2` と `o/r@x` を通さない)。`.` と `..` の部分と、`%2e` と `\` を含むものは通さない。
function isRepositoryUrl(url: string, repository: string): boolean {
  if (!isFullName(repository)) return false;
  const prefix = `https://github.com/${repository}`;
  if (!url.toLowerCase().startsWith(prefix.toLowerCase())) return false;
  const rest = url.slice(prefix.length);
  if (rest === "") return true;
  if (!/^[/?#]/.test(rest)) return false;
  if (/%2e|\\/i.test(rest)) return false;
  return !rest.split(/[/?#]/).some((part) => part === "." || part === "..");
}

// 本文の URL を調べる。外を指す URL があれば止める。同じリポジトリの URL は、確かめの文(`plain`)から除く。
function scanUrls(
  text: string,
  repository: string,
): { readonly foreign: boolean; readonly plain: string } {
  const parts: string[] = [];
  let cursor = 0;
  for (const match of text.matchAll(URL_LIKE)) {
    const url = match[0].replace(URL_TRAILING, "");
    if (!isRepositoryUrl(url, repository)) {
      return { foreign: true, plain: "" };
    }
    parts.push(text.slice(cursor, match.index));
    cursor = match.index + url.length;
  }
  parts.push(text.slice(cursor));
  return { foreign: false, plain: parts.join("") };
}

// 長さの上限で切る。語の途中で切らないよう、近くの空白まで戻る。
function cut(text: string): { text: string; truncated: boolean } {
  const result = truncateText(text, RENDERED_BODY_MAX_LENGTH, "start");
  if (!result.truncated) return result;
  const points = Array.from(result.text);
  const from = Math.max(0, points.length - BACKOFF_LENGTH);
  const space = points.findLastIndex(
    (point, index) => index >= from && /\s/u.test(point),
  );
  return {
    text: (space === -1 ? points : points.slice(0, space)).join(""),
    truncated: true,
  };
}

// 本文のすべての行に、引用の印を付ける。空行にも付ける。
function quote(text: string): string {
  return text === ""
    ? ""
    : text
        .split("\n")
        .map((line) => `${BODY_QUOTE_LEAD}${line}`)
        .join("\n");
}

/**
 * エージェントが書いた答えの文を、GitHub のコメントに載せられる、ふつうの文にする。
 *
 * 文は、信頼しない平文として扱い、Markdown としても HTML としても読ませない。
 * 次の順に進める。
 * 1. 行の区切りを `\n` にそろえ、制御文字、見えない文字(幅のない文字、向きの制御、異体字選択子、ハングルの埋め字、点字の空白など。`INVISIBLE`)を取り除く
 * 2. 長さの上限(`RENDERED_BODY_MAX_LENGTH`)で切る。切ったときは、末尾にファクトリーの文(`TRUNCATION_NOTE`)を足す
 * 3. URL に見える並びを調べる。同じリポジトリの github.com を指さないものが1つでもあれば、止める(`held`)
 * 4. 1行ずつ `proseText` に通す。連なる空行は1行にする
 * 5. すべての行(空行も)の頭に、ファクトリーの引用の印(`BODY_QUOTE_LEAD`)を付け、1つの引用にする
 *
 * 次のことが、返した `text` で成り立つ。
 * - ASCII の記号は、コードの範囲の中か、バックスラッシュの後にしかない。HTML のタグ、リンク、画像、参照定義、見出し、引用、箇条書き、表、タスク、コードの囲い(` ```suggestion ` を含む)を作れない
 * - `@` の宛先、`#12`、`GH-12`、`owner/repo#12`、メールアドレス、URL は、コードの範囲に入るので、リンクにも通知にもならない
 * - 行の頭は、ASCII の英数字の語、ASCII 以外の文字、コードの範囲の始まり、バックスラッシュのどれかである。`/` で始まる行(スラッシュコマンドの形)がない
 * - 同じリポジトリの URL は、コードの範囲に入るので、リンクにならない
 * - すべての行が、`BODY_QUOTE_LEAD` で始まる。エージェントの選んだ文字で始まる行がない。描画は、引用1つになり、中は、段落とコードの範囲だけである
 * - 制御文字と見えない書式の文字がない。長さは、上限と `TRUNCATION_NOTE` に収まる(引用の印は数えない)
 * 出力の1行は、前後の行を巻き込まない(`proseText` の決まり)。
 * `proseText` が頼る GitHub の描画の振る舞いは、`markdown-prose.ts` の冒頭にある。
 *
 * @param body エージェントが書いた答えの文。
 * @param repository 返信するリポジトリの正式な表記(`owner/name`)。同じリポジトリの URL だけを通すために使う。形が違えば、URL はすべて止める。
 * @returns 載せてよい本文と、確かめ用の文。外を指す URL があれば、止める印。
 */
export function renderReplyBody(
  body: string,
  repository: string,
): RenderedBody {
  const sanitized = body
    .replaceAll(LINE_BREAKS, "\n")
    .replaceAll("\t", " ")
    .replaceAll(INVISIBLE, (char) => (char === "\n" ? char : ""))
    .replaceAll(UNUSABLE, "");
  const limited = cut(sanitized);
  const scanned = scanUrls(limited.text, repository);
  if (scanned.foreign) return { kind: "held", reason: "url" };
  const lines: string[] = [];
  for (const line of limited.text.split("\n").map(proseText)) {
    // 連なる空行は、1行にする。先頭の空行は置かない。
    if (line === "" && (lines.length === 0 || lines.at(-1) === "")) continue;
    lines.push(line);
  }
  const text = lines.join("\n").trim();
  return {
    kind: "text",
    text: quote(
      limited.truncated
        ? [text, TRUNCATION_NOTE].filter((part) => part !== "").join("\n\n")
        : text,
    ),
    plain: scanned.plain.trim(),
  };
}
