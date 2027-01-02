import type { AutoReviewReason } from "@/server/domain/auto-review";
import type { NoCommitEnding } from "@/server/domain/change-request";
import type { ChangeSummary } from "@/server/domain/change-summary";
import type { ConsentedPush } from "@/server/domain/consented-push-chain";
import type { DecisionEntry } from "@/server/domain/decision-entry";
import type { RevisionPush } from "@/server/domain/finding-fix-rereview";
import type { FlowPattern } from "@/server/domain/flow-pattern";
import type { InvestigationReport } from "@/server/domain/investigation";
import type { ReviewReport } from "@/server/domain/pull-request-review";
import type { Spend } from "@/server/domain/review-readers";
import type {
  CloseReason,
  FailureKind,
  PauseReason,
  RunPhase,
  RunResult,
} from "@/server/domain/run";
import type { RunPlaceKind } from "@/server/domain/run-place";
import type { LimitStop } from "@/server/domain/stage-limits";
import type { WorkItemKind } from "@/server/domain/work-item";

/** 実行を始めるときに決まる値。 */
export type NewRun = {
  readonly id: string;
  readonly workItemId: string;
  /** 同じタスクの何回目の実行か。1 から数える。 */
  readonly attempt: number;
  /** 実行したリポジトリの正式な表記(owner/name)。 */
  readonly repository: string;
  /**
   * 実行したリポジトリの GitHub の ID(GraphQL のノードの ID)。着手のときに、プロダクトに登録した行から写す。
   * 省くか null なら、記録がない。登録に ID がなかったときと、この列を足す前の実行である。
   */
  readonly repositoryId?: string | null;
  readonly branch: string;
  readonly startedAt: Date;
  /**
   * 着手のときに、タスクのプロダクトに結んであった拡張リポジトリの正式な表記(`owner/name`)。結んでいなければ null。
   * 着手の後に、プロダクトの結びが変わっても、この値は動かさない。
   */
  readonly extensionRepository: string | null;
  /**
   * 着手の前の確かめが、拡張リポジトリの中身を判定した、既定のブランチの先頭のコミット。`extensionRepository` が null なら null。
   * この実行は、以後このコミットだけを、複製から読む。準備でも、再開でも、ネットワークには出ない。
   */
  readonly extensionSha: string | null;
  /**
   * 実行が通る工程のパターン。始めるときに、タスクのパターン(`patternOf`)から決める。
   * タスクのパターンは、実行の間に選び直せるので、実行ごとに写す。実行の工程は、この値で決める(`patternOfRun`)。
   * 続きの実行は連なりの最初の実行から、修正の実行は PR を作った実行から写す。
   * 省くか null なら、記録がない。この列を足す前の実行で、種別の既定のパターンとして読む。
   */
  readonly pattern?: FlowPattern | null;
  /**
   * 実行のコミットに付ける署名。実行を足すときの設定(`commitSignature`)の値で、前の実行からは写さない。
   * 実行の間に設定が変わっても動かさない。コミットに付けるときも、検証でも、この値を使う(`commitSignatureOf`)。
   * 省くか null なら、記録がない。この列を足す前の実行で、`UNRECORDED_COMMIT_TRAILER` を使ったものとして読む。
   */
  readonly commitSignature?: string | null;
  /**
   * 「録画を残す」の入切。着手のときに、タスクの値から写す。タスクの値が後で変わっても、終わるまでこの値を使う。
   * 続きの実行、文書のやり直しの実行、修正の実行は、元の実行の値を写す。
   * 省くと、偽と同じ(切)。保存先が読み戻す実行は、いつも持つ。
   */
  readonly recording?: boolean;
};

/**
 * 修正の実行を始めるときに決まる値。
 *
 * PR を作った実行から写す列(リポジトリ、ブランチ、着手のコミット、PR、PR の向き先、拡張リポジトリとそのコミット)を持つ。
 * セッションは写さない。修正の実行は、いつも新しいセッションで始める。
 */
export type NewRevisionRun = NewRun & {
  /** PR を作った実行。 */
  readonly originRunId: string;
  /** PR を作った実行の `continuesRunId`。PR を作った実行が続きの実行でなければ null。作業のフォルダを持つ実行を引くために写す。 */
  readonly continuesRunId: string | null;
  readonly startSha: string;
  readonly prNumber: number;
  readonly prUrl: string;
  readonly defaultBranch: string | null;
};

