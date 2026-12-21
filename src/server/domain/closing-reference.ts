import {
  isSameRepository,
  type RepositoryOwner,
} from "@/server/domain/repository-identity";

/** PR の本文に Issue を閉じる行を足すための、Issue の場所。`repositoryId` は、Issue を読んだときに GitHub が返したリポジトリの ID。 */
export type ClosedIssue = {
  /** Issue のあるリポジトリの正式な表記(`owner/name`)。 */
  readonly repository: string;
  readonly repositoryId: string;
  readonly number: number;
};

// GitHub が、PR かコミットを閉じる語として読む語。大文字と小文字は、Unicode の単純な大文字小文字の折りたたみで区別しない(`u` と `i`)。
// GitHub は、完全な折りたたみも使う(測ってある)。`ﬁ`(U+FB01)は、`fi` に折りたたまれるので、`fix` の `fi` は、どちらでもよい。
// 完全な折りたたみで、複数の文字になるものは、ほかに `ss`(`ß`)、`st`(`ﬆ`)、`fl`(`ﬂ`)、`ff`(`ﬀ`)などがあるが、9つの語に、この並びは出てこない。
// 語の前は、文字と数字が来ない(`bugfixes` は、閉じない)。`_Fixes #1_` のように、`_` と `*` は前に来てよい。語の後ろも、文字と数字が来ない。
const KEYWORD = String.raw`(?<![\p{L}\p{N}])(?:close[sd]?|(?:fi|\ufb01)x(?:e[sd])?|resolve[sd]?)(?![\p{L}\p{N}])`;

// 語と参照の間。コロンか、横の空白(タブ、垂直タブ、改頁、`\r` だけの改行、Unicode の空白 `Zs`)。コロンの前後に、空白と、強調の記号 `*` `_` `~` があってもよい。`\n` は含めない。
// 改頁は、測ってある。垂直タブと `\r` は、広めに数える。`\r` は、`\n` で分けた行の中に残るので、ここで受ける。
// 空白の並びが、後戻りで長くならないよう、選択肢を分けて書く。
const SEPARATOR = String.raw`[*_~]*(?:[\t\v\f\r\p{Zs}]*:[*_~]*[\t\v\f\r\p{Zs}]*|[\t\v\f\r\p{Zs}]+)`;

// 区切りと参照の間に挟まる、記号。3つまで。記号の後ろに、横の空白が1つ付いてもよい。`Fixes (#5)`、`Fixes **#5**`、`Fixes "#5"`、`Fixes - #5`、`Fixes \#5` を含む。
const BETWEEN = String.raw`(?:[^\s\p{L}\p{N}][\t\v\f\r\p{Zs}]?){0,3}`;

// 語の後ろに続くと、参照になりうるものの始まり。
// `#`、`GH-`、`owner/name#`、URL の始まり、`github.com`、`<`(自動リンクと HTML の `a`)、`[`(Markdown のリンク)、`&`(文字参照)。
const REFERENCE_START = String.raw`#|GH-|[\w.-]{1,100}\/[\w.-]{1,100}#|https?:|www\.|github\.com|<|\[|&`;

// 参照になりうるものが続く語。後ろは先読みにして、語だけを包めるようにする。
const KEYWORD_BEFORE_REFERENCE = new RegExp(
  `${KEYWORD}(?=${SEPARATOR}${BETWEEN}(?:${REFERENCE_START}))`,
  "giu",
);

