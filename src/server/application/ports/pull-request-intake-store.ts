import type { IssueDisposition } from "@/server/domain/issue-intake";
import type { PullRequestDeclineReason } from "@/server/domain/pull-request-intake";
import type { NewWorkItem } from "@/server/domain/work-item";

/** 扱いを決めた PR の記録。 */
export type PullRequestRecord = {
  readonly disposition: IssueDisposition;
  /** 断った理由。タスクにした PR は null。 */
  readonly declineReason: PullRequestDeclineReason | null;
  /** 確かめたラベルの出来事の時刻。出来事が読めなかったときは null。 */
  readonly triggeredAt: Date | null;
  /** タスクにした PR の、タスクの ID。断った PR と、タスクを完全に消した後は null。 */
  readonly workItemId: string | null;
};

/** 着手の準備が読む、レビューする PR。場所に、ラベルを付けたときの先頭を足す。 */
export type PullRequestTarget = PullRequestLocation & {
  /** ラベルを付けた(同意した)ときの PR の先頭のコミット。分からなければ null。 */
  readonly headShaAtLabel: string | null;
  /**
   * PR の記録が、別のタスクに結び直されているか。
   *
   * ラベルの付け直しで、完了したタスクの代わりに新しいタスクができると、記録は新しいタスクに結ばれる。
   * 前のタスクを、削除から戻して着手しても、その PR は、新しいタスクがレビューする。
   */
  readonly superseded: boolean;
  /**
   * 再レビューを始めたきっかけで、まだ実行の準備が受け取っていないもの。`reply` は指摘への返信、`relabel` はラベルの付け直し。
   * 着手待ちのタスクが、再レビューを待っているかを、画面が言うのに使う。待っていなければ null。
   * 記録が別のタスクに結び直されている(`superseded`)ときは、待っているのは新しいタスクなので、null である。
   */
  readonly rereviewPending: "reply" | "relabel" | "fix" | null;
  /**
   * 実行が進んでいる間に受けたラベルの付け直しが、まだ再レビューになっていないか(`startPendingRelabels` が始めるまで残っている)。
   * 確認待ちのタスクが、再レビューを待っていることを、画面が言うのに使う。
   */
  readonly relabelKept: boolean;
};

/** 記録する PR の場所。リポジトリの名前と ID は、GitHub が読んだときに返した値である。 */
export type PullRequestLocation = {
  /** PR の ID(GraphQL のノードの ID)。 */
  readonly id: string;
  /** リポジトリの、GitHub が返した正式な表記(`owner/name`)。 */
  readonly repository: string;
  /** リポジトリの GitHub の ID(GraphQL のノードの ID)。 */
  readonly repositoryId: string;
  readonly number: number;
  readonly url: string;
};

/** 同じ PR のレビューのタスクと、その PR の記録が持つリポジトリの ID。 */
export type ReviewItemOfPullRequest = {
  readonly workItemId: string;
  /** リポジトリの GitHub の ID(GraphQL のノードの ID)。 */
  readonly repositoryId: string;
};

/** 着手していない、PR から足したレビューのタスク。PR が閉じられたかを確かめる対象になる。 */
export type UnstartedReviewItem = {
  /** PR の ID(GraphQL のノードの ID)。 */
  readonly pullRequestId: string;
  /** PR のあるリポジトリと番号。ログに出す。 */
  readonly repository: string;
  readonly number: number;
  readonly workItemId: string;
  /** 今の状態。中止に移すときの、元の状態になる。 */
  readonly status: "todo" | "on_hold";
};

/**
 * 結果が出た、PR から足したレビューのタスク。PR が閉じられたかを確かめる対象になる。
 *
 * 確認待ちのタスクと、再レビューを待っている(着手待ちか保留で、結果が出た実行がすでにある)タスクである。
 */
export type ReportedReviewItem = {
  /** PR の ID(GraphQL のノードの ID)。 */
  readonly pullRequestId: string;
  /** PR のあるリポジトリと番号。ログに出す。 */
  readonly repository: string;
  readonly number: number;
  readonly workItemId: string;
  /** 今の状態。完了に移すときの、元の状態になる。 */
  readonly status: "reported" | "todo" | "on_hold";
};

/**
 * ラベルの付け直しを、記録に当てた結果。
 *
 * - `unchanged`: タスクにした記録がないので、何も書かなかった
 * - `renewed`: タスクが着手待ち、保留、失敗、中止なので、同意を書き換えた
 * - `rereview`: タスクが確認待ちなので、同意を書き換え、着手待ちに戻して、再レビューを始めた
 * - `touched`: タスクが進行中か一時停止なので、同意は書き換えず、付け直しを残した(`startPendingRelabels` が、実行の後に始める)
 * - `replaced`: タスクが完了か削除なので、新しいタスクに結び直した
 * - `needs_replacement`: タスクが完了か削除なので、新しいタスクが要る。何も書かなかった
 */