/**
 * 入力待ちから続ける実行を始めるときに決まる値。
 *
 * 止まった実行の、作業のフォルダとブランチを使う。リポジトリ、ブランチ、着手のコミット、PR の向き先、拡張リポジトリとそのコミットは、
 * 連なりの最初の実行から写す。セッションは写さない。続きの実行は、いつも新しいセッションで始める。
 */
export type NewContinuationRun = NewRun & {
  /** 作業のフォルダを持つ実行(連なりの最初の実行)。止まった実行が続きの実行なら、その実行の `continuesRunId` である。 */
  readonly continuesRunId: string;
  readonly startSha: string;
  readonly defaultBranch: string | null;
};

/**
 * 要件か設計のやり直しで足す実行を始めるときに決まる値。
 *
 * 前の実行(門で止めた実行)の、作業のフォルダとブランチを使う。入力待ちから続ける実行と同じ形の値を持つ(`NewContinuationRun`)。
 * セッションは写さない。やり直しの実行は、いつも新しいセッションで文書を書く。
 */
export type NewGateRedoRun = NewContinuationRun;

/** 実行1回の記録。 */
export type Run = NewRun & {
  /** 作業を始める前のコミット。まだ決まっていなければ null。 */
  readonly startSha: string | null;
  readonly phase: RunPhase;
  /** 検証の失敗を直した回数。整形の検証だけが通らなかった直しは、数えない。 */
  readonly fixCount: number;
  readonly result: RunResult;
  readonly failureKind: FailureKind | null;
  readonly failureDetail: string | null;
  /** 要件か設計の工程が上限で失敗したときの、届いた上限。ほかの失敗と、この列を足す前の失敗では、null か省く。 */
  readonly limitStop?: LimitStop | null;
  /** 最後の検証で通らなかった検証の名前。通ったか、検証の前なら null。`checks_failed` 以外の失敗では常に null。 */
  readonly failedCheck: string | null;
  /** 終わった時刻。終わるまでは null。 */
  readonly finishedAt: Date | null;
  /** 実行が動いていた時間(ミリ秒)。エージェントと、設定のファイルに書いたコマンドの時間である。 */
  readonly activeMs: number;
  /** 最後に知らされた、セッションの費用の合計(米ドル)。合計を知らせずに終わった起動の分は含まないので、実際より小さいことがある。 */
  readonly costUsd: number;
  /**
   * PR 前のレビューの指摘の直しが、この実行で使った金額(米ドル)と時間(ミリ秒)の合計。中断した直しの分も含む。
   * まだ使っていないか、この列を足す前の実行では、null か省く。
   */
  readonly fixStageSpent?: Spend | null;
  readonly sessionId: string | null;
  readonly prNumber: number | null;
  readonly prUrl: string | null;
  /** 拡張の記録の JSON 文字列。保存先は中身を読まない。 */
  readonly extensions: string | null;
  /** 一時停止の理由。一時停止していなければ null。 */
  readonly pauseReason: PauseReason | null;
  /** 一時停止した時刻。一時停止していなければ null。中止した実行は、止めた時刻を持つ。 */
  readonly pausedAt: Date | null;
  /** 利用の上限が解けると知らされた時刻。利用の上限で一時停止していないか、知らされていなければ null。 */
  readonly resumeAt: Date | null;
  /** 利用者が「再開」を押した時刻。押していなければ null。 */
  readonly resumeRequestedAt: Date | null;
  /** 一時停止していた時間の合計(ミリ秒)。再開するたびに足す。 */
  readonly pausedMs: number;
  /** 準備のときに知った、PR の向き先(既定のブランチ)。準備を終えていないか、知らなければ null。 */
  readonly defaultBranch: string | null;
  /** CI のファイルの変更で止めたコミット。止めたことがなければ null。 */
  readonly heldSha: string | null;
  /** CI のファイルの変更で止めた時刻。止めたことがなければ null。 */
  readonly heldAt: Date | null;
  /** push を許したコミット(人の「承認して進める」か、MCP の入口の承認)。承認していなければ null。 */
  readonly pushAllowedSha: string | null;
  /** push を許した時刻。承認していなければ null。 */
  readonly pushAllowedAt: Date | null;
  /** 承認を送った入口。承認がないか、記録を始める前の承認は null。 */
  readonly pushAllowedEntry: DecisionEntry | null;
  /** PR をマージせずに閉じた理由。人が画面で選ぶか、閉じる操作が渡す。まだ選んでいないか、PR を閉じていなければ null。 */
  readonly closeReason: CloseReason | null;
  /** PR を閉じて中止かやり直しにした入口。ファクトリーが閉じていなければ null。 */
  readonly closeEntry: DecisionEntry | null;
  /** PR に人が足したコミットの数。マージを見つけたときに数える。数えていないか、数えられなければ null。 */
  readonly humanCommitCount: number | null;
  /** 修正の実行が指す、PR を作った実行。PR を作る実行は null。 */
  readonly originRunId: string | null;
  /**
   * 作業のフォルダを持つ実行(連なりの最初の実行)。入力待ちから続けた実行と、その PR への修正の実行が持つ。ふつうの実行は null。
   * 直前の実行ではなく、いつも作業のフォルダを持つ実行を指す。
   */
  readonly continuesRunId: string | null;
  /** 修正の実行が、始めたときの PR の先頭。この実行が足したコミットの範囲の起点。PR を作る実行と、準備を終えていない修正の実行は null。 */
  readonly baseSha: string | null;
  /**
   * 修正の実行が準備のときに知った、既定のブランチの先頭。ファクトリー自身の fetch の結果から読んだもの。
   * PR のブランチに既定のブランチを取り込んだ後の、PR の基点を決めるのに使う。PR を作る実行と、この列を足す前の修正の実行と、準備を終えていない修正の実行は null。
   */
  readonly targetSha: string | null;
  /**
   * 衝突の解消の修正の実行が、ファクトリーの自動のマージを足場にするとき、その前の PR のブランチの先頭(`base_sha` は、そのマージのコミットになる)。
   * 公開のときに、このコミットを第1の親にして、きれいなマージのコミットを作る。ほかの実行と、準備を終えていない実行は null。
   */
  readonly conflictHeadSha: string | null;
  /**
   * 実行のコマンドを動かした場所。場所が決まったときに書く(`settlePlace`)。
   * 決まる前に終わった実行と、この列を足す前の実行は null。続きの実行と修正の実行も、前の実行からは写さず、自分の場所を書く。
   */
  readonly placeKind: RunPlaceKind | null;
  /** この実行が push したコミット。push しなかった実行と、失敗した実行は null。答えだけで終えた修正の実行も、頼まれていない衝突の解消を push した実行を除いて、null。 */
  readonly pushedSha: string | null;
  /**
   * 調査報告。調査の流れの実行が、成功で終えるときに書く。ほかの実行と、報告を残せなかった実行は null。
   *
   * 保存した値が読み戻せない実行も null になる(その実行だけで、ほかの実行と一覧は読める)。
   * エージェントが書いた文で、上限に収めてある(`toInvestigationReport`)。
   */
  readonly report: InvestigationReport | null;
  /** 報告が保存されているのに、読み戻せなかったか。真のとき、`report` は null である。 */
  readonly reportUnreadable: boolean;
  /**
   * レビュー報告。レビューの流れの実行が、成功で終えるときに書く。ほかの実行と、報告を残せなかった実行は null。
   *
   * 保存した値が読み戻せない実行も null になる(その実行だけで、ほかの実行と一覧は読める)。
   * エージェントが書いた文で、上限に収めてある(`toReviewReport`)。
   */
  readonly reviewReport: ReviewReport | null;
  /** レビュー報告が保存されているのに、読み戻せなかったか。真のとき、`reviewReport` は null である。 */
  readonly reviewReportUnreadable: boolean;
  /**
   * この実行が push した変更か、レビューした PR の差分の、大きさと、注意が必要な変更の種類。記録するだけで、ファクトリーの動きは変えない。
   *
   * PR を作る実行と、修正の実行が、push のときに、PR ぜんたいの差分から書く。
   * レビューの実行は、準備のときに、取り込み先が既定のブランチの PR だけ、既定のブランチとの共通の祖先からレビューする先頭までの差分から書く。
   * 書かなかった実行(push しなかった実行、失敗した実行、差分を読めなかった実行)と、この列を足す前の実行と、衝突の解消でも書くようになる前の衝突の解消の実行は null。
   * 範囲を決められなかったレビューの実行も null。
   * 保存した値が読み戻せない実行も null になる。
   */
  readonly changeSummary: ChangeSummary | null;
  /**
   * PR を作った実行が、PR 後のレビューを自動で頼んだ理由。PR にラベルを付けられたときだけ、成功と同じ書き込みで書く。
   *
   * 頼まなかった実行と、この列を足す前の実行は null。保存した値が読み戻せない実行も null になる。
   */
  readonly autoReviewReasons: readonly AutoReviewReason[] | null;
};

