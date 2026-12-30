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

/** コミットの作者とコミッターに書く、名前とメールアドレス。 */
export type GitIdentity = {
  readonly name: string;
  readonly email: string;
};

/**
 * 利用者の git の名前とメールアドレスを、コミットに書ける形にそろえる。
 *
 * 使うのは、衝突の解消のマージのコミットと、拡張リポジトリのテンプレートのコミットである。
 *
 * 値は、利用者の設定から読むが、エージェントも設定のファイルに書ける。
 * そのため、制御文字、書式文字、行と段落の区切り、`<`、`>`、長すぎる値は受けない。
 * 記号と空白だけの名前(git が空にする名前)と、メールアドレスの形でない値も受けない。
 * メールアドレスは、記号の少ない ASCII の形だけを受けるので、見えない文字は入らない。
 * ここで通した値も、コミットのオブジェクトの走査にかける(マージのコミットを push する前)。
 *
 * @param name `user.name` の値。
 * @param email `user.email` の値。
 * @returns 前後の空白を除いた名前とメールアドレス。どちらかが空か、受けない値なら undefined。
 */
export function parseGitIdentity(
  name: string,
  email: string,
): GitIdentity | undefined {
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
