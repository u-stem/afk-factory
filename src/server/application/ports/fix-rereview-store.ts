import type {
  FixRereviewOutcome,
  FixRereviewRefusal,
  LightFixFacts,
} from "@/server/domain/finding-fix-rereview";
import type { WorkItemStatus } from "@/server/domain/work-item";

/**
 * 修正の実行が push した後の再レビューを、まだ判断していない、渡した指摘1回分。
 *
 * 渡した指摘を運んだ修正の実行が、成功して push した、指摘を書いたレビューの実行である。
 * 判断の記録(`review_handoffs` の `fix_rereview_outcome`)がないものだけが、候補になる。
 * 判断の材料のうち、保存した記録だけで決まるものを持つ。GitHub は読まない。
 */
export type FixRereviewCandidate = {
  /** 指摘を書いたレビューの実行の ID。判断の記録の鍵になる。 */
  readonly reviewRunId: string;
  /** レビューのタスクの ID。 */
  readonly reviewItemId: string;
  /** レビューのタスクの状態。 */
  readonly reviewStatus: WorkItemStatus;
  /** 指摘を書いたレビューが、レビューのタスクのいちばん新しい実行で、PR の今のレビューのタスクの実行か。 */
  readonly currentReview: boolean;
  /** レビューした PR。読み先は、この記録だけで決める。 */
  readonly pullRequest: {
    /** PR の ID(GraphQL のノードの ID)。 */
    readonly id: string;
    /** リポジトリの、GitHub が返した正式な表記。 */
    readonly repository: string;
    readonly number: number;
    readonly url: string;
  };
  /** 指摘を運んだ修正の実行。複数あれば、終わりの新しいもの。 */
  readonly fixRun: {
    readonly id: string;
    /** 修正の実行が push したコミット。 */
    readonly pushedSha: string;
    /** 修正の実行が終わった時刻。 */
    readonly finishedAt: Date;
  };
  /** 修正の実行を持つ、元のタスクの状態。元のタスクが消えていれば null。 */
  readonly originStatus: WorkItemStatus | null;
  /** 指摘を書いたレビューの報告にあった指摘の件数。 */
  readonly findingCount: number;
  /** 再レビューを省いてよいかを決める材料。 */
  readonly lightFix: LightFixFacts;
};

/**
 * 判断していない指摘を読んだ結果の1行。
 *
 * 行の値が正しくない指摘は、`invalid` にして返す。1行の誤りが、ほかの指摘の判断を止めないため。
 */
export type FixRereviewRead =
  | { readonly kind: "candidate"; readonly candidate: FixRereviewCandidate }
  | {
      readonly kind: "invalid";
      /** 指摘を書いたレビューの実行の ID。 */
      readonly reviewRunId: string;
      readonly error: unknown;
    };

/**
 * `start` の結果。
 *
 * - `started`: 判断を書き、レビューのタスクを着手待ちに戻して、再レビューを始めた
 * - `already`: すでに判断している。何も書かなかった
 * - `item_moved`: レビューのタスクが、確認待ちでなくなっていた。何も書かなかった
 */
type StartFixRereviewResult = "started" | "already" | "item_moved";

/**
 * `finishWithoutRereview` の結果。
 *
 * - `finished`: 判断を書き、レビューのタスクを完了にした
 * - `already` と `item_moved` は、`start` と同じである
 */
type FinishWithoutRereviewResult = "finished" | "already" | "item_moved";

/**
 * 省いて完了にした再レビュー1回分。人が、もう一度レビューすることを頼める候補である。
 *
 * 判断の材料のうち、保存した記録だけで決まるものを持つ。
 */
export type SkippedRereview = Pick<
  FixRereviewCandidate,
  "reviewRunId" | "reviewItemId" | "currentReview" | "pullRequest"
> & {
  /** 省く判断の元になった修正の実行。 */
  readonly fixRun: { readonly id: string; readonly pushedSha: string };
  /**
   * PR が、修正の後にマージされたか閉じられたと、ファクトリーが取り込んでいるか。
   * 取り込んでいない終わりは、記録では分からないので偽である。
   */
  readonly pullRequestEnded: boolean;
};

/**
 * `restart` の結果。
 *
 * - `started`: 判断を書き換え、レビューのタスクを着手待ちに戻して、再レビューを始めた
 * - `already`: 省いた判断が、もう残っていない。何も書かなかった
 * - `item_moved`: レビューのタスクが、完了でなくなっていた。何も書かなかった
 */
type RestartFixRereviewResult = "started" | "already" | "item_moved";

/**
 * 渡した指摘の、修正の実行が push した後の再レビューの状態。
 *
 * - `pending`: 修正の実行が push した。再レビューをまだ判断していない
 * - `decided`: 判断した。始めたとき(`started`)と、始めなかった理由
 * - `invalid`: 行の値が正しくない。1行の誤りで、ほかの実行の状態まで読めなくならないように、例外を投げずに `error` で返す
 * 渡していない指摘と、修正の実行がまだ push していない指摘は、持たない。
 */
export type FixRereviewState =
  | { readonly kind: "pending" }
  | { readonly kind: "decided"; readonly outcome: FixRereviewOutcome }
  | { readonly kind: "invalid"; readonly error: Error };