/**
 * 一時停止の実行。ファクトリーが止まった後に、ファクトリーが自分で再開した回数と、最後の起動に頼んだモデルを添える。
 *
 * モデルは、利用の上限で止めた実行が、claude と codex のどちらの上限かを見分けるのに使う。頼まなかったか、起動の記録がなければ null。
 * 回数は、状態の履歴の理由 `factory_stopped_resume` の行から数える(`MAX_AUTO_RESUMES_AFTER_STOP`)。
 * 一時停止の実行を読む `listPaused` だけが添える。
 */
export type PausedRun = Run & {
  readonly autoResumes: number;
  readonly lastRequestedModel: string | null;
};

/** PR を作った実行と、そのタスク。 */
export type PullRequestCreation = {
  readonly runId: string;
  readonly workItemId: string;
  /** 実行が着手のときに記録した、リポジトリの GitHub の ID。記録がない実行(この列を足す前の実行と、登録に ID がなかった実行)は null。 */
  readonly repositoryId: string | null;
  /** 実行が push した、PR の初めの先頭のコミット。記録がなければ null。 */
  readonly pushedSha: string | null;
};

/** 確認待ちのタスクの実行。マージを見つけたときの扱いが種別で違うので、タスクの種別を添える。 */
export type InReviewRun = Run & { readonly workItemKind: WorkItemKind };

