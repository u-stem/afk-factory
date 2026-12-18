/** 画面と `afkctl` が、コミットを書くときの桁数。`git rev-parse --short` の既定と同じ。 */
const SHORT_COMMIT_LENGTH = 7;

/** サーバーの版。API の `version` と同じ形。 */
type ServerVersionLike = {
  readonly tag: string | null;
  readonly commit: string | null;
};

/**
 * コミットを、短く切る。
 *
 * @param commit サーバーが返した、40桁のコミット。
 */
export function shortCommit(commit: string): string {
  return commit.slice(0, SHORT_COMMIT_LENGTH);
}

/**
 * サーバーの版を、1行の文にする。
 *
 * タグがあれば `v0.2.0 · cb88c21`、タグがなければコミットだけ、どちらも分からなければ null。
 * 画面の設定の隅と、`afkctl version` が、同じ書き方で出す。
 *
 * @param version サーバーが返した版。
 * @returns 1行の文。出すものがなければ null。
 */
export function serverVersionLabel(version: ServerVersionLike): string | null {
  const parts = [
    version.tag,
    version.commit === null ? null : shortCommit(version.commit),
  ].filter((part) => part !== null);
  return parts.length === 0 ? null : parts.join(" · ");
}
