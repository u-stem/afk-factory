// テストを飛ばす、または絞る修飾。bun test、Vitest、Jest の書き方だけを見る。
// `test`、`it`、`describe` から続く名前の並びの最後に付いたものを当てる(`test.concurrent.skip(` など)。
// `if` と `runIf` は、条件で動かすかを決めるので、飛ばせる。
// 直前が単語の文字、`$`、`.` のときは当てない。`bit.only` のような別の名前を拾わないため。
const MODIFIERS = "skip|only|todo|skipIf|todoIf|if|runIf|failing|fails";
const MODIFIER_CHAIN = new RegExp(
  `(?<![\\w$.])(?:test|it|describe)(?:\\.\\w+)*\\.(?:${MODIFIERS})(?![\\w$])`,
);

// 修飾の呼び出しだけが、次の行に続く書き方。`test\n  .skip("a", ...)` の2行目を当てる。
const CONTINUED_MODIFIER = new RegExp(`^\\s*\\.(?:${MODIFIERS})\\s*\\(`);

// 先頭に `x` を付けた、Jest の飛ばす書き方。`xit(`、`xit.each(...)`、`xit\`...\`` を当てる。
// `exit(` や `player.xit(` は当てない。
const X_PREFIX = /(?<![\w$.])x(?:it|test|describe)\s*[(.`]/;

// 先頭に `f` を付けた、Jest の絞る書き方。呼び出しか `.each` だけを当てる。
// `benefit(` や `curve.fit(` や `const fit = 1` は当てない。
const F_PREFIX = /(?<![\w$.])f(?:it|test|describe)\s*(?:\(|\.each\b)/;

/**
 * 1行が、テストを飛ばす書き方か答える。
 *
 * 行の中身を読むだけで、コメントや文字列の中かは区別しない。知らせるだけの印に使うので、拾いすぎる側に倒す。
 * 当てるのは、次のものである。
 * - `test`、`it`、`describe` に付けた `.skip`、`.only`、`.todo`、`.skipIf`、`.todoIf`、`.if`、`.runIf`、`.failing`、`.fails`
 * - `xit`、`xtest`、`xdescribe` の呼び出しと `.each`
 * - `fit`、`ftest`、`fdescribe` の呼び出しと `.each`
 * - 修飾の呼び出しが、次の行から始まる書き方(`  .skip("a", ...)`)
 *
 * @param line ファイルの1行。
 */
export function hasSkipMarker(line: string): boolean {
  return (
    MODIFIER_CHAIN.test(line) ||
    CONTINUED_MODIFIER.test(line) ||
    X_PREFIX.test(line) ||
    F_PREFIX.test(line)
  );
}

// 行の比べ方。字下げと行末の空白は無視する。字下げだけを変えた行を、足した行にしないため。
function normalised(line: string): string {
  return line.trim();
}

// 改行は LF と CRLF のどちらも受ける。
function linesOf(text: string): string[] {
  return text.split(/\r?\n/);
}

/**
 * 変更が、テストを飛ばす書き方の行を足したか答える。
 *
 * 足した行は、変更の後にあって、前にない行である。同じ行は、前にある数だけ、足していないものとして数える。
 * 消した行と、動かしただけの行は、足したことにしない。
 *
 * @param before 変更の前の中身。ファイルを足したときは null。
 * @param after 変更の後の中身。
 */
export function addsSkipMarker(before: string | null, after: string): boolean {
  const remaining = new Map<string, number>();
  for (const line of before === null ? [] : linesOf(before)) {
    const key = normalised(line);
    remaining.set(key, (remaining.get(key) ?? 0) + 1);
  }
  return linesOf(after).some((line) => {
    const key = normalised(line);
    const left = remaining.get(key) ?? 0;
    if (left > 0) {
      remaining.set(key, left - 1);
      return false;
    }
    return hasSkipMarker(line);
  });
}

// bun test、Vitest、Jest が読む、JavaScript と TypeScript のファイルの拡張子。
const SCRIPT_FILE = /\.[cm]?[jt]sx?$/;

/**
 * パスが、飛ばす書き方を探す対象のファイルか答える。
 *
 * 見るのは、bun test、Vitest、Jest の書き方なので、JavaScript と TypeScript のファイルだけである。
 * スナップショット(`a.test.ts.snap`)や Markdown は、テストのファイルの形でも読まない。
 *
 * @param path リポジトリ直下からのパス。
 */
export function canHoldSkipMarker(path: string): boolean {
  return SCRIPT_FILE.test(path);
}
