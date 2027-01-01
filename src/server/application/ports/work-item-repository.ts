import type { RunCleanup } from "@/server/application/ports/run-cleanup-repository";
import type {
  NewContinuationRun,
  NewGateRedoRun,
  NewRevisionRun,
  RunChanges,
} from "@/server/application/ports/run-repository";
import type { AuditSighting } from "@/server/domain/audit-attribution";
import type { DecisionEntry } from "@/server/domain/decision-entry";
import type { GivenAnswer } from "@/server/domain/gate-answers";
import type { GateDocument } from "@/server/domain/gate-document";
import type { NewInputRequest } from "@/server/domain/input-request";
import type { MockupPlace } from "@/server/domain/mockup-revision";
import type { RoutedPattern } from "@/server/domain/pattern-routing";
import type { PauseReason } from "@/server/domain/run";
import type {
  ChangedWorkItemValues,
  FinishedWorkItemStatus,
  NewWorkItem,
  UnfinishedWorkItemStatus,
  WorkItem,
  WorkItemKind,
  WorkItemLink,
  WorkItemSource,
  WorkItemStatus,
  WorkItemSummary,
} from "@/server/domain/work-item";
import type { NewWorkItemImage } from "@/server/domain/work-item-image";
import type {
  StatusActor,
  StatusChangeReason,
} from "@/server/domain/work-item-status";

/** 書き換える値。タイトル、種別、説明、プロダクト、リポジトリ、原因のタスク、パターンとその選び手と理由と判断の印、開始日時、「録画を残す」、更新日時と、渡したときだけ、タイトルか説明を変えた時刻。 */
export type WorkItemUpdate = ChangedWorkItemValues & {
  readonly updatedAt: Date;
  /** タイトルか説明を変えたときの時刻。省くと、今の値を残す。 */
  readonly textUpdatedAt?: Date;
};

/** 並べ替えの結果。`anchor_not_found` は、直前に置くタスクがないか、消してあること。 */
export type MoveResult = "moved" | "not_found" | "anchor_not_found";

/**
 * 状態と同じトランザクションで行う、片付けの予定の変更。
 *
 * - `schedule`: 予定を足す
 * - `forget`: `runId` の予定を消す。予定がなければ、状態も履歴も実行も書かずに false を返す
 *   - `runId` は、作業のフォルダを持つ実行の ID(`workTreeOwnerId`)で、履歴の `runId` とは別の値でありうる
 *   - 中止を元に戻すときに使う。片付けが予定を取り出した後に、worktree のない一時停止を作らないため
 */
type CleanupChange =
  | { readonly kind: "schedule"; readonly cleanup: RunCleanup }
  | { readonly kind: "forget"; readonly runId: string };

