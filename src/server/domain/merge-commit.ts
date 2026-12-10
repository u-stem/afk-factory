// ブランチの名前の、受ける形。英数字で始まり、英数字と `.` `_` `/` `-` だけを使う。
// オプションとも、参照の式とも、読み違えない形に絞る。ファクトリーが付ける名前は、この形に収まる。
const BRANCH_NAME = /^[A-Za-z0-9][A-Za-z0-9._/-]*$/;

// 作者の名前の長さの上限(文字数)。
const NAME_MAX_LENGTH = 100;

// メールアドレスの、受ける形。`@` の前後に、記号の少ない文字だけを置く。
const EMAIL = /^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+$/;

// 名前に受けない文字。
// - 制御文字(改行を含む)
// - 書式文字(右から左への上書き、幅のない文字、BOM など。見た目だけを変える)
// - 行と段落の区切り(U+2028 と U+2029)
// - コミットの作者の行を区切る `<` と `>`
const NAME_FORBIDDEN = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}<>]/u;

// git が名前の前後から取り除く文字(空白、`,` `:` `;` `"` `'` `\`)と、`.`。
// 名前がこれだけだと、git は空の名前として commit-tree を断る。
// 手元の git(2.56)は `.` を取り除かないが、古い版は取り除くので、同じく受けない。
const NAME_ONLY_CRUD = /^[\s.,:;"'\\]+$/;

// メールアドレスの長さの上限。
const EMAIL_MAX_LENGTH = 254;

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

/** きれいなマージのコミットの、作者とコミッターの名前とメールアドレス。 */
export type MergeIdentity = {
  readonly name: string;
  readonly email: string;
};

/**
 * 利用者の git の名前とメールアドレスを、きれいなマージのコミットに書ける形にそろえる。
 *
 * 値は、利用者の設定から読むが、エージェントも設定のファイルに書ける。
 * そのため、制御文字、書式文字、行と段落の区切り、`<`、`>`、長すぎる値は受けない。
 * 記号と空白だけの名前(git が空にする名前)と、メールアドレスの形でない値も受けない。
 * メールアドレスは、記号の少ない ASCII の形だけを受けるので、見えない文字は入らない。
 * ここで通した値も、コミットのオブジェクトの走査にかける(push の前)。
 *
 * @param name `user.name` の値。
 * @param email `user.email` の値。
 * @returns 前後の空白を除いた名前とメールアドレス。どちらかが空か、受けない値なら undefined。
 */
export function parseMergeIdentity(
  name: string,
  email: string,
): MergeIdentity | undefined {
  const trimmedName = name.trim();
  const trimmedEmail = email.trim();
  if (
    trimmedName === "" ||
    trimmedName.length > NAME_MAX_LENGTH ||
    NAME_FORBIDDEN.test(trimmedName) ||
    NAME_ONLY_CRUD.test(trimmedName)
  ) {
    return undefined;
  }
  if (trimmedEmail.length > EMAIL_MAX_LENGTH || !EMAIL.test(trimmedEmail)) {
    return undefined;
  }
  return { name: trimmedName, email: trimmedEmail };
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
