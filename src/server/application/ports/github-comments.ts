import type { GithubAnswer } from "@/server/application/ports/github-repositories";
import type {
  GithubCommentContent,
  GithubCommentKind,
  GithubPullRequestComments,
} from "@/server/domain/github-comment";

/** 本文を読むコメント。種別は、GitHub が返したものが同じ種別かを確かめるために添える。 */
export type CommentToRead = {
  readonly kind: GithubCommentKind;
  /** コメントの ID(GraphQL のノードの ID)。 */
  readonly id: string;
};

/** コメントの本文を読んだ結果。 */
type CommentContents = {
  /** 読めたコメントの本文と位置。 */
  readonly contents: readonly GithubCommentContent[];
  /** GitHub に断られたコメントの ID。消えたコメントと違い、今もあるかもしれない。`contents` には入れない。 */
  readonly refused: ReadonlySet<string>;
};

/** PR の今の印。書き込みの直前に、PR が書いてよい状態かを確かめるために読む。 */
type PullRequestHead = Pick<
  GithubPullRequestComments["pullRequest"],
  "id" | "state" | "headSha"
>;

/**
 * PR のコメントを GitHub から読む。
 *
 * 認証は外の道具(`gh`)に任せる。どの読み出しも例外は投げず、読めなければ失敗の種類を返す。
 * 読むだけで、GitHub には何も書かない。
 * 他人の文を読まないために、読み出しは2つに分ける。
 * 先に、本文を含まない印だけを読み(`readPullRequest`)、受け取ると決めたコメントの本文だけを後から読む(`readContents`)。
 */
export interface GithubComments {
  /**
   * PR の印と、PR のすべてのコメントの印を読む。本文は読まない。
   *
   * 会話のコメント、レビュー、レビューのスレッドの中のコメントを、ページごとに読む。
   * ページの数に上限があり、達したときは、読んだところまでを返して `truncated` を立てる。
   * 読んでいる間に PR の先頭が動いたときは、読めなかったものとして失敗を返す。
   *
   * @param fullName リポジトリの正式な表記(`owner/name`)。
   * @param number PR の番号。
   * @returns PR とコメントの印。リポジトリか PR が読めない(見つからない、権限がない)ときは null。
   */
  readPullRequest(
    fullName: string,
    number: number,
  ): Promise<GithubAnswer<GithubPullRequestComments | null>>;

  /**
   * PR の ID と状態と先頭のコミットだけを読む。コメントは読まない。
   *
   * 書き込みの直前に、PR が開いていて、先頭が変わっていないかを、軽い問い合わせで確かめるために使う。
   *
   * @param fullName リポジトリの正式な表記(`owner/name`)。
   * @param number PR の番号。
   * @returns PR の印。リポジトリか PR が読めない(見つからない、権限がない)ときは null。
   */
  readPullRequestHead(
    fullName: string,
    number: number,
  ): Promise<GithubAnswer<PullRequestHead | null>>;

  /**
   * コメントの本文と位置を読む。
   *
   * 消えたコメントと、種別が合わないコメントは、結果に含めない。
   * GitHub に断られたコメントは、`refused` に入れて、消えたコメントと分ける。一部の欄だけを断られたコメントも、同じに扱う。
   *
   * @param comments 読むコメント。
   * @returns 読めたコメントの本文と位置と、断られたコメントの ID。
   */
  readContents(
    comments: readonly CommentToRead[],
  ): Promise<GithubAnswer<CommentContents>>;
}
