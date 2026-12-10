// ブランチの名前の、受ける形。英数字で始まり、英数字と `.` `_` `/` `-` だけを使う。
// オプションとも、参照の式とも、読み違えない形に絞る。ファクトリーが付ける名前は、この形に収まる。
const BRANCH_NAME = /^[A-Za-z0-9][A-Za-z0-9._/-]*$/;

// 作者の名前の長さの上限(文字数)。
const NAME_MAX_LENGTH = 100;

// メールアドレスの、受ける形。`@` の前後に、記号の少ない文字だけを置く。
const EMAIL = /^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+$/;

// 制御文字(改行を含む)と、コミットの作者の行を区切る `<` と `>`。
const NAME_FORBIDDEN = /[\p{Cc}<>]/u;

// メールアドレスの長さの上限。
const EMAIL_MAX_LENGTH = 254;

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
 * そのため、制御文字、`<`、`>`、長すぎる値、メールアドレスの形でない値は受けない。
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
    NAME_FORBIDDEN.test(trimmedName)
  ) {
    return undefined;
  }
  if (trimmedEmail.length > EMAIL_MAX_LENGTH || !EMAIL.test(trimmedEmail)) {
    return undefined;
  }
  return { name: trimmedName, email: trimmedEmail };
}
