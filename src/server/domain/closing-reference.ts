/** PR の本文に足す、Issue を閉じる行の元になる、Issue の場所。 */
type ClosedIssue = {
  /** Issue のあるリポジトリの正式な表記(`owner/name`)。 */
  readonly repository: string;
  readonly number: number;
};

/**
 * PR の本文の後に足す、Issue を閉じる行を決める。
 *
 * PR のリポジトリが Issue のリポジトリと同じなら、`Closes #<番号>` にする。
 * リポジトリは、大文字と小文字を区別せずに比べる(GitHub と同じ)。違えば、`Closes <owner>/<name>#<番号>` にする。
 * 本文が、同じ行をもう持っているときは、足さない。エージェントが書いたときに、2回書かないため。
 * 行は、行の前後の空白を除いて、全体が同じときだけ、同じとみなす。文の途中の語と、別の番号の行は、同じとみなさない。
 * 行を足す場所は、ファクトリーの記録の前である。記録の書き換え(`withRecord`)が、記録の前の文を残すため、行が1つのまま保たれる。
 *
 * @param body エージェントが書いた、PR の本文。
 * @param issue 閉じる Issue。
 * @param pullRequestRepository PR を作るリポジトリの正式な表記。
 * @returns 足す文の並び。足さないときは空。
 */
export function closingSections(
  body: string,
  issue: ClosedIssue,
  pullRequestRepository: string,
): string[] {
  const line =
    issue.repository.toLowerCase() === pullRequestRepository.toLowerCase()
      ? `Closes #${issue.number}`
      : `Closes ${issue.repository}#${issue.number}`;
  const present = body.split("\n").some((text) => text.trim() === line);
  return present ? [] : [line];
}