export type RelabelOutcome =
  | "unchanged"
  | "renewed"
  | "rereview"
  | "touched"
  | "replaced"
  | "needs_replacement";

/**
 * PR をレビューのタスクにした結果。
 *
 * - `added`: タスクと記録を書いた
 * - `already_added`: 記録が、すでにタスクにしたことを表していたので、何も書かなかった
 */
type AddPullRequestOutcome = "added" | "already_added";

/**
 * PR の扱いの保存先。
 *
 * PR 1つに、記録は1行までである。タスクにした PR(`added`)の記録は、書き換えない。
 */
export interface PullRequestIntakeStore {
  /**
   * 記録を、PR の ID で引く。記録のない PR は含めない。
   *
   * @param ids PR の ID。
   */
  findRecords(ids: readonly string[]): ReadonlyMap<string, PullRequestRecord>;

  /**
   * タスクの元になった PR を返す。
   *
   * タスクを完全に消した後や、PR から足したタスクでなければ、記録は結ばれていないので、undefined を返す。
   * 記録が別のタスクに結び直されていても、このタスクのレビューの記録があれば、その PR を返し、`superseded` を真にする。
   *
   * @param workItemId タスクの ID。
   */
  findByWorkItem(workItemId: string): PullRequestTarget | undefined;

  /**
   * リポジトリの表記と番号が同じ PR の、レビューのタスクを返す。
   *
   * タスクを結んでいる記録の項目と、記録が別のタスクに結び直される前に、その PR をレビューしたタスク(レビューの記録をたどる)を含める。
   * 削除の印のあるタスクも含めるので、呼ぶ側がタスクを読んで、削除したタスクを除く。
   * リポジトリの表記は、大文字と小文字を区別しない。GitHub の ID の一致は、呼ぶ側が確かめる。
   * 並びは決めない。
   *
   * @param repository リポジトリの表記(`owner/name`)。
   * @param number PR の番号。
   */
  listReviewItems(
    repository: string,
    number: number,
  ): readonly ReviewItemOfPullRequest[];

  /**
   * PR を断ったと記録する。
   *
   * 記録がなければ足す。断った記録があれば、新しい値に書き換える。タスクにした記録は、書き換えない。
   *
   * @param pullRequest 断った PR。
   * @param decision 断った理由と、確かめたラベルの出来事の時刻と、決めた時刻。
   */
  recordDeclined(
    pullRequest: PullRequestLocation,
    decision: {
      readonly reason: PullRequestDeclineReason;
      readonly triggeredAt: Date | null;
      readonly at: Date;
    },
  ): void;

  /**
   * PR をレビューのタスクにする。タスクと記録を、1つのトランザクションで書く。
   *
   * 途中で止まっても、タスクだけが残ることはない。同じ PR から、タスクが2つできない。
   * 記録がすでにタスクにしたことを表していれば、何も書かずに `already_added` を返す。
   * 断った記録があれば、タスクにした記録に書き換える。
   *
   * @param input 足すタスク(状態と入口は決めてある)と、その元の PR と、確かめたラベルの出来事の時刻と、同意した先頭のコミット(同意できなければ null)と、決めた時刻。
   */
  addItem(input: {
    readonly item: NewWorkItem;
    readonly pullRequest: PullRequestLocation;
    readonly triggeredAt: Date;
    readonly headSha: string | null;
    readonly at: Date;
  }): AddPullRequestOutcome;

  /**
   * タスクにした PR に、ラベルが付け直されたことを、記録に当てる。
   *
   * ラベルを付け直すことは、そのときの先頭のコミットへの、新しい同意である。タスクの状態で、当て方を変える。
   * - 着手待ち、保留、失敗、中止: 同意を書き換える。やり直すのは、「やり直す」の操作である
   * - 確認待ち: 同意を書き換え、ファクトリーが着手待ちに戻して、再レビューを始める(履歴の理由は `rereview`、きっかけは `relabel`)
   * - 進行中、一時停止: ラベルの時刻を書き換え、付け直しを受けたことと、同意する先頭のコミットを残す。同意は、書き換えない。実行の後に、`startPendingRelabels` が再レビューを始める
   * - 完了、削除したタスク、タスクを完全に消した後: 新しいタスク(`replacement`)を足し、記録を新しいタスクに結び直す。前のタスクの実行と結果は、前のタスクに残る
   * 新しいタスクが要るのに `replacement` がなければ、何も書かずに `needs_replacement` を返す。
   * 状態の確かめと書き込みは、1つのトランザクションで行う。
   *
   * @param pullRequestId PR の ID。
   * @param input 付け直したラベルの出来事の時刻と、同意した先頭のコミット(同意できなければ null)と、決めた時刻と、新しいタスクが要るときに足すタスク(なければ null)。
   */
  relabel(
    pullRequestId: string,
    input: {
      readonly triggeredAt: Date;
      readonly headSha: string | null;
      readonly at: Date;
      readonly replacement: NewWorkItem | null;
    },
  ): RelabelOutcome;

