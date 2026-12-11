import type { GithubAnswer } from "@/server/application/ports/github-repositories";
import type { ReplyMeta } from "@/server/domain/review-reply";

/**
 * PR の、レビューのスレッドの返信の印。
 *
 * `replies` は、スレッドの最初のコメントを除く、スレッドの中のコメントの印である。本文は含まない。
 * `truncated` は、ページの数の上限か、スレッドの中のコメントの数の上限に達して、すべてを読めなかったこと。
 */
export type ReplyScan = {
  /** ログインしているユーザーの ID(GraphQL のノードの ID)。 */
  readonly viewerId: string;
  readonly pullRequest: {
    /** PR の ID(GraphQL のノードの ID)。 */
    readonly id: string;
    /** `OPEN`、`MERGED`、`CLOSED`。 */
    readonly state: string;
    /** PR を書いた人のユーザーの ID。ユーザーでない(Bot、消えたユーザーなど)ときは null。 */
    readonly authorId: string | null;
  };
  readonly replies: readonly ReplyMeta[];
  readonly truncated: boolean;
};

/**
 * ファクトリーの指摘への返信を、GitHub から読む。
 *
 * 認証は外の道具(`gh`)に任せる。どの読み出しも例外は投げず、読めなければ失敗の種類を返す。
 * 読むだけで、GitHub には何も書かない。
 * 他人の文を読まないために、本文は読まない。本文は、数えると決めた返信だけを、コメントの ports(`GithubComments.readContents`)で後から読む。
 */
export interface GithubReviewReplies {
  /**
   * PR の、レビューのスレッドの返信の印を読む。本文は読まない。
   *
   * スレッドをページごとに読む。ページの数に上限があり、達したときは、読んだところまでを返して `truncated` を立てる。
   * 読んでいる間に PR が別のものになったときは、読めなかったものとして失敗を返す。
   *
   * @param fullName リポジトリの正式な表記(`owner/name`)。
   * @param number PR の番号。
   * @returns 返信の印。リポジトリか PR が読めない(見つからない、権限がない)ときは null。
   */
  readReplies(
    fullName: string,
    number: number,
  ): Promise<GithubAnswer<ReplyScan | null>>;

  /**
   * ユーザーの、リポジトリでの役割を読む。
   *
   * 書き込みの権限があるかは、呼ぶ側が決める(`hasWriteAccess`)。
   * ログイン名の形が正しくないときは、GitHub に問い合わせずに失敗を返す。
   *
   * @param fullName リポジトリの正式な表記(`owner/name`)。
   * @param login ユーザーの GitHub のログイン名。
   * @returns 役割(`admin`、`maintain`、`write`、`triage`、`read`、`none` など)。GitHub が答えなかった(読む権限がない、ユーザーがいない)ときは null。
   */
  readRole(
    fullName: string,
    login: string,
  ): Promise<GithubAnswer<string | null>>;
}