/**
 * 修正の実行が push した後の再レビューの、判断と書き込みの保存先。
 *
 * 判断は、指摘を渡した判断(`review_handoffs`)の行に、1回まで書く。判断がない行は、まだ判断していない。
 * 「まだ判断していない」ことを、別に持たない。サーバーを起こし直しても、同じ答えになる。
 * 読み戻した行の値が正しくなければ、行の ID を付けた例外にする。
 */
export interface FixRereviewStore {
  /**
   * 判断していない、渡した指摘を返す。
   *
   * 次をすべて満たす指摘だけを返す。
   * - 渡した(`handed_off`)指摘で、判断の記録(`fix_rereview_outcome`)がない
   * - レビューのタスクが、消されていない
   * - 指摘を運んだ修正の実行が、成功で終わり、push したコミットの記録がある
   * 並びは、修正の実行が終わった古い順にする。値が正しくない行は、`invalid` で返す。
   */
  listUndecided(): readonly FixRereviewRead[];

  /**
   * 判断していない指摘を、レビューの実行の ID で返す。
   *
   * 条件は `listUndecided` と同じである。GitHub を待った後に、記録の材料を読み直すのに使う。
   *
   * @param reviewRunId 指摘を書いたレビューの実行の ID。
   * @returns 候補。判断した指摘と、候補の条件を満たさない指摘は undefined。値が正しくなければ例外を投げる。
   */
  findUndecided(reviewRunId: string): FixRereviewCandidate | undefined;

  /**
   * 再レビューを始めないと決めたことを書く。判断の記録がなければ書き、あれば何も書かない。
   *
   * @param input `reviewRunId` は指摘を書いたレビューの実行。`fixRunId` は、判断の元になった修正の実行。
   * @returns 書いたら true。すでに判断していたら false。
   */
  refuse(input: {
    readonly reviewRunId: string;
    readonly fixRunId: string;
    readonly reason: FixRereviewRefusal;
    readonly at: Date;
  }): boolean;

  /**
   * 再レビューを省いて、レビューのタスクを完了にする。
   *
   * 1つの同期のトランザクションで、次を行う。確かめに外れたら、何も書かない。
   * 1. 判断の記録がないこと。あれば `already`
   * 2. レビューのタスクが、確認待ちで、消えていないこと。違えば `item_moved`
   * 3. タスクを完了にする。履歴の理由は `review_nits_fixed`、ファクトリーが移したものとして残す
   * 4. 判断(`nits_fixed`)と、元になった修正の実行を書く
   * 省いてよいかは、呼ぶ側が決める(`canSkipFixRereview`)。
   */
  finishWithoutRereview(input: {
    readonly reviewRunId: string;
    readonly fixRunId: string;
    readonly reviewItemId: string;
    readonly at: Date;
  }): FinishWithoutRereviewResult;

  /**
   * 再レビューを始める。
   *
   * 1つの同期のトランザクションで、次を行う。確かめに外れたら、何も書かない。
   * 1. 判断の記録がないこと。あれば `already`
   * 2. レビューのタスクが、確認待ちで、消えていないこと。違えば `item_moved`
   * 3. タスクを着手待ちに戻す。履歴の理由は `rereview`、ファクトリーが移したものとして残す
   * 4. PR に、受け取り待ちの再レビュー(`fix`)を書く
   * 5. 判断(`started`)と、元になった修正の実行を書く
   * 呼ぶ側は、GitHub を待った後に、この関数だけを呼ぶ。待つ間に、タスクが動いたかもしれないため。
   *
   * @param input `pullRequestId` は PR の ID。
   */
  start(input: {
    readonly reviewRunId: string;
    readonly fixRunId: string;
    readonly reviewItemId: string;
    readonly pullRequestId: string;
    readonly at: Date;
  }): StartFixRereviewResult;

  /**
   * 再レビューを省いて完了にしたレビューのタスクの、省いた判断を返す。
   *
   * タスクが、消されていない完了で、完了の理由が `review_nits_fixed` で、省いた判断(`nits_fixed`)と、push した修正の実行の記録が残っているときだけ返す。
   *
   * @param reviewItemId レビューのタスクの ID。
   */
  findSkipped(reviewItemId: string): SkippedRereview | undefined;

  /**
   * 省いた再レビューを、人の頼みで始める。
   *
   * 書くものは `start` と同じで、次だけが違う。確かめに外れたら、何も書かない。
   * - 省いた判断(`nits_fixed`)があることを確かめ、`started` に書き換える。省いた記録を、二度使わないため
   * - タスクを、完了から着手待ちに戻す。履歴の理由は `rereview_requested`、人が移したものとして残す
   *
   * @param input `pullRequestId` は PR の ID。
   */
  restart(input: {
    readonly reviewRunId: string;
    readonly fixRunId: string;
    readonly reviewItemId: string;
    readonly pullRequestId: string;
    readonly at: Date;
  }): RestartFixRereviewResult;

  /**
   * レビューのタスクの実行ごとの、修正の後の再レビューの状態を返す。持たない実行は含めない。
   *
   * 状況のタブが、レビューの実行の下に、再レビューを始めたか、始めなかった理由か、待っていることを1行で出すのに使う。
   * 値が正しくない行は、行の ID を付けた例外を、その実行の `invalid` で返す。扱いは、呼ぶ側が決める。
   *
   * @param workItemId レビューのタスクの ID。
   */
  listByWorkItem(workItemId: string): ReadonlyMap<string, FixRereviewState>;
}