/**
 * 状態を移したときの記録。状態の移り変わりの履歴の1行になる。
 *
 * - `at`: 移した時刻。完了と中止へ移すときは、終わった時刻にもなる
 * - `actor`: 移したのが、ファクトリーか人か
 * - `reason`: 移した理由。失敗へ移すときは、失敗の種類
 * - `runId`: 移り変わりに関わる実行。やり直すのように、実行に関わらない移り変わりでは null
 * - `run`: 状態と同じトランザクションで、`runId` の実行に書く変更。`runId` が null なら書かない
 *   - 一時停止、再開、中止のように、タスクと実行を一緒に移すときに渡す。片方だけが移った状態を残さないため
 * - `cleanup`: 状態と同じトランザクションで行う、片付けの予定の変更
 * - `otherRun`: 状態と同じトランザクションで、`runId` のほかに書く実行の変更
 *   - 修正の実行が動いている間に PR が終わったときに、PR を作った実行(`runId`)の記録と一緒に、修正の実行を中止にするために渡す
 * - `approval`: 状態と同じトランザクションで、`runId` の実行の文書(`document` は、要件か設計)に、人の承認を書く(`digest` は、人が見ていた文書の指紋。時刻は `at`)
 *   - 要件か設計の門の「この要件で進める」「この設計で進める」で渡す。承認だけが書けて、状態の履歴と「再開」の要求が書けない状態を残さないため
 *   - 承認は1回だけ書き、書いたら変えない。承認がすでにあるか、実行にその文書がなければ、承認には何も書かない
 *   - 指紋が今の文書と合うかは、呼ぶ側が確かめる(`documentApproved`)
 *   - `entry` は、承認した入口で、承認と同じ行に書く。一緒に承認する要件の行にも、同じ値を書く
 *   - `answers` は、人が承認と一緒に答えた決まっていない点で、承認と同じ行に書く。答えがなければ省く
 *   - `approval.requirements` があれば、設計の承認と一緒に、その実行(`runId`)の要件にも承認を書く。要件と設計の門をまとめた流れで渡す。要件の行は、設計と別の実行のことがある
 * - `withdrawRequests`: 真なら、状態と同じトランザクションで、タスクの並んでいる修正依頼を取り下げる(`at` を取り下げた時刻にする)
 *   - タスクが完了、中止、着手待ちへ移るときに渡す。そこから先は、並んでいる依頼を始められないため
 * - `inputRequests`: 状態と同じトランザクションで、タスクの開いた止まり(続きの実行も、閉じた時刻もない止まり)に当てる変更
 *   - `unanswer`: 答えを消す(`answered_at` を null に戻す)。人の補足は残し、MCP から渡した補足は消す。入力待ちの中止が、「元に戻す」の後に押さずに始まらないようにするために渡す
 *   - `close`: 閉じる(`at` を閉じた時刻にする)。入力待ちからやり直すときに渡す。続けないと決まった止まりを、次の止まりと区別するため
 * - `auditSightings`: 状態と同じトランザクションで、タスク(監査)の、指摘が提案に当たった記録を書き直す
 *   - 監査の報告が確定するときに渡す。空の並びも渡す。前の実行が書いた記録を、空にするため
 *   - タスクの前の記録をすべて消してから、渡した記録を書く。続きの実行とやり直しで、同じ指摘を二重に数えないため
 *   - 案が `new` の記録は、題の鍵(`proposalTitleKey`)が同じ案があれば、扱いを問わず、その案に寄せる。なければ、案を作る
 *     - 見送った案に寄せても、扱いは見送りのままである
 *   - 記録の時刻は `at` にする
 * - `auditUnreadable`: `auditSightings` と対にして渡す。提案を読めなかった指摘の数を、タスクの監査の行(`audits`)に書き直す
 *   - 渡さなければ、書き直さない
 * - `addedItems`: 状態と同じトランザクションで、新しいタスクを足す
 *   - 監査の報告が確定するときに、見つけた不具合を直すタスクを渡す。報告だけが書けて、不具合がどこにも残らない状態を作らないため
 * - `resetPatternJudgement`: 真なら、状態と同じトランザクションで、ファクトリーがパターンを選び直せるようにする
 *   - 判断の印(`patternJudgedAt`)を null に戻す。ファクトリーが選んだパターンが、既定のパターン(`implementation`)なら、選び手と理由と、戻しにくい変更かの答えも null に戻す
 *   - ファクトリーが選んだ、既定でないパターンは残す。やり直しても、文からの見立ては変わらないため。人が選んだパターンには触れない
 *   - 更新日時は変えない。失敗か中止から着手待ちへやり直すときに渡す
 * - `closeIssue`: 真なら、状態と同じトランザクションで、タスクの元の Issue を閉じる予定を足す(`at` を、人が閉じると選んだ時刻にする)
 *   - 変更不要で完了にするときに、人が「元の Issue も閉じる」を選んだなら渡す。GitHub への書き込みは、ここではしない。背景の回が行う
 *   - 元が Issue でないタスクには、足す予定がないので、何も書かない
 *   - 予定には、閉じた理由として `reason` を書く。閉じた理由(`IssueClosureReason`)でない `reason` と渡すと、例外を投げる
 * - `entry` は、人の判断で移すときの、判断を送った入口。完了にする移り変わり(`confirmed` と `no_change_needed`)で渡す
 */