/** 進行中か一時停止の修正の実行。PR の見張りが、タスクの種別と一緒に読む。 */
export type RevisingRun = Run & { readonly workItemKind: WorkItemKind };

/**
 * 答えだけで終えた修正の実行。`reason` は、タスクを確認待ちへ戻した理由。
 *
 * `request_answered` は、すべての中身に答えたとき、`request_declined` は、直さないと決めた中身があるとき。
 */
export type AnsweredRevision = {
  readonly run: Run;
  readonly reason: NoCommitEnding;
};

/**
 * 実行の書き換える列。送らなかった列は変えない。
 *
 * 調査報告とレビュー報告と変更の要約は、書くだけで、消さない。持つ実行が、持たない実行に戻ることはない。
 * `mergeCommitSha` は、PR のマージのコミットの SHA。マージを見つけたときに、PR を作った実行に書くだけで、`Run` には持たない。
 * 読むのは、マージの後の監視の保存先(`PostMergeWatchStore`)だけである。
 */
export type RunChanges = Partial<
  Omit<
    Run,
    | keyof NewRun
    | "report"
    | "reportUnreadable"
    | "reviewReport"
    | "reviewReportUnreadable"
    | "changeSummary"
    | "autoReviewReasons"
  >
> & {
  readonly report?: InvestigationReport;
  readonly reviewReport?: ReviewReport;
  readonly changeSummary?: ChangeSummary;
  readonly autoReviewReasons?: readonly AutoReviewReason[];
  readonly mergeCommitSha?: string;
  /**
   * この実行が PR に書いた(書こうとした)、本文のうち、エージェントが書いた文。ファクトリーが足す閉じる行と記録の折りたたみは含まない。
   * null は、前に書いた値を消す。書かなかったと分かったときに使う。
   * 書くだけで、`Run` には持たない。読むのは `prBodies` だけである。
   */
  readonly prBody?: string | null;
};

/**
 * 調査報告とレビュー報告と変更の要約を読まない実行。一覧の行が使う。
 *
 * 報告は、エージェントが書いた長い文なので、一覧の読み直しのたびには、読んで解かない。
 * 変更の要約と、自動で頼んだ PR 後のレビューの理由は、一覧の行が使わないので、読まない。
 */
export type RunSummary = Omit<
  Run,
  | "report"
  | "reportUnreadable"
  | "reviewReport"
  | "reviewReportUnreadable"
  | "changeSummary"
  | "autoReviewReasons"
>;

/**
 * 実行の記録の保存先。
 *
 * 読み戻した行の値が正しくなければ、行の ID を付けた例外を投げる。黙って行を飛ばさない。
 */
