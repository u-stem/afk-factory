/**
 * 画面と `afkctl` が、コミットを書くときの桁数。
 *
 * 小さなリポジトリでの `git rev-parse --short` と同じ桁である。
 * `--short` は、リポジトリが大きくなると桁を増やすので、使わずに、この桁で切る。
 */
const SHORT_COMMIT_LENGTH = 7;

/** サーバーの版。API の `version` と同じ形。 */
type ServerVersionLike = {
  readonly tag: string | null;
  readonly commit: string | null;
};

/**
 * コミットを、短く切る。
 *
 * @param commit 40桁のコミット。サーバーが返したものと、`afkctl` のチェックアウトから読んだものがある。
 */
export function shortCommit(commit: string): string {
  return commit.slice(0, SHORT_COMMIT_LENGTH);
}

/**
 * サイドバーの上端に出す、サーバーの版の文字を決める。
 *
 * タグがあればタグだけ、タグがなければ短いコミット、どちらも分からなければ null。
 * コミットを添えた形は、画面には出さない。`afkctl version` と `afkctl service status` が出すため。
 * `afkctl version` は、書き方が違う(`v0.2.0 (cb88c21)`)ので、これを使わず、`shortCommit` だけを共有する。
 *
 * @param version サーバーが返した版。
 * @returns 出す文字。出すものがなければ null。
 */
export function serverVersionText(version: ServerVersionLike): string | null {
  if (version.tag !== null) return version.tag;
  return version.commit === null ? null : shortCommit(version.commit);
}
