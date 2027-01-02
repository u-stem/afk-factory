import type {
  NewChangeRequestEntry,
  NewFindingEntry,
} from "@/server/domain/change-request";
import type {
  ReviewMode,
  ReviewReport,
} from "@/server/domain/pull-request-review";
import type {
  HandoffOutcome,
  HandoffRefusal,
} from "@/server/domain/review-handoff";
import type { ReviewPostState } from "@/server/domain/review-post";

/**
 * 指摘を渡すかを、まだ判断していないレビューの実行1回。
 *
 * レビューのタスクの、いちばん新しい実行で、報告を持つ。判断の記録(`review_handoffs`)がない実行だけが、候補になる。
 * 判断の材料のうち、保存した記録だけで決まるものを持つ。GitHub は読まない。
 */
export type HandoffCandidate = {
  /** レビューの実行の ID。判断の記録の鍵になる。 */
  readonly runId: string;
  /** レビューのタスクの ID。 */
  readonly reviewItemId: string;
  /** レビューした PR。書き先と読み先は、この記録だけで決める。 */
  readonly pullRequest: {
    /** PR の ID(GraphQL のノードの ID)。 */
    readonly id: string;
    /** リポジトリの、GitHub が返した正式な表記。 */
    readonly repository: string;
    /** リポジトリの GitHub の ID(GraphQL のノードの ID)。 */
    readonly repositoryId: string;
    readonly number: number;
    readonly url: string;
  };
  /** 保存した報告。読み戻せなければ null。 */
  readonly report: ReviewReport | null;
  /** 報告の指摘の数。読み戻せなければ 0。 */
  readonly findingCount: number;
  /** レビューの連なりに、ほかの人の文が混ざらないと言えるか。 */
  readonly trusted: boolean;
  /** レビューした PR が許す方式(`PullRequestReviewRecord.allowedMode`)。知らない値は、読むだけとして返す。 */
  readonly allowedMode: ReviewMode;
  /** 投稿の記録の状態。記録がなければ null。 */
  readonly post: ReviewPostState | null;
  /** あとからの投稿を頼んだ印があるか。頼んで、まだ記録がないレビューは、書くのを待つ。 */
  readonly postRequested: boolean;
  /** レビューの実行が終わった時刻。投稿と同じ期間(`POST_WINDOW_MS`)を過ぎたレビューは、渡さない。 */
  readonly finishedAt: Date;
  /** この PR で、これまでに指摘を渡した回数。利用者が付けたラベルのレビューから数える(`findingFixRoundsBefore`)。 */
  readonly rounds: number;
};

/** 指摘を渡す書き込み。 */
export type HandOff = {
  /** 指摘が書かれたレビューの実行。 */
  readonly runId: string;
  /** レビューした PR の ID。上限を数え直すのに使う。 */
  readonly pullRequestId: string;
  /** 渡し先の元のタスク。 */
  readonly workItemId: string;
  /** PR を作った実行。渡し先の依頼が結ぶ。 */
  readonly originRunId: string;
  /** レビューした PR の先頭のコミット。 */
  readonly reviewedHeadSha: string;
  /** 渡す中身。報告の指摘の並びのまま。 */
  readonly entries: readonly NewFindingEntry[];
  /**
   * 新しい依頼を作るときと、ファクトリーが並べた衝突の解消か CI の修正だけの依頼を差し替えるときだけ、`entries` の前に置く中身。失敗か中止の修正の実行の依頼から持ち越す、GitHub のコメントと指摘(`carriedEntries`)。
   * 並んでいる指摘だけの依頼に足すときは、使わない。
   */
  readonly carried: readonly NewChangeRequestEntry[];
  /** 新しい依頼を作るときの、依頼の ID。 */
  readonly newRequestId: string;
  /** 1つの依頼が持てる中身の数。並んでいる依頼に足すときは、すでにある数を引いた分の空きが要る。 */
  readonly maxEntries: number;
  /** PR の自動の修正の上限。 */
  readonly roundLimit: number;
  readonly at: Date;
};