export type StatusChange = {
  readonly at: Date;
  readonly actor: StatusActor;
  readonly reason: StatusChangeReason;
  readonly runId: string | null;
  readonly run?: RunChanges;
  readonly cleanup?: CleanupChange;
  readonly otherRun?: { readonly id: string; readonly changes: RunChanges };
  readonly approval?: {
    readonly document: GateDocument;
    readonly digest: string;
    readonly entry: DecisionEntry;
    readonly answers?: readonly GivenAnswer[];
    readonly requirements?: {
      readonly runId: string;
      readonly digest: string;
      readonly answers?: readonly GivenAnswer[];
    };
  };
  readonly withdrawRequests?: boolean;
  readonly auditSightings?: readonly AuditSighting[];
  readonly auditUnreadable?: number;
  readonly addedItems?: readonly NewWorkItem[];
  readonly inputRequests?: "unanswer" | "close";
  readonly resetPatternJudgement?: boolean;
  readonly closeIssue?: boolean;
  readonly entry?: DecisionEntry;
};

/** 状態の履歴の1行。入力待ちの中止を元に戻すときに、行き先を決めるのに使う。 */
type LastStatusChange = {
  readonly from: WorkItemStatus;
  readonly to: WorkItemStatus;
  readonly reason: StatusChangeReason;
  readonly runId: string | null;
  /** 判断を送った入口。入口を残さない行と、この欄を持つ前の行は null。 */
  readonly entry: DecisionEntry | null;
};

/** 実行を始める候補のタスク。プロダクトとリポジトリは、効いている値ではなく生の値。 */
type StartCandidate = {
  readonly id: string;
  readonly position: number;
  readonly kind: WorkItemKind;
  readonly status: WorkItemStatus;
  readonly productId: string | null;
  readonly repository: string | null;
  /** ファクトリーによるパターンの判断を、まだ待っているか(`needsPatternJudgement`)。待っているタスクは、判断が済むまで着手しない。 */
  readonly awaitsPatternJudgement: boolean;
  /** 開始日時。来るまで着手しない。待たないなら null。 */
  readonly startAfter: Date | null;
  /** 初期設定で、Docker を使う設定を書くか。省くと、使わない。保存先は、いつも返す。 */
  readonly docker?: boolean;
};

/** 終わったタスクの一覧の中の位置。そのタスクの、終わった時刻と番号である。 */
export type FinishedPosition = {
  readonly finishedAt: Date;
  readonly number: number;
};

/**
 * タスクの保存先。
 *
 * 読み戻した行の値が正しくなければ、行の ID を付けた例外を投げる。黙って行を飛ばさない。
 */
export interface WorkItemRepository {
  /**
   * タスクを追加する。並び順は末尾の値を振る。末尾は、削除の印を付けた行も含めて数える。
   *
   * @param item 足すタスク。
   * @param images タスクに付ける画像。タスクと同じトランザクションで書く。並びは、付ける順。省くと付けない。
   */
  add(item: NewWorkItem, images?: readonly NewWorkItemImage[]): void;

  /** 削除の印のない、終わっていない(完了でも中止でもない)タスクを、並び順の順に返す。並び順が同じなら ID の順にする。 */
  listUnfinished(): WorkItemSummary[];

  /**
   * 削除の印のない、終わった(完了か中止の)タスクを、終わった新しい順に `limit` 件まで返す。
   *
   * 終わった時刻は、完了か中止になった時刻(`finish` が書いた値)である。
   * 終わった時刻が同じなら、番号の大きい順にする。
   * `productId` を渡すと、効いているプロダクトがそのプロダクトのタスクだけにする。
   * `search` を渡すと、その文のすべての語(`searchTermsOf`)に当たるタスクだけにする。語は、題の部分(半角の英字は大文字と小文字を区別しない)か、番号の前方に当てる。
   * 探すときは、番号がちょうど合うタスクを、ほかより先にする。`limit` で切れないようにするため。
   * `limit` は、絞った後の件数に当てる。
   * `after` を渡すと、終わった新しい順で、その位置より後ろのタスクだけにする。新しく終わったタスクがあっても、位置はずれない。
   * `search` とは一緒に使わない。番号の合うタスクを先にする並びでは、位置が決まらないため。
   */
  listFinished(query: {
    readonly limit: number;
    readonly productId: string | undefined;
    readonly after?: FinishedPosition;
    readonly search?: string;
  }): WorkItemSummary[];

  /**
   * 削除の印のない、終わったタスクの数を、効いているプロダクトごとに返す。
   *
   * キーは効いているプロダクトの ID で、未定(と、消したプロダクト)のタスクは null のキーに入る。タスクのないキーは入らない。
   */
  countFinished(): ReadonlyMap<string | null, number>;

