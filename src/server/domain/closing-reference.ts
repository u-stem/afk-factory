import { codeSpan } from "@/server/domain/markdown-code";
import {
  isSameRepository,
  type RepositoryOwner,
} from "@/server/domain/repository-identity";

/** PR の本文に Issue を閉じる行を足すための、Issue の場所。`repositoryId` は、Issue を読んだときに GitHub が返したリポジトリの ID。 */
export type ClosedIssue = {
  /** Issue のあるリポジトリの正式な表記(`owner/name`)。 */
  readonly repository: string;
  readonly repositoryId: string;
  readonly number: number;
};

// GitHub が、PR かコミットを閉じる語として読む語。大文字と小文字は区別しない。
const KEYWORD = String.raw`\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?)`;

// 語と参照の間。空白か、コロン(前後に空白と、強調の記号 `*` `_` `~` があってもよい)。
// GitHub が何を受けるかは、測っていない。受けうる形を広めに数える。広く数えるのは、閉じる語を見逃さない側に外れるため。
// 空白の並びが、後戻りで長くならないよう、選択肢を分けて書く。
const SEPARATOR = String.raw`[*_~]*(?:[ \t]*:[*_~]*\s*|\s+)`;

// 参照。次の順に、取り込みの組を持つ。
// Issue の URL の `owner/name`、その番号、`owner/name#<番号>` の `owner/name`、その番号、`#<番号>` の番号、`GH-<番号>` の番号。
// URL は、`github.com` の `issues` か `pull` の道。番号の後の `?` か `#` から続く部分と、前後の `<` `>` も、参照に含める。
const REFERENCE = String.raw`<?https?:\/\/(?:www\.)?github\.com\/([\w.-]+\/[\w.-]+)\/(?:issues|pull)\/(\d+)(?:[?#][^\s<>)\]\x60]*)?>?|([\w.-]+\/[\w.-]+)#(\d+)|#(\d+)|GH-(\d+)`;

// 閉じる語と、それに続く参照の1組。1組目の取り込みが参照の全体で、組の末尾に当たる。2組目からは `REFERENCE` の取り込み。
const CLOSING_REFERENCE = new RegExp(
  `${KEYWORD}${SEPARATOR}(${REFERENCE})`,
  "gi",
);

/**
 * 文の中の、閉じる語に続く参照を、コードの範囲に包んで、閉じる力を外す。
 *
 * 語はそのまま残し、参照だけを `` `#12` `` のように包む。読めるまま、GitHub がリンクにも閉じる参照にも読まない形にする。
 * 包むのは、閉じる語と参照を1組ずつ。語のない参照(`see #12`)と、語に続かない並びの2つ目以降(`Fixes #1, #2` の `#2`)は、変えない。
 * 参照は、`#<番号>`、`<owner>/<name>#<番号>`、`GH-<番号>`、`github.com` の Issue と PR の URL。
 * 2回通しても、同じ文になる。
 * コードの範囲やコードブロックの中も、同じに包む。コードかどうかを決めるには Markdown を読み解く必要があり、読み違えると閉じる参照が残るため。見た目が崩れるだけで、読み違えた分の害は出ない。
 * 包む方法が GitHub で本当に閉じる力を外すかは、仮定である。実際の GitHub で測るまでは、確かめていない。
 *
 * @param text エージェントが書いた、PR の題か本文。
 * @returns 閉じる語に続く参照を包んだ文。
 */
export function neutraliseClosingReferences(text: string): string {
  return text.replaceAll(
    CLOSING_REFERENCE,
    (match, reference: string) =>
      // 参照は、組の末尾にある。
      `${match.slice(0, match.length - reference.length)}${codeSpan(reference)}`,
  );
}