export interface RunRepository {
  /** 実行を追加する。段階は `preparing`、結果は `running` で始め、数は 0、ほかの値は空にする。PR を作る実行を足す。 */
  add(run: NewRun): void;

  /** ID の実行を返す。なければ `undefined` を返す。 */
  findById(id: string): Run | undefined;

  /** 結果が `running` の実行を返す。なければ `undefined` を返す。複数あれば、開始の古い順で、時刻が同じなら ID の順で先のものを返す。 */
  findRunning(): Run | undefined;

  /** 結果が `running` の実行を、すべて開始の古い順に返す。開始の時刻が同じなら ID の順にする。 */
  listRunning(): readonly Run[];

  /**
   * 結果が `paused` の実行を、開始の古い順に返す。開始の時刻が同じなら ID の順にする。
   * 実行ごとに、止まった後の自動の再開の回数(`autoResumes`)を添える。
   */
  listPaused(): readonly PausedRun[];

  /**
   * 終わった実行(終わった時刻のある実行)を、終わった時刻の新しい順に最大 `limit` 件返す。時刻が同じなら、ID の大きい順にする。
   *
   * 成功、失敗、中止のどれで終わった実行も含む。タスクが消えているかは見ない。
   * 修正の実行は含めない。修正の実行は、タスクを失敗にしないので、同じ失敗の繰り返しに数えないため。
   */
  listRecentlyFinished(limit: number): readonly Run[];

  /** タスクの実行を、新しい順に返す。開始の時刻が同じなら、回数の大きい順にする。 */
  listByWorkItem(workItemId: string): readonly Run[];

  /**
   * 指定したタスクごとに、回数が一番大きい実行を返す。キーはタスクの ID。
   *
   * 実行のないタスクと、指定していないタスクはキーに入らない。
   * 一覧に並べるタスクの分だけを読み、並べないタスク(終わったタスクなど)の実行は読まないため、ID で絞る。
   * 調査報告は読まない(`RunSummary`)。報告を読むのは、詳細と実行の記録の読み出しだけである。
   */
  listLatest(workItemIds: readonly string[]): ReadonlyMap<string, RunSummary>;

  /**
   * 指定したタスクのうち、今の PR で注意が必要な変更を含むもの(`hasCaution`)を、1回の問い合わせで返す。
   *
   * 決め方は、詳細の「状況」のタブで、PR を作った回に出す1行と同じである。いちばん新しい実行(`listByWorkItem` の先頭)の PR の番号を持つ実行のうち、変更の要約を読める、いちばん新しい実行の値にする。
   * 差分を読めなかった実行のように、要約を持たない実行があるためである。別の番号の PR の実行のものは使わない。
   * 一覧の読み直しのたびに読むので、長い文の列は読まない。
   * タスクの状態は見ないので、着手待ちに戻したタスクは、呼ぶ側が除く。
   *
   * @param workItemIds タスクの ID。
   * @returns 当たるタスクの ID。
   */
  listCautioned(workItemIds: readonly string[]): ReadonlySet<string>;

  /**
   * リポジトリの表記と番号が同じ PR を作った実行を、開始の新しい順に返す。
   *
   * 修正の実行は含めない。開始の時刻が同じなら、ID の大きい順にする。
   * リポジトリの表記は、大文字と小文字を区別しない。実行が持つ GitHub の ID(`repositoryId`)は、絞らずに返す。照らすのは、呼ぶ側である。
   * タスクの種別と、その PR がタスクの今の PR かは、見ない。呼ぶ側が決める。
   *
   * @param repository リポジトリの表記(`owner/name`)。
   * @param prNumber PR の番号。
   */
  listPullRequestCreations(
    repository: string,
    prNumber: number,
  ): readonly PullRequestCreation[];

  /**
   * リポジトリの表記と番号が同じ PR の、衝突の解消だけを頼まれて push した修正の実行の記録を返す。並びは決めない。
   *
   * 修正の後の再レビューで、同意を解消のマージまで延ばしてよいかを決める材料である(`isLinkedByPushes`)。
   * 解消を頼んだのが、人かファクトリーかは、区別しない。ほかの中身も運んだ実行と、依頼を引けない実行は、返さない。
   * リポジトリの表記は、大文字と小文字を区別しない。
   *
   * @param repository リポジトリの表記(`owner/name`)。
   * @param prNumber PR の番号。
   */
  listConflictResolutions(
    repository: string,
    prNumber: number,
  ): readonly ConsentedPush[];