  /** 削除の印のない1件の全体を返す。なければ `undefined` を返す。 */
  findById(id: string): WorkItem | undefined;

  /**
   * 通し番号のタスクの ID を返す。なければ `undefined` を返す。
   *
   * 削除の印のあるタスクは引かない。番号は一覧に出るので、番号で指せると、削除したタスクを、ID を知らないまま元に戻せてしまうため。
   */
  findIdByNumber(number: number): string | undefined;

  /**
   * 削除の印のないタスクのうち、`causeId` のタスクを原因として結んだ不具合のタスクを、古い順に返す。
   *
   * 古い順は、番号の小さい順である。削除の印のあるタスクは返さない。
   */
  listDefects(causeId: string): WorkItemLink[];

  /** 削除の印のないタスクの、タイトル、種別、説明、プロダクト、リポジトリ、原因のタスク、パターンとその選び手と理由と判断の印、開始日時、「録画を残す」、更新日時を書き換える。タイトルか説明を変えた時刻は、渡したときだけ書き換える。並び順、状態、登録日時には触れない。 */
  update(id: string, values: WorkItemUpdate): void;

  /**
   * ファクトリーが、今の文について、パターンの判断を試みた印(`patternJudgedAt`)を、`readUpdatedAt` にして書く。
   *
   * 次のすべてに当たるときだけ書く。書いたら true、当たらなければ何も書かずに false を返す。
   * - タスクが生きている(削除の印がない)
   * - 状態が着手待ちである
   * - パターンも、選び手も、null である
   * - 更新日時が `readUpdatedAt` と同じである(判断のためにタスクを読んでから、文が変わっていない)
   *
   * 更新日時は変えない。判断の印は、タスク自身の値ではなく、ファクトリーの進み具合であるため。
   *
   * @param id タスクの ID。
   * @param readUpdatedAt 判断のためにタスクを読んだときの更新日時。
   */
  markPatternJudged(id: string, readUpdatedAt: Date): boolean;

  /**
   * `markPatternJudged` が書いた印を消す。判断を終えられずに止めたとき(利用の上限、サーバーの停止)に、もう一度判断できるようにする。
   *
   * 次のすべてに当たるときだけ消す。消したら true、当たらなければ何も書かずに false を返す。
   * - タスクが生きている(削除の印がない)
   * - 状態が着手待ちか保留である(判断の途中で保留にされても、保留を解いた後に判断し直せるようにする)
   * - パターンも、選び手も、null である
   * - 更新日時が `readUpdatedAt` と同じである
   * - 印が `readUpdatedAt` と同じである(別の文の印は消さない)
   *
   * 更新日時は変えない。
   *
   * @param id タスクの ID。
   * @param readUpdatedAt 判断のためにタスクを読んだときの更新日時。
   */
  clearPatternJudged(id: string, readUpdatedAt: Date): boolean;

  /**
   * ファクトリーが選んだパターンと、判断の後の種別を書く。選び手は `factory` にする。
   *
   * 書く条件と、更新日時を変えない理由は `markPatternJudged` と同じ。ただし、保留のタスクにも書く。判断の途中で保留にされても、答えを捨てないため。状態は変えない。
   * 書いたら true、条件に当たらないか、種別が選べないパターンなら、何も書かずに false を返す。
   * 種別の既定のパターンは、選ばなかったときと同じく、パターンを null にして書く(選び手は `factory` のまま残る)。
   * 判断の印は書かない。印は、`markPatternJudged` が書く。
   *
   * @param id タスクの ID。
   * @param readUpdatedAt 判断のためにタスクを読んだときの更新日時。
   * @param choice 判断の後の種別(`judgedKindOf`)と、選んだパターンと、選んだ理由の文と、間違えると戻しにくい変更か。理由がなければ null。戻しにくいかを判断していなければ null。
   */
  chooseRoutedPattern(
    id: string,
    readUpdatedAt: Date,
    choice: {
      readonly kind: WorkItemKind;
      readonly pattern: RoutedPattern;
      readonly reason: string | null;
      readonly hardToUndo: boolean | null;
    },
  ): boolean;

  /** 削除の印のないタスクに、印を付ける。付けたら true、タスクがないか印が付いていれば false を返す。 */
  markDeleted(id: string, deletedAt: Date): boolean;

