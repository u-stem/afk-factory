import type {
  NewChangeRequestEntry,
  NewGithubEntry,
} from "@/server/domain/change-request";
import type { GithubCommentKind } from "@/server/domain/github-comment";

/** 受け取り記録に書く、見送ったコメント1件。 */
export type SkippedComment = {
  readonly kind: GithubCommentKind;
  /** コメントの ID(GraphQL のノードの ID)。 */
  readonly nodeId: string;
};

/**
 * GitHub のコメントを依頼にする書き込み。
 *
 * `entries` は GitHub のコメントの中身で、古い順に並べる。
 * `carried` は、`entries` の前に置く中身である。新しい依頼を作るときと、ファクトリーが並べた、落ちた CI の修正だけの依頼に足すときだけ渡す。
 */
export type ReceiveComments = {
  readonly workItemId: string;
  /** コメントがある PR を作った実行。 */
  readonly originRunId: string;
  /** 新しい依頼を作るときの、依頼の ID と時刻。 */
  readonly newRequest: { readonly id: string; readonly requestedAt: Date };
  /** 前の実行が答えなかった GitHub のコメントなどの写し。受け取るコメントの前に置く。並んでいる依頼があれば、その末尾に、受け取るコメントと一緒に足す。空でないときは、中身の数に入れる。 */
  readonly carried: readonly NewChangeRequestEntry[];
  /** 受け取るコメントの中身。古い順に並べる。 */
  readonly entries: readonly NewGithubEntry[];
  /** 1つの依頼が持てる中身の数。並んでいる依頼に足すときは、すでにある数を引いた分だけ足す。 */
  readonly maxEntries: number;
  readonly at: Date;
};

/**
 * `receive` の結果。
 *
 * - `created`: 新しい依頼を作った
 * - `appended`: 並んでいる依頼に足した
 * - `none`: 何も書かなかった。記録に載っているか、依頼に空きがない
 * - `refused`: 書かなかった。確認待ちでなくなったか、並んでいる依頼が別の PR のものである
 */
export type ReceiveOutcome =
  | {
      readonly kind: "created" | "appended";
      /** 依頼にしたコメントの ID(GraphQL のノードの ID)。古い順。 */
      readonly nodeIds: readonly string[];
    }
  | { readonly kind: "none" | "refused" };

/**
 * GitHub のコメントの受け取りの保存先。
 *
 * 受け取り記録(`github_comments`)と、受け取りを初めて動かした時刻と、依頼への書き込みを持つ。
 */
export interface CommentIntakeStore {
  /**
   * 受け取りを初めて動かした時刻を返す。まだ書いていなければ、`now` を書いて返す。
   *
   * 一度書いた時刻は変えない。この時刻より前に書かれたコメントは受け取らない。
   */
  enabledAt(now: Date): Date;

  /** 受け取り記録にあるコメントの ID を返す。受け取ったコメントも、見送ったコメントも含む。 */
  findSeen(nodeIds: readonly string[]): ReadonlySet<string>;

  /**
   * コメントを、見送ったものとして受け取り記録に書く。記録にあるコメントは書き直さない。
   *
   * @param comments 見送るコメント。
   * @param originRunId コメントがある PR を作った実行。
   * @param at 見た時刻。
   */
  recordSkipped(
    comments: readonly SkippedComment[],
    originRunId: string,
    at: Date,
  ): void;

  /**
   * コメントを、依頼にして書く。
   *
   * 1つの同期のトランザクションで、次の順に確かめて書く。
   * 1. 作業項目が確認待ちで、消えていないことを確かめる。確認待ちでなければ `refused`
   * 2. 並んでいる依頼があれば、それに足す。別の PR の依頼なら `refused`。なければ、新しい依頼を作る
   * 3. 受け取り記録にないコメントだけを、空きの数まで、古い順に書く。記録には `ingested` で書く
   *
   * 書くコメントがなければ、依頼は作らず、何も書かない。
   * 呼ぶ側は、GitHub への問い合わせを待った後に、この関数だけを呼ぶ。待ちの間に、依頼が実行を始めていることがあるため。
   * 実行を始めた依頼は、並んでいる依頼ではないので、足さない。
   */
  receive(input: ReceiveComments): ReceiveOutcome;
}
