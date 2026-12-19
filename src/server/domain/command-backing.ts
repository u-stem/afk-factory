// 本文に書いたコマンドが、記録のどれかに裏づけられているかを、ゆるく比べる。
// 比べるのは、コマンドの語である。引用符、空白、フラグ、`bun run x` と `bunx x` の違い、
// `cd … &&` や環境変数の指定、パス、リダイレクトの違いは、同じとみなす。
// ゆるく比べるのは、裏づけがあるのに、ないと知らせる誤りを、減らすためである。
// 見逃しは、ここでは減らさない。

// 語の並び。フラグは含まない。
type Words = readonly string[];

// 実行のたびに付く前置き。コマンドの語に数えない。
const WRAPPERS = new Set(["time", "sudo", "env", "exec", "command", "nohup"]);

// コマンドを呼ぶ道具。語に数えず、後ろの `run` `x` などと一緒に除く。
const LAUNCHERS = new Set([
  "bun",
  "bunx",
  "npm",
  "npx",
  "pnpm",
  "pnpx",
  "yarn",
]);

// 道具の後ろの、副コマンドの前置き。
const LAUNCH_VERBS = new Set(["run", "x", "exec", "dlx"]);

// 次の語を値に取るフラグ。どこで動かすかを指すだけなので、値も語に数えない。
const VALUE_FLAGS = new Set([
  "--cwd",
  "--prefix",
  "--directory",
  "--filter",
  "-c",
]);

// 動かした場所を変えるだけで、コマンドとして数えない文。
const IGNORED_COMMANDS = new Set(["cd", "pushd", "popd", "export"]);

// コマンドの区切り。`&&` `||` `;` `|` と、改行と、括り。
const SEPARATORS = /&&|\|\||[;|\n()]/;

// 文の先頭の、環境変数の指定。小文字にした後の形である。
const ENV_ASSIGNMENT = /^[a-z_][a-z0-9_]*=/;

// 引用符とバッククォートは、取り除く。
const QUOTES = /["'`]/g;

// リダイレクト。`2>&1`、`> file`、`>> file`、`< file`。
const FD_REDIRECT = /\d*>&\d+/g;
const FILE_REDIRECT = /\d*>>?\s*[^\s&|;<>]+/g;
const INPUT_REDIRECT = /<\s*[^\s&|;<>]+/g;

// パスの最後の部分。
function basename(token: string): string {
  return token.slice(token.lastIndexOf("/") + 1);
}

// 1つの文(区切りの間)の語。コマンドの語がなければ空。
// 配列の位置の値は、`slice` で取る。位置が範囲の外になる分岐を、持たないためである。
function wordsOf(segment: string): Words {
  const tokens = segment
    .split(/\s+/)
    .filter((token) => token !== "" && token !== "&");
  const start = tokens.findIndex(
    (token) => !ENV_ASSIGNMENT.test(token) && !WRAPPERS.has(token),
  );
  if (start === -1) return [];
  // コマンド名は、パスの最後の部分にする。`./node_modules/.bin/tsc` と `tsc` を同じにするため。
  const name = basename(tokens.slice(start, start + 1).join(""));
  if (IGNORED_COMMANDS.has(name)) return [];
  const launched = LAUNCHERS.has(name);
  const words: string[] = launched ? [] : [name];
  // 道具の直後の `run` `x` は、語に数えない。
  let verbs = launched;
  let skipValue = false;
  for (const token of tokens.slice(start + 1)) {
    if (skipValue) {
      skipValue = false;
      continue;
    }
    if (token.startsWith("-")) {
      skipValue = VALUE_FLAGS.has(token);
      continue;
    }
    if (verbs && LAUNCH_VERBS.has(token)) continue;
    verbs = false;
    words.push(token);
  }
  // 道具の後の最初の語は、コマンド名なので、パスの最後の部分にする。
  return launched
    ? words.map((word, index) => (index === 0 ? basename(word) : word))
    : words;
}

// 文を、区切りごとの語の並びにする。語のない文は除く。
function segmentsOf(text: string): readonly Words[] {
  return text
    .toLowerCase()
    .replaceAll(QUOTES, "")
    .replaceAll(FD_REDIRECT, " ")
    .replaceAll(FILE_REDIRECT, " ")
    .replaceAll(INPUT_REDIRECT, " ")
    .split(SEPARATORS)
    .map(wordsOf)
    .filter((words) => words.length > 0);
}

// 語が同じか。先頭の `./` は除き、一方がもう一方の後ろの部分(`/` の後ろから)でも同じとみなす。
function sameWord(a: string, b: string): boolean {
  const left = a.replace(/^\.\//, "");
  const right = b.replace(/^\.\//, "");
  return (
    left === right || left.endsWith(`/${right}`) || right.endsWith(`/${left}`)
  );
}

// 2つの語の並びが、同じ長さで、語ごとに同じか。
function sameWords(a: Words, b: Words): boolean {
  return (
    a.length === b.length &&
    a.every((word, index) =>
      b.slice(index, index + 1).some((other) => sameWord(word, other)),
    )
  );
}

// `needle` が `haystack` の中に、続けて現れるか。
function contains(haystack: Words, needle: Words): boolean {
  for (let start = 0; start + needle.length <= haystack.length; start += 1) {
    if (sameWords(needle, haystack.slice(start, start + needle.length))) {
      return true;
    }
  }
  return false;
}

// `prefix` が `words` の先頭に、続けて現れるか。
function startsWith(words: Words, prefix: Words): boolean {
  return (
    prefix.length <= words.length &&
    sameWords(prefix, words.slice(0, prefix.length))
  );
}

// 記録の1つの文が、本文の1つの文を裏づけるか。
// 本文の語が記録に含まれるか、記録の語が本文の先頭に含まれるかである。
// 後者は、本文のほうが、同じコマンドに引数を足して書いたときである。
function backs(recorded: Words, written: Words): boolean {
  return contains(recorded, written) || startsWith(written, recorded);
}

/**
 * 記録の文を元に、本文に書いたコマンドが、記録に裏づけられているかを答える関数を作る。
 *
 * 記録の文は、検証の名前、検証と準備のコマンド、エージェントが動かしたコマンドである。
 * 本文のコマンドと記録の文は、ともに、区切り(`&&` `||` `;` `|` など)ごとの文に分けて、語を比べる。
 * 語に数えないものは、次のとおりである。
 * - 引用符と、フラグと、リダイレクト
 * - `cd` と環境変数の指定と、`sudo` のような前置き
 * - `bun` `bunx` `npm` `npx` `pnpm` `yarn` と、その後ろの `run` `x` `exec` `dlx`
 * 本文の文のどれか1つが、記録のどれかの文に裏づけられれば、裏づけられているとする。
 * 本文のコマンドから語が1つも残らないときは、判断できないので、裏づけられているとする。
 *
 * @param recorded 記録の文。
 * @returns 本文のコマンドを受け取り、裏づけられていれば true を返す関数。
 */
export function backedByRecord(
  recorded: readonly string[],
): (command: string) => boolean {
  const known = recorded.flatMap(segmentsOf);
  return (command) => {
    const written = segmentsOf(command);
    return (
      written.length === 0 ||
      written.some((words) => known.some((entry) => backs(entry, words)))
    );
  };
}
