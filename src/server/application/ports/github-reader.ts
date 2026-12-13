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
 * GitHub から読んだ値に、読んだ `gh` のログインの、ユーザーのログイン名を添えたもの。
 *
 * 書いた人が、ログインしているユーザーかを、読んだ答えの中で決めるために添える。
 */
export type Viewed<T> = {
  readonly viewerLogin: string;
  readonly value: T;
};

/**
 * 書いた人と、リポジトリとの関係。会話のコメントとレビューは、この2つだけを持つ。
 *
 * `author` は、アカウントが消えていれば null。
 * `gh` の `--json` が返すコメントとレビューの書いた人は、ログイン名だけで、ボットにも `app/` が付かない。
 * `authorAssociation` は、GitHub の `authorAssociation`(`OWNER`、`NONE` など)。値は変えずに持つ。
 * 読めなければ null。読めない立場は、渡してよい立場に数えない。
 */
export type AuthorStanding = {
  readonly author: string | null;
  readonly authorAssociation: string | null;
};

/**
 * PR と Issue 自体について、GraphQL で読む、書いた人と編集した人の事実。
 *
 * `authorType` は、書いた人のアカウントの種類(`User`、`Bot` など)。消えたアカウントなど、読めなければ null。
 * `viewerDidAuthor` は、ログインしているユーザーが書いたか。GitHub が決める。
 * `bodyEdited` は、本文が編集されたことがあるか(GraphQL の `lastEditedAt` がある)。
 * `editorType` は、本文を最後に編集した人のアカウントの種類。編集した人が読めなければ null。
 * タイトルの変更は、本文の編集者には現れないので、別に読む。
 * `titleRenamed` は、タイトルが変えられたことがあるか。
 * `titleRenamerType` は、最後に変えた人のアカウントの種類。変えた人が読めなければ null。
 * どちらも、最後の1人だけが見える。その前の編集や変更は、読まない。
 */
export type ItemOrigin = {
  readonly authorType: string | null;
  readonly viewerDidAuthor: boolean;
  readonly bodyEdited: boolean;
  readonly editorType: string | null;
  readonly titleRenamed: boolean;
  readonly titleRenamerType: string | null;
};

/**
 * PR のブランチがあるリポジトリ。
 *
 * `isCrossRepository` は、PR の先のリポジトリと違う(フォーク)か。
 * `headOwner` は、ブランチのあるリポジトリの持ち主のログイン名。リポジトリが消えたなど、読めなければ null。
 */
export type HeadOrigin = {
  readonly isCrossRepository: boolean;
  readonly headOwner: string | null;
};

/** PR か Issue 自体の、書いた人の事実の全部。 */
export type ItemStanding = AuthorStanding & ItemOrigin;

/** PR 自体の、書いた人とブランチの事実の全部。 */
export type PullRequestStanding = ItemStanding & HeadOrigin;

/**
 * 一覧に並ぶ PR。
 *
 * `head` と `base` はブランチの名前。日時は ISO 8601 の文字列。
 * 書いた人の持ち方は、`PullRequestStanding` にある。ボットのログイン名は `app/<名前>` で返る。
 */
export type PullRequestSummary = PullRequestStanding & {
  readonly number: number;
  readonly title: string;
  readonly state: PullRequestState;
  readonly draft: boolean;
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

/** PR と Issue の会話のコメント。書いた人の持ち方は、`AuthorStanding` にある。 */
export type GithubComment = AuthorStanding & {
  readonly body: string;
  readonly createdAt: string;
};

/**
 * PR のレビュー。
 *
 * `state` は、GitHub の値を小文字にしたもの(`approved`、`changes_requested`、`commented` など)。
 * 行に付いたコメントは含まない。書いた人の持ち方は、`AuthorStanding` にある。
 */
export type PullRequestReview = AuthorStanding & {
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

/**
 * 書いた人の事実を読まずに読んだ、PR の中身。
 *
 * `PullRequestDetail` から、GraphQL で読む、書いた人の立場と、ブランチの事実を除いたもの。
 * `author` は、`gh pr view` のログイン名で、ボットは `app/<名前>` で返る。
 * 書いた人で絞らない読み取りだけが使う。
 */
export type PullRequestContent = Omit<
  PullRequestDetail,
  "authorAssociation" | keyof ItemOrigin | keyof HeadOrigin
>;

/** 一覧に並ぶ Issue。日時は ISO 8601 の文字列。書いた人の持ち方は、`ItemStanding` にある。 */
export type IssueSummary = ItemStanding & {
  readonly number: number;
  readonly title: string;
  readonly state: IssueState;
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
 * PR と Issue 自体の、書いた人の事実(`ItemStanding`、PR は `PullRequestStanding`)が読めなければ、失敗にする。
 * 会話のコメントとレビューの立場が読めなければ、null にする。null は、渡してよい立場に数えない。
 */
export interface GithubReader {
  /**
   * PR を、新しく作られた順に、`limit` 件まで返す。
   *
   * `limit` は 1 以上 100 以下。GraphQL の1回の問い合わせで読める上限による。範囲の外は、読まずに失敗にする。
   */
  listPullRequests(
    fullName: string,
    filter: { readonly state: PullRequestStateFilter; readonly limit: number },
  ): Promise<GithubAnswer<Viewed<readonly PullRequestSummary[]>>>;

  /** PR の本文、変えたファイル、CI の結果、会話のコメント、レビューを返す。 */
  readPullRequest(
    fullName: string,
    number: number,
  ): Promise<GithubAnswer<Viewed<PullRequestDetail> | null>>;

  /**
   * `readPullRequest` と同じ中身を、書いた人の立場を読まずに返す。
   *
   * 書いた人の事実(`PullRequestStanding`)は、読んでいないので、返さない。読み手のログイン名も返さない。
   * 書いた人で絞らない読み取りだけが使う。絞る読み取りは、`readPullRequest` を使う。
   * 立場の問い合わせが失敗しても、中身を読めるようにするため。
   */
  readPullRequestContent(
    fullName: string,
    number: number,
  ): Promise<GithubAnswer<PullRequestContent | null>>;

  /** PR を書いた人と、ブランチの事実だけを返す。差分を読む前に、書いた人を確かめるために使う。 */
  readPullRequestAuthor(
    fullName: string,
    number: number,
  ): Promise<GithubAnswer<Viewed<PullRequestStanding> | null>>;

  /** PR の差分を、unified diff の文面で返す。 */
  readPullRequestDiff(
    fullName: string,
    number: number,
  ): Promise<GithubAnswer<string | null>>;

  /** Issue を、新しく作られた順に、`limit` 件まで返す。PR は含まない。`limit` の範囲は、PR の一覧と同じ。 */
  listIssues(
    fullName: string,
    filter: { readonly state: IssueStateFilter; readonly limit: number },
  ): Promise<GithubAnswer<Viewed<readonly IssueSummary[]>>>;

  /** Issue の本文と、会話のコメントを返す。 */
  readIssue(
    fullName: string,
    number: number,
  ): Promise<GithubAnswer<Viewed<IssueDetail> | null>>;
}