  /**
   * 実行が進んでいる間に受けた、ラベルの付け直しを、結果が出たタスクから始める。
   *
   * 次のすべてを満たすタスクの、再レビューを始める(`relabel` が確認待ちのタスクにするのと同じ)。
   * - 付け直しを受けて、まだ始めていない(`touched` で残した)
   * - 状態が、確認待ちである。実行が終わっていないタスクは、待つ
   * - 終わったレビューの投稿が、片付いている。「レビューの投稿」が切れているときは、片付いているものとして扱う
   *   片付いているとは、書いた(`posted`、`posted_draft`)、止めた(`held`)、投稿しなかった(`skipped`)、捨てられた(`discarded`)、もう試さない(回数を使い切った失敗か、期間を過ぎた確かめ)のどれかである
   *   投稿の記録がまだないか、待っているか、書いている途中なら、待つ。タスクを着手待ちに戻すと、次の実行が始まり、終わったレビューが「最新の実行」でなくなって、投稿されなくなるため
   * - 削除の印がない
   * - PR のリポジトリが、今も、生きているプロダクトに登録されている。GitHub の ID で見分ける
   * タスクを着手待ちに戻し(履歴の理由は `rereview`、きっかけは `relabel`)、残しておいた先頭のコミットを、同意した先頭にする。
   * まだ結んでいない、数えた返信は、数えなかったことにする。
   * 読み出しと書き込みは、1つのトランザクションで行う。
   *
   * @param at 決めた時刻。履歴に書く。
   * @param options `postingEnabled` は、「レビューの投稿」が入っているか。
   * @returns 再レビューを始めたタスクの PR のリポジトリと番号。ログに出す。
   */
  startPendingRelabels(
    at: Date,
    options: { readonly postingEnabled: boolean },
  ): readonly { readonly repository: string; readonly number: number }[];

  /**
   * 実行を始める前に受けた、残してあるラベルの付け直しを、今の同意にして、消す。
   *
   * 実行が進んでいる間に受けた付け直し(`touched` で残した)は、その実行が終わった後に、再レビューを始める(`startPendingRelabels`)。
   * 実行が失敗か中止で終わった後で、人が試し直すなどして、付け直しより後に始めた実行は、その付け直しの同意を使う。再レビューは始めない。
   * 付け直しが残っていて、その時刻が、実行を始めた時刻より前なら、残した先頭のコミットを `head_sha_at_label` に書き、残した付け直しを消す。
   * 付け直しの時刻が、実行を始めた時刻以降なら、何も書かない。走っている実行は、始めたときの同意で進むため。
   * 準備の最初に呼ぶ。方式を決める前に、新しい同意を読むため。
   *
   * @param workItemId タスクの ID。
   * @param runStartedAt 準備する実行を始めた時刻。
   */
  adoptKeptRelabel(workItemId: string, runStartedAt: Date): void;

  /**
   * 結果が出た、PR から足したレビューのタスクを返す。
   *
   * 次のすべてを満たすタスクである。
   * - 状態が、確認待ちである。または、着手待ちか保留で、結果が出た実行(レビュー報告を持つ実行)がすでにある。再レビューを待っているタスクである
   * - 削除の印がない
   * - PR のリポジトリが、今も、生きているプロダクトに登録されている。GitHub の ID で見分ける
   */
  listReportedItems(): readonly ReportedReviewItem[];

  /**
   * 着手していない、PR から足したレビューのタスクを返す。
   *
   * 次のすべてを満たすタスクである。
   * - 状態が、着手待ちか保留である
   * - 実行が1つもない。やり直して着手待ちに戻ったタスクは、前の実行が残るので、含めない
   * - 削除の印がない
   * - PR のリポジトリが、今も、生きているプロダクトに登録されている。GitHub の ID で見分ける
   * - PR が閉じられたための中止(`pr_closed`)を、まだ受けていない。中止をやり直したタスクを、また中止にしないため
   */
  listUnstartedItems(): readonly UnstartedReviewItem[];

  /**
   * タスクが最後に中止へ移ったのが、元の PR のためかを答える。
   *
   * 履歴の、中止へ移った最後の行の理由が、`pr_closed`(PR が閉じられた)か `pr_taken`(新しいタスクが同じ PR をレビューしている)なら、その理由を返す。
   * 利用者が中止したタスクは、null である。中止になったことがないタスクも null である。
   * どちらの理由の中止も、続きがないので、続きから進められない中止として扱う。呼ぶ側は、null かで決める。
   * PR から足したレビューのタスクに使う。ファクトリーが作った PR を閉じて中止になったタスクも同じ理由を持つので、ほかのタスクには使わない。
   *
   * @param workItemId タスクの ID。
   */
  pullRequestCancelReason(workItemId: string): "pr_closed" | "pr_taken" | null;
}
