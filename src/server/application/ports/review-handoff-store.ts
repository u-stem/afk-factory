import type { NewFindingEntry } from "@/server/domain/change-request";
import type { ReviewReport } from "@/server/domain/pull-request-review";
import type {
  HandoffOutcome,
  HandoffRefusal,
} from "@/server/domain/review-handoff";
import type { ReviewPostState } from "@/server/domain/review-post";

/**
 * 指摘を渡すかを、まだ判断していないレビューの実行1回。
 *
 * レビューの項目の、いちばん新しい実行で、報告を持つ。判断の記録(`review_handoffs`)がない実行だけが、候補になる。
 * 判断の材料のうち、保存した記録だけで決まるものを持つ。GitHub は読まない。
 */
export type HandoffCandidate = {
  /** レビューの実行の ID。判断の記録の鍵になる。 */
  readonly runId: string;
  /** レビューの項目の ID。 */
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
  /** 投稿の記録の状態。記録がなければ null。 */
  readonly post: ReviewPostState | null;
  /** この PR で、これまでに指摘を渡した回数。利用者が付けたラベルのレビューから数える(`findingFixRounds`)。 */
  readonly rounds: number;
};

/** 指摘を渡す書き込み。 */
export type HandOff = {
  /** 指摘が書かれたレビューの実行。 */
  readonly runId: string;
  /** レビューした PR の ID。上限を数え直すのに使う。 */
  readonly pullRequestId: string;
  /** 渡し先の元の項目。 */
  readonly workItemId: string;
  /** PR を作った実行。渡し先の依頼が結ぶ。 */
  readonly originRunId: string;
  /** レビューした PR の先頭のコミット。 */
  readonly reviewedHeadSha: string;
  /** 渡す中身。報告の指摘の並びのまま。 */
  readonly entries: readonly NewFindingEntry[];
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
 * - `appended`: 並んでいる依頼の末尾に足して、渡した
 * - `already`: すでに判断している。何も書かなかった
 * - `refused`: 渡さなかった。理由は、判断として書いた
 */
export type HandOffResult =
  | { readonly kind: "created" | "appended" }
  | { readonly kind: "already" }
  | { readonly kind: "refused"; readonly reason: HandoffRefusal };

/** レビューの実行の判断の記録。 */
export type HandoffRecord = {
  readonly outcome: HandoffOutcome;
  /** 報告にあった指摘の件数。 */
  readonly findingCount: number;
  readonly decidedAt: Date;
};

/**
 * レビューの指摘を、元の項目の修正に渡す判断と書き込みの保存先。
 *
 * 判断は、レビューの実行ごとに、1回まで書く(`review_handoffs`)。行がない実行は、まだ判断していない。
 * 「まだ判断していない」ことを、別に持たない。サーバーを起こし直しても、同じ答えになる。
 * 読み戻した行の値が正しくなければ、行の ID を付けた例外を投げる。
 */
export interface ReviewHandoffStore {
  /**
   * 判断していないレビューの実行を返す。
   *
   * 次をすべて満たす実行だけを返す。
   * - レビューの項目が消されておらず、確認待ちか完了か中止である
   * - その実行が、項目のいちばん新しい実行で、成功で終わり、報告の列を持つ
   * - 判断の記録がない
   * 並びは、実行が終わった古い順にする。
   */
  listUndecided(): readonly HandoffCandidate[];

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
   * 指摘を、元の項目の依頼にして渡す。
   *
   * 1つの同期のトランザクションで、次の順に確かめて書く。確かめに外れたら、渡さない理由を判断として書く。
   * 1. 判断の記録がないこと。あれば `already`
   * 2. 元の項目が、確認待ちで、消えていないこと(`origin_not_in_review`)
   * 3. 並んでいる依頼が、同じ PR を作った実行を指すこと(`not_current_pull_request`)
   * 4. ファクトリーが最後に push したコミットが、レビューした版であること(`head_moved`)
   * 5. PR の自動の修正が、上限に達していないこと(`limit_reached`)
   * 6. 並んでいる依頼に、中身の数だけの空きがあること(`request_full`)
   * 並んでいる依頼があれば、末尾に足す。なければ、新しい依頼を作る。中身は、指摘1件につき1件で、出どころ(`review_finding`)を、同じトランザクションで書く。
   * 判断の記録(`handed_off`)も、同じトランザクションで書く。
   * 呼ぶ側は、GitHub を待った後に、この関数だけを呼ぶ。待つ間に、元の項目が動いたかもしれないため。
   *
   * @param input 渡す内容。
   */
  handOff(input: HandOff): HandOffResult;

  /**
   * レビューの実行の判断を返す。
   *
   * @param runId レビューの実行の ID。
   * @returns 判断。まだなければ undefined。
   */
  findByRunId(runId: string): HandoffRecord | undefined;

  /**
   * 作業項目の実行の判断を、実行の ID ごとに返す。判断していない実行は含めない。
   *
   * 状況のタブが、レビューの実行の下に、渡したか渡さなかったかを1行で出すのに使う。
   *
   * @param workItemId レビューの項目の ID。
   */
  listByWorkItem(workItemId: string): ReadonlyMap<string, HandoffRecord>;
}
