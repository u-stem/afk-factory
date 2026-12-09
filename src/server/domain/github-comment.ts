import type { ChangeRequestEntryKind } from "@/server/domain/change-request";

/** GitHub のコメントの種別。依頼の中身の種別のうち、画面で打つ `screen` 以外である。 */
export type GithubCommentKind = Exclude<ChangeRequestEntryKind, "screen">;

/**
 * 受け取り記録(`github_comments`)に書く、コメントの扱い。
 *
 * - `ingested`: 依頼にした
 * - `skipped`: 見送った。解決済みのスレッドのコメントと、本文が空か自動返信の文
 *
 * ファクトリーが書いたコメントを示す `factory_posted` は、返信を書く機能が足す。
 * `github_comments.disposition` は CHECK を付けず、この値で決める。
 */
export type GithubCommentDisposition = "ingested" | "skipped";

/** コメントを書いた人や、編集した人。GitHub のユーザー以外(Bot、消えたユーザーなど)は `other` である。 */
export type GithubActor =
  { readonly kind: "user"; readonly id: string } | { readonly kind: "other" };

/**
 * コメントの本文を読む前に、GitHub から読んだ、コメントの印。本文は含まない。
 *
 * 受け取るかどうかは、この値だけで決める。他人の文を、読む前に断るため。
 */
export type GithubCommentMeta = {
  readonly kind: GithubCommentKind;
  /** コメントの ID(GraphQL のノードの ID)。 */
  readonly id: string;
  /** コメントの整数の ID。 */
  readonly databaseId: number;
  readonly createdAt: Date;
  readonly updatedAt: Date;
  readonly author: GithubActor;
  /** 最後に編集した人。編集されていなければ null。 */
  readonly editor: GithubActor | null;
  /** レビューのコメントとレビューの状態。会話のコメントは null。 */
  readonly state: string | null;
  readonly isMinimized: boolean;
  readonly createdViaEmail: boolean;
  /** レビューのコメントが属するスレッド。ほかの種別は null。 */
  readonly thread: {
    readonly id: string;
    readonly resolved: boolean;
  } | null;
};

/** GitHub から読んだ、PR のコメントの印と、PR の印。 */
export type GithubPullRequestComments = {
  /** ログインしているユーザーの ID。 */
  readonly viewerId: string;
  readonly pullRequest: {
    readonly author: GithubActor;
    /** PR の先頭のコミット。 */
    readonly headSha: string;
    /** `OPEN`、`MERGED`、`CLOSED`。 */
    readonly state: string;
  };
  readonly comments: readonly GithubCommentMeta[];
  /** ページの数の上限か、スレッドの中のコメントの数の上限に達して、すべてを読めなかったか。 */
  readonly truncated: boolean;
};

/** 受け取ると決めたコメントの、本文と位置。コメントの印を読んだ後に、GitHub から読む。 */
export type GithubCommentContent = {
  readonly kind: GithubCommentKind;
  readonly id: string;
  /** 本文を読んだ時点の更新時刻。印を読んだときと違えば、その間に編集されている。 */
  readonly updatedAt: Date;
  readonly body: string;
  readonly path: string | null;
  readonly line: number | null;
  readonly originalLine: number | null;
  readonly startLine: number | null;
  readonly diffHunk: string | null;
  readonly commitOid: string | null;
  readonly outdated: boolean;
};