/**
 * `handOff` の結果。
 *
 * - `created`: 新しい依頼を作って、渡した
 * - `appended`: 並んでいる、指摘だけの依頼の末尾に足して、渡した
 * - `replaced`: 並んでいる、ファクトリーが並べた衝突の解消か CI の修正だけの依頼の中身を、指摘に差し替えて、渡した
 * - `already`: すでに判断している。何も書かなかった
 * - `waiting`: 今は渡せないが、待てば渡せる(元のタスクが実行中などか、並んでいる依頼に人の中身か GitHub のコメントがあるか、空きがない)。何も書かなかった。次の回に、もう一度判断する
 * - `refused`: 渡さなかった。理由は、判断として書いた
 */
export type HandOffResult =
  | { readonly kind: "created" | "appended" | "replaced" }
  | { readonly kind: "already" | "waiting" }
  | { readonly kind: "refused"; readonly reason: HandoffRefusal };

/**
 * 判断していない実行を読んだ結果の1行。
 *
 * 行の値が正しくない実行は、`invalid` にして返す。1行の誤りが、ほかの実行の判断を止めないため。
 */
export type UndecidedRead =
  | { readonly kind: "candidate"; readonly candidate: HandoffCandidate }
  | {
      readonly kind: "invalid";
      /** 実行の ID。 */
      readonly runId: string;
      readonly error: unknown;
    };

/**
 * 並んでいる、レビューの指摘だけの依頼と、指摘を書いたレビューの PR。
 *
 * ラベルが今も付いているかを、確かめるのに使う。
 * 指摘を書いたレビューの実行が消えた依頼は、PR を引けない。`reviewItemId` と `pullRequest` が null になる。
 * ラベルを確かめられない依頼なので、始めない側に置く。
 */
type QueuedFindingRequest = {
  /** 並んでいる依頼の ID。 */
  readonly requestId: string;
  /** 指摘を書いたレビューのタスクの ID。プロダクトを引くのに使う。レビューの実行が消えていれば null。 */
  readonly reviewItemId: string | null;
  /** レビューした PR。レビューの実行が消えていれば null。 */
  readonly pullRequest: {
    /** PR の ID(GraphQL のノードの ID)。 */
    readonly id: string;
    readonly number: number;
    readonly url: string;
    /** リポジトリの、GitHub が返した正式な表記。 */
    readonly repository: string;
  } | null;
};

/** レビューの実行の判断の記録。 */
export type HandoffRecord = {
  readonly outcome: HandoffOutcome;
  /** 報告にあった指摘の件数。 */
  readonly findingCount: number;
  readonly decidedAt: Date;
};

/**
 * レビューの指摘を、元のタスクの修正に渡す判断と書き込みの保存先。
 *
 * 判断は、レビューの実行ごとに、1回まで書く(`review_handoffs`)。行がない実行は、まだ判断していない。
 * 「まだ判断していない」ことを、別に持たない。サーバーを起こし直しても、同じ答えになる。
 * 読み戻した行の値が正しくなければ、行の ID を付けた例外にする。一覧は、その行だけを `invalid` にして返す(`UndecidedRead`)。
 */
export interface ReviewHandoffStore {
  /**
   * 判断していないレビューの実行を返す。
   *
   * 次をすべて満たす実行だけを返す。
   * - レビューのタスクが消されておらず、確認待ちか完了か中止である
   * - その実行が、タスクのいちばん新しい実行で、成功で終わり、報告の列を持つ
   * - 判断の記録がない
   * 並びは、実行が終わった古い順にする。値が正しくない行は、`invalid` で返す。
   */
  listUndecided(): readonly UndecidedRead[];

  /**
   * 判断していないレビューの実行を、実行の ID で返す。
   *
   * 条件は `listUndecided` と同じである。GitHub を待った後に、記録の材料(投稿の状態、連なり、渡した回数)を読み直すのに使う。
   *
   * @param runId レビューの実行の ID。
   * @returns 候補。判断した実行と、候補の条件を満たさない実行は undefined。
   */
  findUndecided(runId: string): HandoffCandidate | undefined;