/**
 * コミットのメッセージの、閉じる語に続く参照を、人が読む表記で並べる。
 *
 * 同じ参照は1つにする(リポジトリの名前は大文字と小文字を区別しない)。出てきた順に並べる。
 * 同じリポジトリの Issue は `#<番号>`、ほかのリポジトリの Issue と URL は `<owner>/<name>#<番号>` と書く。
 * ファクトリーが閉じる Issue(`closedByFactory`)は、閉じるのが決まりなので、並べない。
 * Issue かどうかは見分けない。PR の番号も、語に続けば並べる。
 *
 * @param messages 範囲のコミットのメッセージ。
 * @param closedByFactory ファクトリーが PR の本文で閉じる Issue(`factoryClosedIssue`)。ないときは undefined。
 * @returns 参照の表記。閉じる語がなければ空。
 */
export function commitClosingReferences(
  messages: readonly string[],
  closedByFactory: ClosedIssue | undefined,
): readonly string[] {
  const seen = new Set<string>();
  const labels: string[] = [];
  for (const message of messages) {
    for (const match of message.matchAll(CLOSING_REFERENCE)) {
      const [, , urlRepository, urlNumber, repository, number, plain, gh] =
        match;
      const named = urlRepository ?? repository ?? null;
      const digits = urlNumber ?? number ?? plain ?? gh;
      const issueNumber = Number(digits);
      if (!Number.isSafeInteger(issueNumber) || issueNumber <= 0) continue;
      if (
        closedByFactory !== undefined &&
        issueNumber === closedByFactory.number &&
        (named === null ||
          named.toLowerCase() === closedByFactory.repository.toLowerCase())
      ) {
        continue;
      }
      const label = `${named ?? ""}#${issueNumber}`;
      const key = label.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      labels.push(label);
    }
  }
  return labels;
}

/**
 * ファクトリーが、PR の本文で閉じる Issue を決める。
 *
 * PR のリポジトリが、Issue のリポジトリと同じときだけ、閉じる。
 * 同じかは、GitHub のリポジトリの ID で見分ける(`isSameRepository`)。どちらかが ID を持たなければ、大文字と小文字を区別せずに名前で見分ける。
 * 違うリポジトリの Issue は閉じない。閉じる行を書くと、そのリポジトリの名前が PR の本文に載り、改名や名前の再利用で、別のリポジトリを指すことがあるため。
 * 番号は、正の整数のときだけ使う。
 *
 * @param issue 作業項目の元の Issue。
 * @param pullRequest PR を作るリポジトリ。名前と、登録した GitHub の ID(なければ null)。
 * @returns 閉じる Issue。閉じないときは undefined。
 */
export function factoryClosedIssue(
  issue: ClosedIssue,
  pullRequest: RepositoryOwner,
): ClosedIssue | undefined {
  if (!Number.isSafeInteger(issue.number) || issue.number <= 0) {
    return undefined;
  }
  return isSameRepository(pullRequest, {
    githubId: issue.repositoryId,
    fullName: issue.repository,
  })
    ? issue
    : undefined;
}

/**
 * PR の本文の後に足す、Issue を閉じる行を決める。
 *
 * 閉じるのは、`factoryClosedIssue` が決めた Issue だけで、`Closes #<番号>` を足す。
 * 本文は、足す前に `neutraliseClosingReferences` を通す。エージェントが書いた閉じる参照が残らないので、この行が、閉じる参照のただ1つになる。
 * 行を足す場所は、ファクトリーの記録の前である。記録の書き換え(`withRecord`)が、記録の前の文を残すため、行が1つのまま保たれる。
 *
 * @param issue 閉じる Issue。
 * @param pullRequest PR を作るリポジトリ。名前と、登録した GitHub の ID(なければ null)。
 * @returns 足す文の並び。足さないときは空。
 */
export function closingSections(
  issue: ClosedIssue,
  pullRequest: RepositoryOwner,
): string[] {
  const closed = factoryClosedIssue(issue, pullRequest);
  return closed === undefined ? [] : [`Closes #${closed.number}`];
}