  /**
   * 削除の印を外す。タスクがあれば true を返す。印のないタスクも true にする。
   *
   * 戻したタスクがサブタスクの完了待ちの親で、サブタスクがすべて完了していれば、同じトランザクションで親を完了にし、元の Issue を閉じる予定を足す。
   * ごみ箱の親は、サブタスクが完了へ移っても完了にしないので、戻すときに確かめ直す。
   * 戻したタスクが分けたサブタスクなら、親を同じく確かめ直す。ごみ箱のサブタスクは、完了していても、完了とみなさないため。
   *
   * @param id 戻すタスクの ID。
   * @param restoredAt 戻した時刻。親を完了にするときの、完了の時刻と履歴の時刻にする。
   */
  restore(id: string, restoredAt: Date): boolean;

  /**
   * 削除の時刻(UTC のミリ秒)が `thresholdMs` 以前の行を、状態の履歴と実行と画像と一緒に完全に消す。消したタスクの数を返す。
   *
   * 消す実行ごとに、worktree、ブランチ、実行のフォルダを片付ける予定(時刻は `nowMs`)を、同じトランザクションで足す。
   * 一時停止のままの実行も、ほかの実行と同じく片付ける。
   * サブタスクに分けた親は、終わっていないサブタスクがあり、そのサブタスクがこの回で消えないなら、消さない。サブタスクの実行が、親の要件と設計を読むため。
   * 監査の提案から足したタスクを消すときは、提案に結果を残す。人がやめたタスクなら、提案を見送りにする。完了したタスクなら、直す前の記録を消し、直した後の分だけを数え続ける。
   * 消したサブタスクの親が残り、サブタスクの完了待ちで、残りのサブタスクがすべて完了なら、同じトランザクションで親を完了にする(時刻は `nowMs`)。
   */
  purgeDeletedBefore(thresholdMs: number, nowMs: number): number;

  /**
   * 削除の印のないタスクを `afterId` のタスクの直後へ動かし、消した行も含む全件の並び順を、1つのトランザクションで振り直す。
   *
   * `afterId` が null なら先頭へ動かす。
   * 決まりは domain の `planMove` にある。
   * 更新日時は変えない。
   * 動かすタスクがないか消してあれば `not_found` を返す。
   * 直前に置くタスクがないか消してあれば(自分自身を指すときも)`anchor_not_found` を返す。
   * 両方に当たるときは `not_found` を優先する。
   */
  move(id: string, afterId: string | null): MoveResult;

  /**
   * 今の状態が `from` のときだけ、状態を終わっていない状態の `to` にし、同じトランザクションで履歴に1行足す。書いたら true、状態が違うかタスクがなければ false を返す。
   *
   * 終わった時刻は消す。中止からやり直したときに、終わったタスクとして残らないため。
   * 更新日時は変えない。状態はタスク自身の値ではなく、ファクトリーの進み具合であるため。
   * 削除の印の有無は見ない。実行が終わる前にタスクを消されても、状態を移せるようにするため。
   * (`from`, `to`)が domain の遷移の表(`canTransition`)になければ、書かずに例外を投げる。
   * 状態が違って書かない false とは別で、呼び出しの誤りである。
   */
  setStatus(
    id: string,
    from: WorkItemStatus,
    to: UnfinishedWorkItemStatus,
    change: StatusChange,
  ): boolean;

  /**
   * 今の状態が `from` のときだけ、状態を終わった状態の `to` にし、終わった時刻(`change.at`)を書いて、同じトランザクションで履歴に1行足す。
   * 書いたら true、状態が違うかタスクがなければ false を返す。
   *
   * (`from`, `to`)が domain の遷移の表(`canTransition`)になければ、書かずに例外を投げる(`setStatus` と同じ)。
   * 更新日時と削除の印の扱いは `setStatus` と同じ。
   */
  finish(
    id: string,
    from: WorkItemStatus,
    to: FinishedWorkItemStatus,
    change: StatusChange,
  ): boolean;

