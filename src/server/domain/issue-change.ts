import {
  type GithubActor,
  isFactoryPost,
} from "@/server/domain/github-comment";

/**
 * Issue のコメントを、1回で読む数。新しいほうから数える。
 *
 * これより多く、監視の起点の後に付いたときは、数え切れない。画面は、この数に達したときに「以上」と出す。
 */
export const ISSUE_COMMENT_READ_LIMIT = 100;

/** GitHub が今返している、Issue の変化の事実。文は含まない。 */
export type ObservedIssueChanges = {
  /** 本文を最後に編集した時刻。編集した人は問わない。編集がなければ null。 */
  readonly bodyEditedAt: Date | null;
  /** ファクトリー以外のコメントの作成時刻。読んだ新しい 100 件の中だけである。 */
  readonly commentTimes: readonly Date[];
};

/** 監視の起点の後に起きた、Issue の変化。何も起きていなければ、編集は null で、件数は 0。 */
export type IssueChanges = {
  readonly bodyEditedAt: Date | null;
  readonly newComments: number;
  /** 新しいコメントのうち、いちばん新しい作成時刻。なければ null。 */
  readonly latestCommentAt: Date | null;
};

/**
 * コメントが、ファクトリーが書いたものかを答える。
 *
 * ログインしているユーザーが書き、本文がファクトリーの投稿の印で始まるものだけが、ファクトリーのコメントである(`isFactoryPost`)。
 * ほかの人が印で始めたコメントは、ファクトリーのものとしない。印をまねて、変化を隠せないようにするため。
 * ログインしているユーザーが自分で書いたコメントも、ファクトリーのものとしない。
 *
 * @param comment 書いた人と本文。本文は、この判定にだけ使い、外に出さない。
 * @param viewerId ログインしているユーザーの ID。
 */
export function isFactoryComment(
  comment: { readonly author: GithubActor; readonly body: string },
  viewerId: string,
): boolean {
  return isFactoryPost({
    authorIsViewer:
      comment.author.kind === "user" && comment.author.id === viewerId,
    body: comment.body,
  });
}

/**
 * GitHub が返した事実から、監視の起点の後に起きた変化を決める。
 *
 * 起点と同じ時刻のものは、変化に数えない(起点より後のものだけ)。
 *
 * @param since 監視の起点。この時刻より後の編集とコメントだけを数える。
 * @param observed 今の GitHub の事実。
 * @returns 起点より後の編集の時刻(なければ null)と、新しいコメントの数と、いちばん新しい作成時刻(なければ null)。
 */
export function judgeIssueChanges(
  since: Date,
  observed: ObservedIssueChanges,
): IssueChanges {
  const fresh = observed.commentTimes.filter(
    (time) => time.getTime() > since.getTime(),
  );
  const latest = fresh.reduce<Date | null>(
    (best, time) => (best === null || time > best ? time : best),
    null,
  );
  const edited =
    observed.bodyEditedAt !== null &&
    observed.bodyEditedAt.getTime() > since.getTime()
      ? observed.bodyEditedAt
      : null;
  return {
    bodyEditedAt: edited,
    newComments: fresh.length,
    latestCommentAt: latest,
  };
}

/**
 * 変化のうち、いちばん新しい時刻を返す。確認済みにするときに、利用者が見た時刻と比べる。
 *
 * @returns 何も起きていなければ null。
 */
export function latestChangeAt(changes: IssueChanges): Date | null {
  const { bodyEditedAt, latestCommentAt } = changes;
  if (bodyEditedAt === null) return latestCommentAt;
  if (latestCommentAt === null) return bodyEditedAt;
  return bodyEditedAt > latestCommentAt ? bodyEditedAt : latestCommentAt;
}
