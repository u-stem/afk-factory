import type { GithubAnswer } from "@/server/application/ports/github-repositories";
import type { ReadBackComment } from "@/server/domain/review-post";

/**
 * PR の差分の、新しい側の行。ファイルのパスから、レビューの行のコメントを付けられる行の番号への写し。
 *
 * パッチを持たないファイル(大きすぎるか、バイナリ)は、空の集まりで持つ。差分にないファイルは、持たない。
 */
export type ReviewDiff = ReadonlyMap<string, ReadonlySet<number>>;

/** ログインしているユーザーが書いた、PR のレビュー1件。 */
type ViewerReview = {
  /** レビューの ID(GraphQL のノードの ID)。 */
  readonly nodeId: string;
  /** レビューの整数の ID。 */
  readonly databaseId: number;
  /** `PENDING`(未送信)、`COMMENTED` など。GitHub の値のまま。 */
  readonly state: string;
  readonly body: string;
  readonly url: string;
};

/**
 * ログインしているユーザーが、PR に書いたレビュー。
 *
 * `complete` は、PR のレビューを、すべて読めたか。読めていなければ、印がないことを、書かれていない証拠にできない。
 */
export type ViewerReviews = {
  readonly reviews: readonly ViewerReview[];
  readonly complete: boolean;
};

/** 書いたレビュー。 */
export type CreatedReview = {
  /** レビューの整数の ID。 */
  readonly databaseId: number;
  /** レビューの ID(GraphQL のノードの ID)。 */
  readonly nodeId: string;
  /** GitHub が返した URL。記録に残す前に確かめる(`trustedReviewUrl`)。 */
  readonly url: string;
  /** `PENDING`(未送信)、`COMMENTED` など。 */
  readonly state: string;
};

/** レビューに付ける行のコメント。新しい側(`RIGHT`)の行だけに付ける。 */
export type ReviewLineComment = {
  readonly path: string;
  readonly line: number;
  readonly body: string;
};

/**
 * 書き込みが断られた理由と、分からなかったこと。
 *
 * - `rejected`: GitHub か gh が、確かに断った。何も書かれていない。試し直してよい
 * - `rate_limited`: 回数の上限に当たった。何も書かれていない
 * - `unknown`: 書かれたか分からない。時間切れ、出力が大きすぎた、答えが読めない、GitHub の側の障害など。試し直してはいけない
 * - `pending_exists`: あなたの未送信のレビューが、PR に既にある。何も書かれていない
 * - `unresolvable`: 行のコメントの、ファイルか行を、GitHub が解決できない。レビューは、1つでも解決できなければ、全体を断る。何も書かれていない
 * - `commit_rejected`: 指したコミットを、GitHub が断った。何も書かれていない。コミットの文は、行の文より先に見分ける
 */
export type WriteFailure =
  | "rejected"
  | "rate_limited"
  | "unknown"
  | "pending_exists"
  | "unresolvable"
  | "commit_rejected";

/** 書き込みの答え。書けなければ、理由を持つ。 */
export type WriteResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly outcome: WriteFailure };

/**
 * GitHub の、PR のレビューを読み、書く。
 *
 * 認証は外の道具(`gh`)に任せる。どの操作も例外は投げない。
 * 読む操作は、失敗の種類を返す。書く操作は、結果を返す。
 * 書く先(リポジトリ、PR の番号、コミット)は、呼ぶ側が、記録の値だけで決めて渡す。エージェントの文からは決めない。
 * この ports は、本文を直さない。形が違う引数は、gh を動かさずに、`rejected` を返す。
 */
export interface GithubReviews {
  /**
   * ログインしているユーザーのログイン名を読む。
   *
   * 呼ぶ側が、1回の回の間、覚えて使う。回をまたいでは、覚えない。ログインし直した後に、別の人のレビューを読まないため。
   *
   * @returns ログイン名。
   */
  readViewerLogin(): Promise<GithubAnswer<string>>;

  /**
   * ログインしているユーザーが、PR に書いたレビューを読む。
   *
   * 未送信のレビューも含む。未送信のレビューは、書いた本人にしか見えない。
   * レビューを、書いた人で絞って読む。`complete` は、ユーザーのレビューを、すべて読めたかである。
   *
   * @param pullRequestId PR の ID(GraphQL のノードの ID)。
   * @param viewerLogin ログインしているユーザーのログイン名(`readViewerLogin`)。形が違えば、gh を動かさずに失敗を返す。
   * @returns 読めたレビュー。PR が引けなかったときは null。
   */
  readViewerReviews(
    pullRequestId: string,
    viewerLogin: string,
  ): Promise<GithubAnswer<ViewerReviews | null>>;

  /**
   * PR の今の差分を、ファイルごとに読む。
   *
   * @param repository リポジトリの正式な表記(`owner/name`)。
   * @param number PR の番号。
   * @returns 読めた差分。PR が引けなかったときは null。
   */
  readDiff(
    repository: string,
    number: number,
  ): Promise<GithubAnswer<ReviewDiff | null>>;

  /**
   * PR に、レビューを1つ書く。決して、承認も変更の依頼もしない。
   *
   * 送るときは `COMMENT` で、送らない下書きなら、`draft` を真にする。
   *
   * @param input `commitId` は、レビューするコミット。null なら、GitHub が PR の先頭にする。`draft` は、未送信のレビューにするか。`comments` は、行のコメント。
   */
  createReview(input: {
    readonly repository: string;
    readonly number: number;
    readonly commitId: string | null;
    readonly body: string;
    readonly draft: boolean;
    readonly comments: readonly ReviewLineComment[];
  }): Promise<WriteResult<CreatedReview>>;

  /**
   * 書いたレビューの、行のコメントを読む。ID(GraphQL のノードの ID)とパスと行だけを読み、本文は読まない。
   *
   * ID とパスは、レビュー自身の一覧から、すべて読む。ファイルの行は、PR 全体の一覧から引く。
   * レビュー自身の一覧は、ファイルの行を返さないためである。
   * PR 全体の一覧は、新しい順に読み、探すコメントが揃ったところで止める。
   * 読めなかったか、上限のページまで読んでも揃わなかったときは、どのコメントも行を持たない(`line` と `originalLine` が null)。
   * 一覧を読み切っても、探すコメントが揃わないのは、書いた直後の GitHub の遅れとみなす。
   * そのときは、`lastTry` が偽なら失敗(`gh_unexpected`)にして、読み直させる。真なら、行を持たないコメントを返す。
   *
   * @param repository リポジトリの正式な表記(`owner/name`)。
   * @param number PR の番号。
   * @param reviewId レビューの整数の ID。
   * @param options `lastTry` は、読み直さない最後の試しか。
   * @returns 行のコメント。ID の小さい順に並べる。レビューが引けなかったときは null。
   */
  readReviewComments(
    repository: string,
    number: number,
    reviewId: number,
    options: { readonly lastTry: boolean },
  ): Promise<GithubAnswer<readonly ReadBackComment[] | null>>;

  /**
   * コミットに、ステータスを付ける。成功(`success`)か、保留(`pending`)だけである。失敗(`failure`)は付けない。
   *
   * @param input `sha` は、ステータスを付けるコミット。`context` は、ステータスの名前。`state` は、付ける状態。`description` は、説明。
   */
  setStatus(input: {
    readonly repository: string;
    readonly sha: string;
    readonly context: string;
    readonly state: "success" | "pending";
    readonly description: string;
  }): Promise<WriteResult<null>>;
}