  /**
   * 並んでいる修正依頼で、修正の実行を始める。次の3つを、1つのトランザクションで書く。
   *
   * - 修正の実行の行を足す
   * - 依頼が、足した実行を指すようにする(`change_requests.run_id`)
   * - タスクを、確認待ちから進行中にして、履歴に1行足す
   *
   * 依頼がまだ並んでいて(実行を始めておらず、取り下げてもいない)、タスクが確認待ちのときだけ書く。
   * 履歴の `runId` には、足した実行の ID を渡す。
   *
   * @param input `requestId` は始める依頼の ID。`run` は足す実行。`change` は履歴の1行。
   * @returns 書いたら true。依頼が並んでいないか、タスクが確認待ちでなければ、何も書かずに false。
   */
  startRevision(input: {
    readonly requestId: string;
    readonly run: NewRevisionRun;
    readonly change: StatusChange;
  }): boolean;

  /**
   * 実行が止まって入力待ちになる。次の4つを、1つのトランザクションで書く。
   *
   * - タスクを、進行中から入力待ちにする
   * - 止まった実行の変更を書く(`change.run`。失敗の種類と終わった時刻など)
   * - 入力待ちの止まりの行を足す
   * - 状態の履歴に1行足す
   *
   * タスクが進行中でなければ、何も書かずに false を返す。
   * 開いた止まりがタスクにもうあれば、DB の一意の制約が断り、例外を投げる。そのときは、何も書かない。
   * 履歴の `runId` には、止まった実行の ID を渡す。
   *
   * @param input `request` は足す止まり。`change` は履歴の1行と、止まった実行の変更。
   * @returns 書いたら true。タスクが進行中でなければ false。
   */
  parkForInput(input: {
    readonly request: NewInputRequest;
    readonly change: StatusChange;
  }): boolean;

  /**
   * 人が答えた止まりで、続きの実行を始める。次の4つを、1つのトランザクションで書く。
   *
   * - 続きの実行の行を足す
   * - 止まりが、足した実行を指すようにする(`input_requests.continuation_run_id`)
   * - タスクを、入力待ちから進行中にする
   * - 状態の履歴に1行足す
   *
   * 止まりが答え済みで、開いていて(続きの実行も閉じた時刻もない)、タスクが入力待ちのときだけ書く。
   * 履歴の `runId` には、足した実行の ID を渡す。
   *
   * @param input `requestId` は始める止まりの ID。`run` は足す実行。`change` は履歴の1行。
   * @returns 書いたら true。止まりが答え済みで開いていないか、タスクが入力待ちでなければ、何も書かずに false。
   */
  startContinuation(input: {
    readonly requestId: string;
    readonly run: NewContinuationRun;
    readonly change: StatusChange;
  }): boolean;

  /**
   * 人が要件か設計のやり直しを頼む。次の4つを、1つのトランザクションで書く。
   *
   * - 門で止めた実行(`previousRunId`)を、中止で終える(止めた時刻は残し、一時停止の理由と「再開」の要求は消す)
   * - やり直しの新しい実行の行を足す。文書の段階から始める一時停止の実行で、「再開」を押した時刻を持つ。ファクトリーが、ほかの再開と同じに、枠が空いたら始める
   * - 文書のやり直しの行を足す(新しい実行、前の実行、注文)。足す表は、文書(`document`)が決める
   * - 状態の履歴に1行足す(状態は一時停止のまま)
   *
   * タスクが一時停止で、前の実行が、人が見た門の理由(`pauseReason`。その文書の門か、パターンでその後の文書の門)で止まった一時停止で、「再開」を求めていないときだけ書く。
   * その文書の門で止まった前の実行の文書を、人がもう承認していれば、書かない。後の文書の門では、前の実行は、その文書を書いていないことがあるので、見ない。
   * 履歴の `runId` には、新しい実行の ID を渡す。
   * 前の実行の文書がどの指紋か、やり直しの上限に達していないかは、呼ぶ側が確かめる。
   *
   * @param input `document` はやり直す文書。`previousRunId` は前の実行の ID。`run` は足す実行。`note` は注文で、`entry` はそれを送った入口。`change` は履歴の1行。新しい実行の「再開」を押した時刻と一時停止の時刻は、`change.at` になる。
   * @returns 書いたら true。タスクが一時停止でないか、前の実行が止めた状態でなければ、何も書かずに false。
   */
  redoGate(input: {
    readonly document: GateDocument;
    readonly previousRunId: string;
    readonly pauseReason: PauseReason;
    readonly run: NewGateRedoRun;
    readonly note: string;
    readonly entry: DecisionEntry;
    readonly change: StatusChange;
  }): boolean;

