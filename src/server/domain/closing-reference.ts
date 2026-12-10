import {
  isSameRepository,
  type RepositoryOwner,
} from "@/server/domain/repository-identity";

/** PR の本文に Issue を閉じる行を足すための、Issue の場所。`repositoryId` は、Issue を読んだときに GitHub が返したリポジトリの ID。 */
type ClosedIssue = {
  /** Issue のあるリポジトリの正式な表記(`owner/name`)。 */
  readonly repository: string;
  readonly repositoryId: string;
  readonly number: number;
};

// GitHub が、PR を閉じる語として読む語。大文字と小文字は区別しない。
// 語の後ろは、空白か、コロンと空白が続き、その後に `#<番号>` か `<owner>/<name>#<番号>` が続く。
// 空白は、タブと半角の空白だけで、行をまたがない。空白の並びが、後戻りで長くならないよう、選択肢を分けて書く。
const CLOSING_REFERENCE =
  /\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?)(?:[ \t]*:[ \t]*|[ \t]+)(?:([\w.-]+\/[\w.-]+))?#(\d+)(?!\d)/gi;

// 本文が、同じ Issue を閉じる書き方をもう持っているか。
// 否定の文やコードブロックの中の語も、持っていると数える。足さない側に外れるので、Issue を意図せず閉じることはない。見分けるために本文を読み解く複雑さは、持たない。
function alreadyCloses(body: string, issue: ClosedIssue): boolean {
  for (const match of body.matchAll(CLOSING_REFERENCE)) {
    const [, repository, number] = match;
    if (Number(number) !== issue.number) continue;
    // リポジトリを書かない書き方は、PR のリポジトリの Issue を指す。足すのは、PR と Issue が同じリポジトリのときだけなので、同じ Issue である。
    if (
      repository === undefined ||
      repository.toLowerCase() === issue.repository.toLowerCase()
    ) {
      return true;
    }
  }
  return false;
}

/**
 * PR の本文の後に足す、Issue を閉じる行を決める。
 *
 * PR のリポジトリが、Issue のリポジトリと同じときだけ、`Closes #<番号>` を足す。
 * 同じかは、GitHub のリポジトリの ID で見分ける(`isSameRepository`)。どちらかが ID を持たなければ、大文字と小文字を区別せずに名前で見分ける。
 * 違うリポジトリの Issue には、足さない。閉じる行を書くと、そのリポジトリの名前が PR の本文に載り、改名や名前の再利用で、別のリポジトリを指すことがあるため。
 * 番号は、正の整数のときだけ使う。
 * 本文が、同じ Issue を閉じる書き方(`close`、`fix`、`resolve` の活用形と、`#<番号>` か `<owner>/<name>#<番号>`)をもう持っているときも、足さない。
 * 行を足す場所は、ファクトリーの記録の前である。記録の書き換え(`withRecord`)が、記録の前の文を残すため、行が1つのまま保たれる。
 *
 * @param body エージェントが書いた、PR の本文。
 * @param issue 閉じる Issue。
 * @param pullRequest PR を作るリポジトリ。名前と、登録した GitHub の ID(なければ null)。
 * @returns 足す文の並び。足さないときは空。
 */
export function closingSections(
  body: string,
  issue: ClosedIssue,
  pullRequest: RepositoryOwner,
): string[] {
  if (!Number.isSafeInteger(issue.number) || issue.number <= 0) return [];
  if (
    !isSameRepository(pullRequest, {
      githubId: issue.repositoryId,
      fullName: issue.repository,
    })
  ) {
    return [];
  }
  return alreadyCloses(body, issue) ? [] : [`Closes #${issue.number}`];
}