// HTML の文字参照の始まり。`&#` に数字が続く、`&#x` か `&#X` に16進数が続く(桁数と `;` は問わない)、`&` と名前(英字で始まる 2 から32字)の後ろに `;` が続く。
// 名前は、2つ目の取り込み。
const CHARACTER_REFERENCE =
  /&(?:(?=#(?:\d|[xX][0-9a-fA-F]))|(?=([A-Za-z][A-Za-z0-9]{1,31});))/g;

// 書いたままにする文字参照。語の文字、空白、コロン、`#` を、綴れない。
const PLAIN_CHARACTER_REFERENCES: ReadonlySet<string> = new Set([
  "lt",
  "gt",
  "amp",
  "quot",
  "apos",
]);

// 文字参照の `&` を、`&amp;` にする。書いたままにする5つ(`PLAIN_CHARACTER_REFERENCES`)は、変えない。
// 変えた文は、表示では `&#32;` のように見える文字になり、空白や `#` として読まれない。
// `&amp;` は変えないので、2回通しても、同じ文になる。
function defuseCharacterReferences(line: string): string {
  return line.replaceAll(
    CHARACTER_REFERENCE,
    (ampersand, name: string | undefined) =>
      name !== undefined && PLAIN_CHARACTER_REFERENCES.has(name)
        ? ampersand
        : "&amp;",
  );
}

/**
 * 文の中の、参照が続く閉じる語を、コードの範囲に包んで、閉じる力を外す。
 *
 * まず、HTML の文字参照の `&` を `&amp;` にする(`&lt;` `&gt;` `&amp;` `&quot;` `&apos;` は、そのまま)。
 * 数字の参照(`&#` と数字、`&#x` と16進数)は、桁数と `;` の有無を問わず、広めに変える。名前の参照は、`;` が続くときだけ変える。
 * 文字参照で、語の文字、空白、コロン、`#` を綴って、閉じる語を作らせないため。`AT&Co;` のような、文字参照に見えるだけの文字も、`AT&amp;Co;` になる。
 * 次に、語を `` `Fixes` `` のように包む。語の後ろに、コロン、横の空白、強調の記号が続き、その後に、記号が3つまで挟まって、参照になりうるものの始まりが続くときだけ包む。
 * 始まりは、`#`、`GH-`、`owner/name#`、URL の始まり、`github.com`、`<`、`[`、`&` である。
 * 1つの規則で、`#12`、`owner/name#12`、`GH-12`、URL、`<URL>`、Markdown のリンク、参照式のリンク、HTML の `a`、カンマで並べた参照を、まとめて外せる。
 * 参照の側は変えない。続くものが参照になるかは見分けないので、`fixes [WIP]` のような文も包む。
 * 「this fixes the bug」のように、参照が続かない語は、変えない。
 * 行ごとに行う。語と参照の間に、改行は挟めない。
 * 2回通しても、同じ文になる。包んだ語の後ろには、コロンも空白も続かない。
 *
 * コードの範囲、コードブロック、HTML のコメントの中も、区別せずに包む。
 * コードかどうかを決めるには、Markdown と HTML を読み解く必要がある。読み違えると、閉じる語が残る(リストの中の囲み、複数の行にまたがるコードの範囲、表の行、`\r` だけの改行で、測ってある)。
 * 代わりに、コードの例に閉じる語があると、語の両側に `` ` `` が足されて、表示が崩れる。コードの範囲の中は、`` ``Fixes` #12` `` のように、バッククォートが入れ子になる。
 *
 * 測った結果(2026-12-11、GitHub の非公開のリポジトリで、開いた PR の GraphQL `closingIssuesReferences` を読んだ)。
 * - 本文の次の形は、閉じる
 *   - `Closes #20`、`Fixes: #23`、`Fixes #25, #26`(2つとも)、`fixes GH-29`、`Resolves <URL>` と URL の直書き、`Fixes [text](URL)`、`Fixes [text][r]` と `[r]: URL`、`Fixes <a href="URL">`、`Fixes \#35`(`\` の逃がしは効かない)
 *   - `Fixes&#32;#N`、`Fixes &#35;N`、`Fi&#120;es #N`、`Fixes&colon; #N`(文字参照は、閉じる語の中でも、空白と `#` と語の文字の代わりに効く)
 *   - `Cloſes #N`(U+017F。大文字小文字の比べ方は、Unicode の折りたたみ)、`ﬁxes #N`(U+FB01。完全な折りたたみで、`fi` と同じになる)、`_Fixes #N_`、`Fixes` とタブと `#N`、`Fixes` と改頁(U+000C)と `#N`
 *   - コードの範囲やコードブロックを、見分けそこなう4つの形(リストの中で始めた囲みの後に、字下げの浅い行がある。前の行から開いたままの `` ` ``。表の行の中で対が割れる `` ` ``。`\r` だけの改行を挟んだ、1行に見えるコードの範囲)
 * - 本文の次の形は、閉じない
 *   - 参照をコードの範囲に入れた形(`` Closes `#21` ``)、URL をコードの範囲に入れた形、`**Fixes:** #22`、語と参照の間の改行、コードブロックの中、`Fixes #21 and #22` の `#22`
 *   - 語をコードの範囲に入れた形(`` `Fixes` #22 `` など、どの形でも)
 *   - `<div>Fi&#120es #N</div>`、`<div>Fixes&#32#N</div>`、`<div>Fixes&#0000000032;#N</div>`、`Fi&#120es #N`(`;` のない文字参照)、`日本語Fixes #N`(語の直前の文字)、`Fi<!-- -->xes #N`、カンマで並べた参照を次の行に続けた形(最初の1つだけ結びつく)
 *   - `Fixes&nbsp;#N`、`Fixes **#N**`、`Fixes _#N_`、`Fixes#N`、`Fixes<!-- x --> #N`、`bugfixes #N`、`Fixes (#N)`、`Fixes - #N`、`Fixes "#N"`、`Fixes` と U+2003 と `#N`、`Fixes` と U+3000 と `#N`、`**Fixes** #N`
 *   - 閉じない形のうち、`Fixes **#N**`、`Fixes (#N)`、`Fixes "#N"`、`Fixes - #N`、`**Fixes** #N`、U+2003 と U+3000 は、広めに数えて、包む
 * - PR の題は、開いている間は、閉じる語を読まない(本文が空の PR で、`closes #27` を書いても結びつかない)
 *   - ただし、マージのコミットとスカッシュのコミットの、既定のメッセージには、題が入る。既定のブランチに入ったコミットの閉じる語は、Issue を閉じる(GitHub の文書にある。マージでの動きは、測っていない)
 *   - そのため、題も、本文と同じに包む
 * - 測っていない: マージしたときの動き。ほかのリポジトリの Issue(`owner/name#N`)。全角の文字(`ｆｉｘ` など)
 * - この関数の出力は、25 の入力で測った。どれも結びつかなかった(早い版の10の閉じる形、7つの形、`\Fixes #N`、語の前の開いた `` ` ``、`&#x46;ixes #N`、`Fixes&Tab;#N`、`Fixes&amp;#32;#N`、`Fixes owner/repo#N`、見分けそこなう4つの形)
 * - GitHub は、描いた後の文を、完全な大文字小文字の折りたたみで比べる。測っていない形が、ほかにある恐れがある
 *
 * @param text エージェントが書いた、PR の題か本文。
 * @param keepLines 変えない行。ファクトリーが足した、Issue を閉じる行(`Closes #27`)。行末の `\r` は無視して、行ぜんたいが同じときだけ守る。省くと、守る行はない。
 * @returns 文字参照を無害にして、参照が続く閉じる語を包んだ文。
 */
export function neutraliseClosingKeywords(
  text: string,
  keepLines: readonly string[] = [],
): string {
  return text
    .split("\n")
    .map((line) =>
      keepLines.includes(line.replace(/\r$/, ""))
        ? line
        : defuseCharacterReferences(line).replaceAll(
            KEYWORD_BEFORE_REFERENCE,
            (keyword) => `\`${keyword}\``,
          ),
    )
    .join("\n");
}

// 語と、その後ろの区切り。参照を読むときは、この後ろから始める。
const KEYWORD_WITH_SEPARATOR = new RegExp(`${KEYWORD}${SEPARATOR}`, "giu");

// 参照の URL。Issue か PR。`github.com` の前の `https://` と `www.` は、なくてもよい。1組目が `owner/name`、2組目が番号。
const ISSUE_URL = String.raw`(?:https?:\/\/)?(?:www\.)?github\.com\/([\w.-]{1,100}\/[\w.-]{1,100})\/(?:issues|pull)\/(\d+)`;

// コンマの区切り。語は、カンマで並べた参照の、どの項目にも効く(測ってある)。`and` の後ろには効かない。
const LIST_COMMA = /[ \t]*,[ \t]*/y;

// 参照の書き方ごとの、読み方。`y` は、今の位置から始まるものだけを読む。長さを決めない量指定は、置かない。
const REFERENCE_FORMS = [
  // URL(`<URL>` も)。
  {
    pattern: new RegExp(`<?${ISSUE_URL}(?:[?#][^\\s<>),]{0,2000})?>?`, "iy"),
    kind: "url",
  },
  // Markdown のリンク。文字は何でもよい。
  {
    pattern: new RegExp(
      `\\[[^\\]\\n]{0,2000}\\]\\([ \\t]{0,100}<?${ISSUE_URL}`,
      "iy",
    ),
    kind: "url",
  },
  // HTML の `a`。
  {
    pattern: new RegExp(
      `<a\\s[^>]{0,2000}?href\\s{0,100}=\\s{0,100}["']?${ISSUE_URL}`,
      "iy",
    ),
    kind: "url",
  },
  // 参照式のリンク(`[text][r]`、`[r][]`、`[r]`)。`[r]: URL` の定義を、同じ文から探す。
  {
    pattern: /\[([^\]\n]{0,2000})\](?:\[([^\]\n]{0,2000})\])?/y,
    kind: "label",
  },
  { pattern: /([\w.-]{1,100}\/[\w.-]{1,100})#(\d+)/y, kind: "url" },
  { pattern: /\\?#(\d+)/y, kind: "number" },
  { pattern: /GH-(\d+)/iy, kind: "number" },
] as const;

/** 閉じる語に続く参照。`repository` は、書いてあるとき(`owner/name`)だけ。 */
type ClosingReference = {
  readonly repository: string | undefined;
  readonly number: number;
};

type ReferenceRead = {
  readonly reference: ClosingReference | undefined;
  readonly end: number;
};

// 文の `[label]: URL` の定義を、ラベルを小文字にして集める。
function readDefinitions(text: string): ReadonlyMap<string, ClosingReference> {
  const definitions = new Map<string, ClosingReference>();
  const pattern = new RegExp(
    `^[ \\t]{0,3}\\[([^\\]\\n]{1,2000})\\]:[ \\t]{0,100}<?${ISSUE_URL}`,
    "gim",
  );
  for (const match of text.matchAll(pattern)) {
    const [, label, repository, digits] = match;
    definitions.set(String(label).toLowerCase(), {
      repository: String(repository),
      number: Number(digits),
    });
  }
  return definitions;
}

function toReference(
  repository: string | undefined,
  digits: string | undefined,
): ClosingReference | undefined {
  const number = Number(digits);
  return Number.isSafeInteger(number) && number > 0
    ? { repository, number }
    : undefined;
}

// `position` から、参照を1つ読む。参照でなければ undefined。
// 番号が大きすぎるなど、Issue にならない参照は、`reference` が undefined で、読んだ長さだけを返す。
function readReference(
  text: string,
  position: number,
  definitions: ReadonlyMap<string, ClosingReference>,
): ReferenceRead | undefined {
  for (const form of REFERENCE_FORMS) {
    form.pattern.lastIndex = position;
    const match = form.pattern.exec(text);
    if (match === null) continue;
    const end = position + match[0].length;
    if (form.kind === "number") {
      return { reference: toReference(undefined, match[1]), end };
    }
    if (form.kind === "url") {
      // `owner/name#<番号>` と URL の形は、どちらも、1組目が `owner/name`、2組目が番号。
      return { reference: toReference(match[1], match[2]), end };
    }
    // 参照式のリンク。2組目があれば、それがラベル。なければ、1組目がラベル。
    const label = String(match[2] || match[1]);
    const defined = definitions.get(label.toLowerCase());
    if (defined === undefined) continue;
    return { reference: defined, end };
  }
  return undefined;
}

// 文の、閉じる語に続く参照を、出てきた順に読む。
// 語の後ろの参照と、カンマで続く参照を、すべて読む。`and` の後ろは読まない。
function closingReferences(text: string): ClosingReference[] {
  const definitions = readDefinitions(text);
  const found: ClosingReference[] = [];
  const keyword = new RegExp(KEYWORD_WITH_SEPARATOR.source, "giu");
  for (;;) {
    const match = keyword.exec(text);
    if (match === null) break;
    let item = readReference(text, keyword.lastIndex, definitions);
    while (item !== undefined) {
      if (item.reference !== undefined) found.push(item.reference);
      keyword.lastIndex = Math.max(keyword.lastIndex, item.end);
      LIST_COMMA.lastIndex = item.end;
      const comma = LIST_COMMA.exec(text);
      item =
        comma === null
          ? undefined
          : readReference(text, item.end + comma[0].length, definitions);
    }
  }
  return found;
}

/** 読む長さの上限。1つのメッセージ(文字数)。 */
export const MESSAGE_READ_LIMIT = 64 * 1024;

/** 読む長さの上限。PR のすべてのメッセージの合計(文字数)。 */
export const TOTAL_READ_LIMIT = 512 * 1024;

/**
 * コミットのメッセージから読んだ、閉じる語に続く参照。
 *
 * - `references`: 参照の表記。出てきた順
 * - `unread`: 長すぎて、最後まで読めなかったコミットの SHA
 */
export type CommitClosingRead = {
  readonly references: readonly string[];
  readonly unread: readonly string[];
};

/**
 * コミットのメッセージの、閉じる語に続く参照を、人が読む表記で並べる。
 *
 * 読む参照は、次のとおりである。測っていないので、コミットのメッセージは、GitHub の文書にある形に、広めに合わせる。
 * - `#<番号>`、`\#<番号>`、`<owner>/<name>#<番号>`、`GH-<番号>`
 * - `github.com` の Issue と PR の URL(`<URL>` も)。`https://` と `www.` はなくてもよい
 * - Markdown のリンク(`[text](URL)`)、参照式のリンク(`[text][r]` と、同じメッセージの `[r]: URL`)、HTML の `a`(`<a href="URL">`)
 * - 語に続く参照の後ろに、カンマで続く参照は、すべて読む(`Fixes #1, #2` は、2つとも)。`and` の後ろは、最初の1つだけを読む
 * 語の大文字小文字の比べ方と、前後の決まりと、区切りは、PR の本文の語と同じである(`neutraliseClosingKeywords`)。語と参照の間の記号と、文字参照は、読まない。
 *
 * 読む長さに上限がある。1つのメッセージは先頭の `MESSAGE_READ_LIMIT` 文字まで、PR のメッセージの合計は `TOTAL_READ_LIMIT` 文字までを読む。
 * 超えたコミットは、`unread` に SHA を並べる。超えた分は読まない。
 * 参照を読む量指定は、どれも長さを決めてある。
 *
 * 同じ参照は1つにする(リポジトリの名前は大文字と小文字を区別しない)。出てきた順に並べる。
 * 同じリポジトリの Issue は `#<番号>`、ほかのリポジトリの Issue と URL は `<owner>/<name>#<番号>` と書く。
 * ファクトリーが閉じる Issue(`closedByFactory`)は、閉じるのが決まりなので、並べない。
 * Issue かどうかは見分けない。PR の番号も、語に続けば並べる。
 *
 * @param commits 範囲のコミット。
 * @param closedByFactory ファクトリーが PR の本文で閉じる Issue(`factoryClosedIssue`)。ないときは undefined。
 * @returns 参照の表記と、最後まで読めなかったコミット。閉じる語がなければ、どちらも空。
 */
export function commitClosingReferences(
  commits: readonly { readonly sha: string; readonly message: string }[],
  closedByFactory: ClosedIssue | undefined,
): CommitClosingRead {
  const seen = new Set<string>();
  const references: string[] = [];
  const unread: string[] = [];
  let budget = TOTAL_READ_LIMIT;
  for (const { sha, message } of commits) {
    const readable = message.slice(0, Math.min(MESSAGE_READ_LIMIT, budget));
    budget -= readable.length;
    if (readable.length < message.length) unread.push(sha);
    for (const { repository, number } of closingReferences(readable)) {
      if (
        closedByFactory !== undefined &&
        number === closedByFactory.number &&
        (repository === undefined ||
          repository.toLowerCase() === closedByFactory.repository.toLowerCase())
      ) {
        continue;
      }
      const label = `${repository ?? ""}#${number}`;
      const key = label.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      references.push(label);
    }
  }
  return { references, unread };
}

/**
 * ファクトリーが、PR の本文で閉じる Issue を決める。
 *
 * PR のリポジトリが、Issue のリポジトリと同じときだけ、閉じる。
 * 同じかは、GitHub のリポジトリの ID で見分ける(`isSameRepository`)。どちらかが ID を持たなければ、大文字と小文字を区別せずに名前で見分ける。
 * 違うリポジトリの Issue は閉じない。閉じる行を書くと、そのリポジトリの名前が PR の本文に載り、改名や名前の再利用で、別のリポジトリを指すことがあるため。
 * 番号は、正の整数のときだけ使う。
 *
 * @param issue 作業項目の元の Issue。
 * @param pullRequest PR を作るリポジトリ。名前と、登録した GitHub の ID(なければ null)。
 * @returns 閉じる Issue。閉じないときは undefined。
 */
export function factoryClosedIssue(
  issue: ClosedIssue,
  pullRequest: RepositoryOwner,
): ClosedIssue | undefined {
  if (!Number.isSafeInteger(issue.number) || issue.number <= 0) {
    return undefined;
  }
  return isSameRepository(pullRequest, {
    githubId: issue.repositoryId,
    fullName: issue.repository,
  })
    ? issue
    : undefined;
}

/**
 * PR の本文の後に足す、Issue を閉じる行を決める。
 *
 * 閉じるのは、`factoryClosedIssue` が決めた Issue だけで、`Closes #<番号>` を足す。
 * 本文は、足す前に `neutraliseClosingKeywords` を通す。エージェントが書いた閉じる語は残らないので、この行が、閉じる参照のただ1つになる。
 * 行を足す場所は、ファクトリーの記録の前である。記録の書き換え(`withRecord`)が、記録の前の文を残すため、行が1つのまま保たれる。
 * 閉じないとき(`closes` が false)は、閉じる語の代わりに、参照する行(`Refs #<番号>`)を足す。頼まれた部分を入れなかった PR が、Issue を閉じないため(`closesIssue`)。
 *
 * @param issue 閉じる Issue。
 * @param pullRequest PR を作るリポジトリ。名前と、登録した GitHub の ID(なければ null)。
 * @param closes Issue を閉じるか。省くと閉じる。
 * @returns 足す文の並び。足さないときは空。
 */
export function closingSections(
  issue: ClosedIssue,
  pullRequest: RepositoryOwner,
  closes = true,
): string[] {
  const closed = factoryClosedIssue(issue, pullRequest);
  if (closed === undefined) return [];
  return [`${closes ? "Closes" : "Refs"} #${closed.number}`];
}