  /**
   * リポジトリの表記と番号が同じ PR の、push した修正の実行の記録を、運んだ中身と一緒に返す。並びは決めない。
   *
   * ラベルで始まるレビューの同意を、修正の push まで延ばしてよいかを決める材料である。数えてよい実行は、呼ぶ側が選ぶ(`consentedRevisionPushes`)。
   * 衝突の解消だけの実行も含む。始めたときの先頭か push の記録がない実行と、依頼か中身を引けない実行は、返さない。
   * 種別を知らない中身と、出どころの記録がない指摘は、除かずに null で返す。
   * リポジトリの表記は、大文字と小文字を区別しない。
   *
   * @param repository リポジトリの表記(`owner/name`)。
   * @param prNumber PR の番号。
   */
  listRevisionPushes(
    repository: string,
    prNumber: number,
  ): readonly RevisionPush[];

  /** タスクの実行の数を返す。 */
  countByWorkItem(workItemId: string): number;

  /**
   * `runId` のほかに、同じリポジトリの同じブランチを使う実行があるか。タスクを消した実行の行は、残っていないので数えない。
   *
   * `runId` の修正の実行と、`runId` の作業のフォルダを使う続きの実行(その PR への修正の実行を含む)は、`runId` と同じ作業のフォルダとブランチを使うので、ほかの実行に数えない。
   */
  hasOtherOnBranch(runId: string, repository: string, branch: string): boolean;

  /**
   * PR にファクトリーが最後に push したコミットを返す。
   *
   * PR を作った実行と、その PR への修正の実行のうち、push した実行の最後のものの `pushedSha` である。
   * 答えだけで終えた修正の実行は、頼まれていない衝突の解消を push した実行を除いて、push しないので、その前の実行のコミットを返す。
   *
   * @param originRunId PR を作った実行の ID。
   * @returns コミット。push した実行がなければ null。この列を足す前の PR は、すべて null になる。
   */
  lastPushedSha(originRunId: string): string | null;

  /**
   * PR の本文のうち、ファクトリーが書いたエージェントの文を、新しい順に、すべて返す(`RunChanges.prBody`)。
   *
   * PR を作った実行と、その PR への修正の実行の値を、実行の開始の新しい順に並べる。文を書かなかった実行は飛ばす。
   * 先頭が、エージェントに渡す今の本文である。人が書き換えていないかは、どれか1つと同じかで確かめる。
   * 書いたかどうか分からない書き込み(GitHub が答えなかった)も、残る。
   *
   * @param originRunId PR を作った実行の ID。
   * @returns 文の並び。書いた実行がなければ空。この列を足す前の PR と、前の流れが作った PR を使った実行は、空になる。
   */
  prBodies(originRunId: string): readonly string[];

  /**
   * `prBodies` の先頭の文を書いた実行が、push したコミットを返す。
   *
   * @param originRunId PR を作った実行の ID。
   * @returns コミット。文を書いた実行がないか、その実行が push を記録していなければ null。
   */
  prBodyHead(originRunId: string): string | null;

  /**
   * `runId` の実行より後に、同じ PR への実行が push したかを答える。
   *
   * 後かどうかは、始めた時刻と、同じなら実行の番号(`attempt`)で決める(`lastPushedSha` と同じ並び)。
   * `runId` の実行自身は、数えない。失敗か中止で終わった実行の知らせが、後の push と食い違わないかの確かめに使う。
   *
   * @param originRunId PR を作った実行の ID。
   * @param runId 確かめる実行の ID。
   * @returns 後に push した実行があれば true。`runId` の実行がなければ false。
   */
  pushedAfter(originRunId: string, runId: string): boolean;

  /**
   * `at` より後に始めた、同じ PR への実行が、push したかを答える。
   *
   * 実行を始めずに取り下げた依頼のように、基にする実行がないときに、その後の push を調べるのに使う。
   * PR を作った実行も数える。始めた時刻が `at` と同じ実行は、数えない。
   *
   * @param originRunId PR を作った実行の ID。
   * @param at この時刻より後に始めた実行だけを数える。
   * @returns 後に始めて push した実行があれば true。
   */
  pushedSince(originRunId: string, at: Date): boolean;

