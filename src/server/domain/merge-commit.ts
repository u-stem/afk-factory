// ブランチの名前の、受ける形。英数字で始まり、英数字と `.` `_` `/` `-` だけを使う。
// オプションとも、参照の式とも、読み違えない形に絞る。ファクトリーが付ける名前は、この形に収まる。
const BRANCH_NAME = /^[A-Za-z0-9][A-Za-z0-9._/-]*$/;

// コミットのオブジェクトの、作者かコミッターのヘッダーの形。`<種別> <名前> <<メールアドレス>> <時刻> <時差>`。
const IDENT_HEADER = /^(?:author|committer) .* <[^<>]*> \d+ [+-]\d{4}$/;

/**
 * ブランチの名前が、git の引数と、コミットの題に書ける形か。
 *
 * 衝突の解消が push する、きれいなマージのコミットの題は、`Merge branch '<既定のブランチ>' into <ブランチ>` の形である。
 * 名前は、引数にも題にも入るので、決まった形のものだけを受ける。作業の worktree を作るときも、同じ形だけを受ける。
 *
 * @param name ブランチの名前。
 * @returns 受ける形なら true。
 */
export function isSafeBranchName(name: string): boolean {
  return BRANCH_NAME.test(name);
}

/**
 * コミットの生のオブジェクトから、作者とコミッターの名前と、メールアドレスの `@` の前と後を取り出す。
 *
 * 値は、メモリの上の値ではなく、push するオブジェクトのヘッダーから読む。走査するものを、push するものと同じにするため。
 * 秘密の値のルールには、前後の区切りを要るものがある。メールアドレスの中の値は、オブジェクトの全体を走査しても見つからない。
 * 取り出した値を1行ずつ走査にかけると、区切りに囲まれずに見つかる。
 * メールアドレスは、最後の `@` で分ける。`@` がなければ、全体を `@` の前とする。
 *
 * @param object コミットの生のオブジェクト(`git cat-file commit` の出力)。
 * @returns 作者、コミッターの順に、名前、`@` の前、`@` の後を並べた行。空の行と、重なった行は含まない。ヘッダーを、作者とコミッターに1つずつ読めなければ undefined。
 */
export function mergeIdentityLines(
  object: string,
): readonly string[] | undefined {
  // ヘッダーは、最初の空の行までである。その後ろは題と本文なので読まない。
  const all = object.split("\n");
  const end = all.indexOf("");
  const headers = end < 0 ? all : all.slice(0, end);
  const lines = new Set<string>();
  for (const kind of ["author ", "committer "]) {
    const own = headers.filter((header) => header.startsWith(kind));
    const header = own.join("");
    if (own.length !== 1 || !IDENT_HEADER.test(header)) return undefined;
    // 形を確かめたので、メールアドレスは、最後の ` <` と、最後の `> ` の間にある(中に `<` と `>` は入らない)。
    const open = header.lastIndexOf(" <");
    const name = header.slice(kind.length, open);
    const email = header.slice(open + 2, header.lastIndexOf("> "));
    const at = email.lastIndexOf("@");
    const parts =
      at < 0 ? [name, email] : [name, email.slice(0, at), email.slice(at + 1)];
    for (const part of parts) {
      if (part !== "") lines.add(part);
    }
  }
  return [...lines];
}