  /**
   * 人が、画面のモックアップの直しを頼む。次の3つを、1つのトランザクションで書く。
   *
   * - 終えていない直しの行を足す
   * - 設計の門で止めた実行を、直しを待つ一時停止(`mockup_redo`)に替える。「再開」を押した時刻と、止めた時刻は、直しの行の頼んだ時刻(`change.at`)と同じになる。ファクトリーが、ほかの再開と同じに、枠が空いたら始める
   * - 状態の履歴に1行足す(状態は一時停止のまま)
   *
   * タスクが一時停止で、実行が設計の門の理由(`design_review`)の一時停止で、「再開」を求めておらず、設計の承認がなく、終えていない直しがないときだけ書く。
   * 設計の指紋、今の見本があるか、回数の上限、残りの金額と時間は、呼ぶ側が確かめる。
   *
   * @param input `runId` は設計を書いた実行。`note` は注文で、`entry` はそれを送った入口。`places` は注文が指す場所。`change` は履歴の1行で、実行の ID は `runId` になる。
   * @returns 書いたら true。止めた状態でないか、承認か、終えていない直しがあれば、何も書かずに false。
   */
  redoMockup(input: {
    readonly workItemId: string;
    readonly runId: string;
    readonly note: string;
    readonly entry: DecisionEntry;
    readonly places: readonly MockupPlace[];
    readonly change: Pick<StatusChange, "at" | "actor" | "reason">;
  }): boolean;

  /**
   * 分ける案のある設計を、人の承認でサブタスクに分ける。次を、1つのトランザクションで書く。
   *
   * - 設計の承認(`change.approval`)と、状態の履歴の1行(一時停止からサブタスクの完了待ちへ。理由は `design_split`)
   * - サブタスク。並び順は、渡した順に末尾へ振る
   * - 分割の行と、サブタスクごとの行
   * - 親の実行の変更(`change.run`)と、作業のフォルダの片付けの予定(`change.cleanup`)
   *
   * 親が一時停止で、実行が設計の門の理由(`design_review`)の一時停止で、設計の承認がまだなく、分割の行がないときだけ書く。
   * 指紋が今の設計と合うかは、呼ぶ側が確かめる(`documentApproved`)。
   *
   * @param input `parentId` は親の ID。`children` は足すサブタスクと、分ける案の受け持ち。`change` は履歴の1行で、`runId` は設計を書いた実行。
   * @returns 書いたら true。親か実行が止めた状態でないか、承認か分割がすでにあれば、何も書かずに false。
   */
  approveSplit(input: {
    readonly parentId: string;
    readonly children: readonly {
      readonly item: NewWorkItem;
      readonly order: number;
      readonly dependsOn: readonly number[];
      readonly criteria: readonly number[];
    }[];
    readonly change: StatusChange & {
      readonly runId: string;
      readonly approval: NonNullable<StatusChange["approval"]> & {
        readonly document: "design";
      };
    };
  }): boolean;

  /**
   * タスクの、状態の履歴の最後の1行を返す。履歴がなければ `undefined` を返す。
   *
   * 削除の印の有無は見ない。履歴の行の値が正しくなければ、行の ID を付けた例外を投げる。
   */
  lastStatusChange(id: string): LastStatusChange | undefined;

  /** 削除の印のないタスクを、実行を始める候補として、並び順の順に返す。並び順が同じなら ID の順にする。 */
  listStartCandidates(): readonly StartCandidate[];

  /**
   * 削除の印のないタスクのうち、状態が `status` のものの数を返す。
   *
   * `kinds` を渡すと、その種別のタスクだけを数える。省くと、すべての種別を数える。
   */
  countByStatus(
    status: WorkItemStatus,
    kinds?: readonly WorkItemKind[],
  ): number;

  /**
   * 削除の印のないタスクのうち、開いた PR が人の確認を待っているものの数を返す。
   *
   * 確認待ちのタスクと、修正の実行が進行中か一時停止のタスクを数える。
   * 修正の実行の間も、PR は開いたまま、人が読む列に残るため。PR の確認待ちの上限が数える。
   */
  countOpenPullRequests(): number;

  /** 削除の印のない、終わっていない(完了でも中止でもない)タスクのうち、入口が `source` のものの数を返す。 */
  countUnfinishedBySource(source: WorkItemSource): number;
}