  /**
   * PR にファクトリーが push したコミットを、すべて返す。
   *
   * PR を作った実行と、その PR への修正の実行の `pushedSha` を、重ならないように並べる。並びは決めない。
   * GitHub のレビューコメントが付いたコミットが、ファクトリーの push したものかを確かめるのに使う。
   *
   * @param originRunId PR を作った実行の ID。
   * @returns コミットの並び。push した実行がなければ空。
   */
  pushedShas(originRunId: string): readonly string[];

  /**
   * PR への修正の実行が、準備のときに記録した、既定のブランチの先頭を、すべて返す。
   *
   * 値は、ファクトリー自身の fetch の結果から読んだものなので、どれも、ある時点の既定のブランチの先頭だった。
   * PR の基点を決める(`pullRequestBase`)とき、既定のブランチを取り込んだコミットが、本当の先頭かを確かめるのに使う。
   * 重ならないように並べる。並びは決めない。
   *
   * @param originRunId PR を作った実行の ID。ほかの PR の修正の実行は含めない。
   * @returns 先頭のコミットの並び。記録した修正の実行がなければ空。
   */
  targetShas(originRunId: string): readonly string[];

  /**
   * 実行の、送った列だけを書き換える。
   *
   * @returns 実行があれば true。ない ID には何も書かず、false を返す。
   */
  update(id: string, changes: RunChanges): boolean;

  /**
   * 結果が `succeeded` で、PR があり、タスクが確認待ちの、PR を作った実行を返す。
   *
   * 修正の実行は含めない。PR の結果(マージ、閉じる、人のコミットの数、閉じた理由)と修正依頼の数は、PR を作った実行に残すため。
   * 順は開始の新しい順にする。開始の時刻が同じなら、ID の小さい順にする。
   * タスクの種別も添える。削除の印を付けたタスクも含める。
   */
  listInReview(): readonly InReviewRun[];

  /**
   * 結果が `running` か `paused` の修正の実行を、開始の古い順に返す。開始の時刻が同じなら ID の順にする。
   *
   * タスクが進行中か一時停止のものだけを含める。削除の印を付けたタスクも含める。
   * PR の見張りが、修正の実行が動いている間の PR の終わりを見つけるために使う。
   */
  listRevising(): readonly RevisingRun[];

  /**
   * 確認待ち(`reported`)のタスクの、最新の実行を返す。
   *
   * 調査が結果を残して終えた実行である。削除の印を付けたタスクは含めない。
   * 順は、開始の新しい順にする。タスクが確認待ちを離れると、返さなくなる。
   * 人の出番(`investigation_reported`)を集めるのに使う。
   */
  listReported(): readonly Run[];

  /**
   * 確認待ちのタスクのうち、最新の実行が、失敗した修正の実行であるものを、その実行で返す。
   *
   * 最新は、`listByWorkItem` の先頭である。中止した修正の実行と、成功した修正の実行は含めない。
   * 削除の印を付けたタスクは含めない。新しい実行が始まるか、タスクが確認待ちを離れると、返さなくなる。
   * 順は、開始の新しい順にする。
   */
  listFailedRevisionsInReview(): readonly Run[];

  /**
   * 確認待ちのタスクのうち、最新の実行が、答えだけで終えた修正の実行であるものを、その実行で返す。
   *
   * 答えだけで終えたとは、コミットを足さずに成功したことである。頼まれていない衝突の解消だけを push した実行も含む。
   * 状態の履歴の、理由 `request_answered` と `request_declined` の行で見分ける。
   * 削除の印を付けたタスクは含めない。新しい実行が始まるか、タスクが確認待ちを離れると、返さなくなる。
   * 順は、開始の新しい順にする。
   */
  listAnsweredRevisionsInReview(): readonly AnsweredRevision[];

  /**
   * タスクの実行のうち、PR がマージされずに閉じられたものの ID を返す。
   *
   * 状態の履歴の、理由 `pr_closed` の行で見分ける。実行の結果は、成功のまま残るため。
   */
  closedPullRequestRunIds(workItemId: string): ReadonlySet<string>;

  /**
   * タスクの実行のうち、コミットを足さずに成功で終えたものを、終わり方と一緒に返す。
   *
   * 状態の履歴の、理由 `request_answered` と `request_declined` の行で見分ける。
   * 新しい実行が始まった後も、履歴の行は残るので、古い実行も返す。
   */
  noCommitEndings(workItemId: string): ReadonlyMap<string, NoCommitEnding>;
}
