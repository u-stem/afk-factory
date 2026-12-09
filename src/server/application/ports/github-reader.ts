import type { GithubAnswer } from "@/server/application/ports/github-repositories";

/** PR の状態。マージされた PR は、`closed` ではなく `merged` になる。 */
export type PullRequestState = "open" | "closed" | "merged";

/** 一覧で絞る PR の状態。`all` は絞らない。 */
export type PullRequestStateFilter = PullRequestState | "all";

/** Issue の状態。 */
export type IssueState = "open" | "closed";

/** 一覧で絞る Issue の状態。`all` は絞らない。 */
export type IssueStateFilter = IssueState | "all";

/**
 * 一覧に並ぶ PR。
 *
 * `author` は、アカウントが消えていれば null。`head` と `base` はブランチの名前。日時は ISO 8601 の文字列。
 */
export type PullRequestSummary = {
  readonly number: number;
  readonly title: string;
  readonly state: PullRequestState;
  readonly draft: boolean;
  readonly author: string | null;
  readonly head: string;
  readonly base: string;
  readonly labels: readonly string[];
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly url: string;
};

/** PR が変えたファイル。 */
export type PullRequestFile = {
  readonly path: string;
  readonly additions: number;
  readonly deletions: number;
};

/**
 * PR の CI の結果の1つ。
 *
 * `status` と `conclusion` は、GitHub の値を小文字にしたもの(`completed`、`success` など)。
 * 終わっていなければ、`conclusion` は null。
 */
export type PullRequestCheck = {
  readonly name: string;
  readonly status: string;
  readonly conclusion: string | null;
};

/** PR と Issue の会話のコメント。`author` は、アカウントが消えていれば null。 */
export type GithubComment = {
  readonly author: string | null;
  readonly body: string;
  readonly createdAt: string;
};

/**
 * PR のレビュー。
 *
 * `state` は、GitHub の値を小文字にしたもの(`approved`、`changes_requested`、`commented` など)。
 * 行に付いたコメントは含まない。
 */
export type PullRequestReview = {
  readonly author: string | null;
  readonly state: string;
  readonly body: string;
  readonly submittedAt: string | null;
};

/**
 * 1つの PR の中身。
 *
 * `mergeable` は、GitHub の値を小文字にしたもの(`mergeable`、`conflicting`、`unknown`)。
 * `files`、`checks`、`comments`、`reviews` は、GitHub が返した順に、切らずに持つ。
 */
export type PullRequestDetail = PullRequestSummary & {
  readonly headSha: string;
  readonly body: string;
  readonly mergeable: string;
  readonly additions: number;
  readonly deletions: number;
  readonly changedFiles: number;
  readonly files: readonly PullRequestFile[];
  readonly checks: readonly PullRequestCheck[];
  readonly comments: readonly GithubComment[];
  readonly reviews: readonly PullRequestReview[];
};

/** 一覧に並ぶ Issue。`author` は、アカウントが消えていれば null。日時は ISO 8601 の文字列。 */
export type IssueSummary = {
  readonly number: number;
  readonly title: string;
  readonly state: IssueState;
  readonly author: string | null;
  readonly labels: readonly string[];
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly url: string;
};

/** 1つの Issue の中身。`comments` は、GitHub が返した順に、切らずに持つ。 */
export type IssueDetail = IssueSummary & {
  readonly body: string;
  readonly comments: readonly GithubComment[];
};

/**
 * GitHub のリポジトリの PR と Issue を読む。
 *
 * 実行の中のエージェントに、利用者のログインを渡さずに読ませるために使う。書き込む操作は持たない。
 * 認証は外の道具(`gh`)に任せる。
 * どの問い合わせも例外は投げず、問い合わせられなければ失敗の種類を返す。ネットワークを使うので、数秒かかることがある。
 * `fullName` は `owner/name`。番号の PR や Issue がなければ、値は null。
 */
export interface GithubReader {
  /** PR を、新しく作られた順に、`limit` 件まで返す。 */
  listPullRequests(
    fullName: string,
    filter: { readonly state: PullRequestStateFilter; readonly limit: number },
  ): Promise<GithubAnswer<readonly PullRequestSummary[]>>;

  /** PR の本文、変えたファイル、CI の結果、会話のコメント、レビューを返す。 */
  readPullRequest(
    fullName: string,
    number: number,
  ): Promise<GithubAnswer<PullRequestDetail | null>>;

  /** PR の差分を、unified diff の文面で返す。 */
  readPullRequestDiff(
    fullName: string,
    number: number,
  ): Promise<GithubAnswer<string | null>>;

  /** Issue を、新しく作られた順に、`limit` 件まで返す。PR は含まない。 */
  listIssues(
    fullName: string,
    filter: { readonly state: IssueStateFilter; readonly limit: number },
  ): Promise<GithubAnswer<readonly IssueSummary[]>>;

  /** Issue の本文と、会話のコメントを返す。 */
  readIssue(
    fullName: string,
    number: number,
  ): Promise<GithubAnswer<IssueDetail | null>>;
}
