import type { ReplyIgnoreReason } from "@/server/domain/review-reply";

/**
 * 返信を読む対象の、結果が出たレビュー1件。
 *
 * タスクが確認待ちで、直近のレビューの投稿が「送った」(`posted`)状態のものだけが対象になる。
 * 下書きは、あなたが送ったと読み戻すまで、対象にならない。
 */
export type ReplyTarget = {
  /** PR の ID(GraphQL のノードの ID)。 */
  readonly pullRequestId: string;
  /** PR のあるリポジトリの、GitHub が返した正式な表記(`owner/name`)と番号。 */
  readonly repository: string;
  readonly number: number;
  readonly workItemId: string;
  /** 直近のレビューの記録の ID。 */
  readonly reviewId: string;
  /** この PR にファクトリーが書いた、行のコメントの ID(どの投稿のものも含む)。返信が、この指摘のスレッドの下にあるかを見分ける。 */
  readonly rootIds: ReadonlySet<string>;
  /**
   * ファクトリーが、片づいたと判断して解決したスレッドの、最初のコメントの ID。
   * ファクトリー自身の記録(`ReviewThreadResolveStore`)から読む。解決したのが、ファクトリーでも人でも、同じアカウントなので、GitHub の `resolvedBy` では見分けない。
   * 解決済みでも、まだ見ていない返信を数えるかを決めるために使う(`isReplyCandidate`)。人が解決したスレッドは、含まない。
   */
  readonly factoryResolved: ReadonlySet<string>;
  /** 続いている、`reply` の実行の数(`replyStreak`)。 */
  readonly streak: number;
};

/** 返信1つについて決めたこと。 */
export type ReplyDecision = {
  /** 返信の ID(GraphQL のノードの ID)。 */
  readonly id: string;
  /** 返信があるスレッドの、最初のコメントの ID。 */
  readonly reviewCommentId: string;
  readonly createdAt: Date;
  readonly authorIsViewer: boolean;
  /** 書いた人のログイン名。書いた人が分からないときは null。 */
  readonly authorLogin: string | null;
  readonly outcome:
    | {
        readonly kind: "counted";
        readonly body: string;
        /** 返信があるスレッドの、ファイルのパスと行。読めなかったときは null。 */
        readonly path: string | null;
        readonly line: number | null;
      }
    | { readonly kind: "ignored"; readonly reason: ReplyIgnoreReason };
};

/**
 * `record` の答え。
 *
 * - `recorded`: 決めたことを書いた
 * - `started`: 決めたことを書き、タスクを着手待ちに戻して、再レビューを始めた
 * - `item_moved`: 再レビューを始めようとしたが、タスクが確認待ちでなくなっていたので、何も書かなかった
 */
type RecordRepliesOutcome = "recorded" | "started" | "item_moved";

/**
 * ファクトリーの指摘への返信の記録の保存先。
 *
 * 見た返信は、数えたものも数えなかったものも、すべて書く。1つの返信が、2回、再レビューを始めないため。
 */
export interface ReviewReplyStore {
  /**
   * 返信を読む対象のレビューを返す。
   *
   * 次をすべて満たすタスクの、直近のレビューである。
   * - PR から足した、レビューのタスクである
   * - 状態が、確認待ちで、削除の印がない
   * - PR のリポジトリが、今も、生きているプロダクトに登録されている
   * - タスクの直近のレビューの投稿が、送った状態(`posted`)である
   * 並びは、タスクの並び順にする。行に正しくない値(知らないきっかけ)があれば、例外を投げる。
   */
  listTargets(): readonly ReplyTarget[];

  /**
   * ファクトリーが解決したスレッドが、開き直されたことを書く。人が開き直した後に、人が解決し直しても、ファクトリーが解決したものとして、返信を数えないようにするため。
   *
   * スレッドの解決の記録(理由がない `resolved`)の理由を、解決済みだった(`already_resolved`)に書き換える。時刻と、状態は、変えない。
   * ファクトリーが解決していないスレッドは、何も書かない。
   *
   * @param rootIds スレッドの最初のコメントの ID。
   */
  forgetFactoryResolved(rootIds: readonly string[]): void;

  /**
   * 見た返信を、ID で引く。
   *
   * @param ids 返信の ID(GraphQL のノードの ID)。
   * @returns 見たことがある返信の ID。
   */
  findSeen(ids: readonly string[]): ReadonlySet<string>;

  /**
   * ファクトリーが、スレッドに書いた返信を、ID で引く。
   *
   * 受け取り記録(`github_comments`)の、ファクトリーが投稿した返信(`factory_posted`)である。
   * ファクトリーを動かすアカウントが替わった後も、前のアカウントで書いた返信を、人の返信と見分けるために使う。
   *
   * @param ids 返信の ID(GraphQL のノードの ID)。
   * @returns ファクトリーが書いた返信の ID。
   */
  findFactoryPosted(ids: readonly string[]): ReadonlySet<string>;

  /**
   * 返信について決めたことを書く。再レビューを始めるときは、同じトランザクションで、タスクを着手待ちに戻す。
   *
   * 始めるときは、タスクが確認待ちで、削除の印がないことを確かめる。確かめに通らなければ、何も書かずに `item_moved` を返す。
   * 始めたときは、履歴の理由は `rereview`、ファクトリーが移したものとして残し、PR に、受け取り待ちの再レビュー(`reply`)を書く。
   * すでに書いた返信は、書き直さない。
   *
   * @param input `start` は、再レビューを始めるか。始めるときだけ、`workItemId` のタスクを移す。
   */
  record(input: {
    readonly pullRequestId: string;
    readonly workItemId: string;
    readonly decisions: readonly ReplyDecision[];
    readonly start: boolean;
    readonly at: Date;
  }): RecordRepliesOutcome;
}