  /**
   * 指摘を渡さないと決めたことを書く。判断の記録がなければ書き、あれば何も書かない。
   *
   * @param runId レビューの実行の ID。
   * @param reason 渡さなかった理由。
   * @param findingCount 報告の指摘の件数。
   * @param at 判断した時刻。
   * @returns 書いたら true。すでに判断していたら false。
   */
  refuse(
    runId: string,
    reason: HandoffRefusal,
    findingCount: number,
    at: Date,
  ): boolean;

  /**
   * 指摘を、元のタスクの依頼にして渡す。
   *
   * 1つの同期のトランザクションで、次の順に確かめて書く。確かめに外れたら、渡さない理由を判断として書く。待てば渡せるときは、何も書かない(`waiting`)。
   * 1. 判断の記録がないこと。あれば `already`
   * 2. 元のタスクが、消えていないこと。完了、中止、失敗なら `origin_not_in_review`。確認待ちでなければ、待つ
   * 3. 並んでいる依頼が、同じ PR を作った実行を指すこと(`not_current_pull_request`)
   * 4. ファクトリーが最後に push したコミットが、レビューした版であること(`head_moved`)
   * 5. PR の自動の修正が、上限に達していないこと(`limit_reached`)
   * 6. 並んでいる依頼に、中身の数だけの空きがあること。足りなければ、待つ
   * 並んでいる依頼があれば、末尾に足す。なければ、新しい依頼を作る。中身は、指摘1件につき1件で、出どころ(`review_finding`)を、同じトランザクションで書く。
   * 並んでいる依頼が、ファクトリーが並べた衝突の解消(`auto_conflict`)か落ちた CI の修正(`auto_ci`)だけなら、待たずに、その中身を指摘に差し替える(`replaced`)。その依頼は、指摘の扱いが決まるまで始まらないので、互いに待ち続けるため。衝突か CI の失敗が残れば、修正の後に、また並べる。
   * 差し替えた CI の修正が指していた失敗は、同じトランザクションで、見つけた所(`detected`)に戻す。
   * 並んでいる依頼に、同じ版(`reviewedHeadSha`)の、前のレビューの指摘があれば、足す前に消す。やり直したレビューが、同じ指摘を、重ねて並べないため。空きは、消した後の数で決める。
   * 判断の記録(`handed_off`)も、同じトランザクションで書く。
   * 呼ぶ側は、GitHub を待った後に、この関数だけを呼ぶ。待つ間に、元のタスクが動いたかもしれないため。
   *
   * @param input 渡す内容。
   */
  handOff(input: HandOff): HandOffResult;

  /**
   * 並んでいる依頼のうち、レビューの指摘だけでできたものを返す。
   *
   * 取り下げた依頼と、実行を始めた依頼は含めない。指摘を書いたレビューの実行が、完全に消えた依頼(出どころの実行が NULL)は含めない。PR を引けないため。
   * 依頼ごとに1件。指摘が複数のレビューにまたがるときは、どれか1つのレビューの PR を返す。1つの依頼の指摘は、同じ PR のものである。
   */
  listQueuedFindingRequests(): readonly QueuedFindingRequest[];

  /**
   * レビューの実行の判断を返す。
   *
   * @param runId レビューの実行の ID。
   * @returns 判断。まだなければ undefined。
   */
  findByRunId(runId: string): HandoffRecord | undefined;

  /**
   * タスクの実行の判断を、実行の ID ごとに返す。判断していない実行は含めない。
   *
   * 状況のタブが、レビューの実行の下に、渡したか渡さなかったかを1行で出すのに使う。
   *
   * @param workItemId レビューのタスクの ID。
   */
  listByWorkItem(workItemId: string): ReadonlyMap<string, HandoffRecord>;
}
