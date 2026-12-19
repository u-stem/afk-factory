// 本文に書いたコマンドが、記録のどれかに裏づけられているかを、ゆるく比べる。
// 比べるのは、コマンドの語である。引用符、空白、フラグ、`bun run x` と `bunx x` の違い、
// `cd … &&` や環境変数の指定、パス、リダイレクトの違いは、同じとみなす。
// ゆるく比べるのは、裏づけがあるのに、ないと知らせる誤りを、減らすためである。
// 見逃しは、ここでは減らさない。
// コマンドの文は、エージェントが書いた信頼しない文で、長さも決まっていない。
// そのため、文は先頭から一定の長さ(`TEXT_MAX_LENGTH`)までしか読まず、1文字ずつ1回だけ読む(正規表現で文の中を探し直さない)。

// 語の並び。フラグは含まない。
type Words = readonly string[];

// 区切りの間の1つの文。`from` と `to` は、元の文の中の範囲。`piped` は、前の文のパイプの出力を受ける文か。
type Segment = {
  readonly words: Words;
  readonly from: number;
  readonly to: number;
  readonly piped: boolean;
};

/** 1つの文から読む長さの上限(文字数)。これより後ろは読まない。 */
const TEXT_MAX_LENGTH = 10_000;

// 実行のたびに付く前置きと、シェルの制御の語(`do` `then` `if` など)。コマンドの語に数えない。
const WRAPPERS = new Set([
  "time",
  "sudo",
  "env",
  "exec",
  "command",
  "nohup",
  "do",
  "then",
  "else",
  "elif",
  "if",
  "while",
  "until",
]);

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

// 動かした場所を変えるだけか、何も動かさないので、コマンドとして数えない文。
const IGNORED_COMMANDS = new Set([
  "cd",
  "pushd",
  "popd",
  "export",
  "echo",
  "true",
  "false",
  "pwd",
]);

// 文字列をコマンドとして読む、シェル。`bash -c '…'` の中の文も、コマンドとして読む。
// `for x in "a b"; do …` の `in` の後ろの語も、コマンドとして読む。
const SHELLS = new Set(["sh", "bash", "zsh", "dash"]);

// シェルの `-c` を含むフラグ。`-c`、`-lc`、`-ec` など。
const SHELL_C_FLAG = /^-[a-z]*c$/;

// シェルの `-c` の中の文を、読み進める深さの上限。
const SHELL_DEPTH_MAX = 2;

// 文の先頭の、環境変数の指定。小文字にした後の形である。
const ENV_ASSIGNMENT = /^[a-z_][a-z0-9_]*=/;

const WHITESPACE = /\s/;
const DIGITS = /^\d+$/;
// リダイレクトの対象の語を終える文字。
const TARGET_END = /[\s;|&()<>]/;
const REDIRECT_MARKS = "<>&";

// パスの最後の部分。
function basename(token: string): string {
  return token.slice(token.lastIndexOf("/") + 1);
}

// 区切りの間の、語に分ける前の文。
type RawSegment = {
  readonly tokens: readonly string[];
  readonly from: number;
  readonly to: number;
  readonly piped: boolean;
};

// 文を、区切りごとの、引用符を外した語の並びにする。1文字ずつ1回だけ読む。
// 区切りは、`&&` `||` `;` `|` `&` と改行と括りで、引用符の中では区切りにしない。
// 引用符の中の文は、空白を含んでも1つの語になる。引数の中の語を、コマンドの語と取り違えないため。
// リダイレクト(`2>&1`、`> file`、`>> file`、`< file`)は、対象の語まで読み飛ばす。
function splitSegments(text: string): readonly RawSegment[] {
  const segments: RawSegment[] = [];
  let tokens: string[] = [];
  let token = "";
  let inToken = false;
  let quote = "";
  let from = -1;
  let piped = false;
  const endToken = (): void => {
    if (inToken) tokens.push(token);
    token = "";
    inToken = false;
  };
  const endSegment = (at: number, nextPiped: boolean): void => {
    endToken();
    if (tokens.length > 0) segments.push({ tokens, from, to: at, piped });
    tokens = [];
    from = -1;
    piped = nextPiped;
  };
  const begin = (at: number): void => {
    if (from === -1) from = at;
    inToken = true;
  };
  let at = 0;
  while (at < text.length) {
    const ch = text.charAt(at);
    const next = text.charAt(at + 1);
    if (quote !== "") {
      if (ch === quote) {
        quote = "";
      } else if (ch === "\\" && quote === '"') {
        token += next;
        at += 1;
      } else {
        token += ch;
      }
      at += 1;
    } else if (ch === "'" || ch === '"' || ch === "`") {
      quote = ch;
      begin(at);
      at += 1;
    } else if (ch === "\\") {
      token += next;
      begin(at);
      at += 2;
    } else if (ch === "\n" || ch === ";" || ch === "(" || ch === ")") {
      endSegment(at, false);
      at += 1;
    } else if (WHITESPACE.test(ch)) {
      endToken();
      at += 1;
    } else if (ch === "&" || ch === "|") {
      const doubled = next === ch;
      endSegment(at, ch === "|" && !doubled);
      at += doubled ? 2 : 1;
    } else if (ch === ">" || ch === "<") {
      // 前の語が数字だけなら、リダイレクトの番号(`2>`)なので、語に数えない。
      if (inToken && DIGITS.test(token)) {
        token = "";
        inToken = false;
      } else {
        endToken();
      }
      at += 1;
      while (at < text.length && REDIRECT_MARKS.includes(text.charAt(at))) {
        at += 1;
      }
      while (
        at < text.length &&
        WHITESPACE.test(text.charAt(at)) &&
        text.charAt(at) !== "\n"
      ) {
        at += 1;
      }
      while (at < text.length && !TARGET_END.test(text.charAt(at))) at += 1;
    } else {
      token += ch;
      begin(at);
      at += 1;
    }
  }
  endSegment(text.length, false);
  return segments;
}

// 1つの文の語。コマンドの語がなければ空。
// 配列の位置の値は、`slice` で取る。位置が範囲の外になる分岐を、持たないためである。
function wordsOf(tokens: readonly string[]): Words {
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

// 文の中に書いてある、コマンドとして読む文字列。なければ空。
// - シェルの `-c` に渡した文(`bash -c '…'`)
// - `for x in "a b" "c d"; do …` の `in` の後ろの語。変数にして、後で動かす文である
function embeddedScripts(tokens: readonly string[]): readonly string[] {
  const lowered = tokens.map((token) => token.toLowerCase());
  const start = lowered.findIndex(
    (token) => !ENV_ASSIGNMENT.test(token) && !WRAPPERS.has(token),
  );
  const name = basename(lowered.slice(start, start + 1).join(""));
  if (start === -1) return [];
  if (name === "for") {
    const after = lowered.indexOf("in", start);
    return after === -1 ? [] : tokens.slice(after + 1);
  }
  if (!SHELLS.has(name)) return [];
  const flag = lowered.findIndex(
    (token, index) => index > start && SHELL_C_FLAG.test(token),
  );
  return flag === -1 ? [] : tokens.slice(flag + 1, flag + 2);
}

// 文を、区切りごとの文にする。語のない文は除く。
// 全体を小文字にせず、語だけを小文字にする。範囲(`from` と `to`)を、元の文のままにするため。
function segmentsOf(text: string, depth = 0): readonly Segment[] {
  return splitSegments(text.slice(0, TEXT_MAX_LENGTH)).flatMap(
    (raw): readonly Segment[] => {
      const scripts =
        depth < SHELL_DEPTH_MAX ? embeddedScripts(raw.tokens) : [];
      if (scripts.length > 0) {
        // 文字列の中の文は、外の文の範囲と、パイプの印を、自分のものにする。
        return scripts
          .flatMap((script) => segmentsOf(script, depth + 1))
          .map((inner) => ({
            ...inner,
            from: raw.from,
            to: raw.to,
            piped: raw.piped,
          }));
      }
      const words = wordsOf(raw.tokens.map((token) => token.toLowerCase()));
      return words.length === 0 ? [] : [{ ...raw, words }];
    },
  );
}

// 語が同じか。先頭の `./` は除き、一方がもう一方の後ろの部分(`/` の後ろから)でも同じとみなす。
function sameWord(a: string, b: string): boolean {
  const left = a.replace(/^\.\//, "");
  const right = b.replace(/^\.\//, "");
  return (
    left === right || left.endsWith(`/${right}`) || right.endsWith(`/${left}`)
  );
}

// `prefix` が `words` の先頭に、語ごとに同じで、続けて現れるか。
function startsWith(words: Words, prefix: Words): boolean {
  return (
    prefix.length <= words.length &&
    words
      .slice(0, prefix.length)
      .every((word, index) =>
        prefix.slice(index, index + 1).some((other) => sameWord(word, other)),
      )
  );
}

// 記録の1つの文が、本文の1つの文を裏づけるか。
// コマンドの位置(先頭)から、一方がもう一方の先頭に当たるときである。
// 記録のほうが長いのは、記録が引数を足したとき。本文のほうが長いのは、本文が同じコマンドに引数を足して書いたときである。
// 文の途中や、引数の中に、同じ語があっても、裏づけとしない。
function backs(recorded: Words, written: Words): boolean {
  return startsWith(recorded, written) || startsWith(written, recorded);
}

/**
 * 記録の文を元に、本文のコマンドのうち、記録に裏づけられていない部分を答える関数を作る。
 *
 * 記録の文は、検証の名前、検証と準備のコマンド、エージェントが動かしたコマンドである。
 * 本文のコマンドと記録の文は、ともに、区切り(`&&` `||` `;` `|` `&` と改行)ごとの文に分けて、先頭の語から比べる。
 * 引用符の中は区切りにせず、1つの語にする。`bash -c '…'` の中の文と、`for x in "a b"` の `in` の後ろの語は、コマンドとして読む。
 * 語に数えないものは、次のとおりである。
 * - 引用符と、フラグと、リダイレクト
 * - `cd` と環境変数の指定と、`sudo` のような前置き
 * - `bun` `bunx` `npm` `npx` `pnpm` `yarn` と、その後ろの `run` `x` `exec` `dlx`
 * 本文の文のうち、すべてが裏づけられなければならない。ただし、次の文は数えない。
 * - パイプの後ろの文(`| tail` など。前の文の出力を読むだけである)
 * - `cd` と `echo` など、何も動かさない文
 * - 語が1つも残らない文(判断できないので、裏づけられているとする)
 * 1つの文は、先頭から10,000文字までを読む。
 *
 * @param recorded 記録の文。
 * @returns 本文のコマンドを受け取り、裏づけられていない部分(元の文の範囲、空白を除く)を、現れた順に返す関数。同じ部分は1つにする。すべて裏づけられていれば空。
 */
export function unbackedParts(
  recorded: readonly string[],
): (command: string) => readonly string[] {
  const known = recorded.flatMap((text) =>
    segmentsOf(text).map((segment) => segment.words),
  );
  return (command) => {
    const text = command.slice(0, TEXT_MAX_LENGTH);
    const parts = segmentsOf(text)
      .filter(
        (segment) =>
          !segment.piped && !known.some((entry) => backs(entry, segment.words)),
      )
      .map((segment) => text.slice(segment.from, segment.to).trim());
    return [...new Set(parts)];
  };
}
