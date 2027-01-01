import {
  defaultPatternOf,
  type FlowPattern,
  hasGate,
  isFlowPattern,
  isPatternChooser,
  losesGate,
  patternChoicesOf,
  type PatternChooser,
  patternOf,
} from "@/server/domain/flow-pattern";
import { isOneOf } from "@/server/domain/is-one-of";
import { acceptsStartAfter } from "@/server/domain/start-after";
import {
  countGraphemes,
  type FieldError,
  type Result,
} from "@/server/domain/validation";
import {
  effectiveRepository,
  repositoryErrors,
} from "@/server/domain/work-item-repository-choice";

// 上限などの決まりは、ここの生成関数だけに書く。
// 画面と presentation には書かない。サーバーが返したエラーを、画面が項目の下に出す。
export const TITLE_MAX_LENGTH = 200;
export const DESCRIPTION_MAX_LENGTH = 10_000;

export const WORK_ITEM_KINDS = [
  "feature",
  "bug",
  "chore",
  "setup",
  "investigation",
  "review",
] as const;

/**
 * 画面、CLI、MCP の入口から足せる種別。
 *
 * レビューのタスクは、ラベルを付けた PR から、ファクトリーだけが足す。人の入口は、レビューを足せない。
 * 画面と CLI が使う同じ並び(src/shared/work-item-labels.ts の `ADDABLE_KINDS`)は、層の向きで import できないので、テストで揃いを確かめる。
 */
export const ADDABLE_KINDS = [
  "feature",
  "bug",
  "chore",
  "setup",
  "investigation",
] as const satisfies readonly WorkItemKind[];

/** 種別が省かれたときに使う種別。画面の追加のダイアログと同じである。 */
export const DEFAULT_WORK_ITEM_KIND = "feature" as const satisfies WorkItemKind;

export const WORK_ITEM_STATUSES = [
  "todo",
  "on_hold",
  "running",
  "paused",
  "awaiting_input",
  "in_review",
  "reported",
  "merge_checking",
  "awaiting_children",
  "done",
  "canceled",
  "failed",
] as const;

/**
 * タスクを作った入口。
 *
 * - `ui`: 画面
 * - `mcp`: MCP の入口
 * - `cli`: CLI(CLI)
 * - `github_issue`: GitHub の Issue。ファクトリーが、ラベルを付けた Issue から足した
 * - `github_pull_request`: GitHub の PR。ファクトリーが、ラベルを付けた PR から、レビューのタスクとして足した
 * - `improvement`: 再発防止。同じ失敗が繰り返されたときに、ファクトリーが保留のタスクとして足した(`improvement-proposal.ts`)。新しいモデルが動いたときに足す、指示の見直しのタスクも含む(`model-review.ts`)
 * - `audit`: 監査。マージされた PR を見直すために、ファクトリーが調査のタスクとして足した(`merged-audit.ts`)
 * - `audit_defect`: 監査が見つけた不具合。監査の報告から、直すタスクとして、ファクトリーが足した(`make-defect-items.ts`)
 * - `audit_proposal`: 繰り返し挙がった監査の提案。ファクトリーを直すタスクとして、ファクトリーが足した(`add-proposal-items.ts`)
 * - `scheduled_check`: 点検。人が認めたコマンドが見つけた問題を、ファクトリーが足した(`scheduled-check-item.ts`)
 */
export const WORK_ITEM_SOURCES = [
  "ui",
  "phone",
  "mcp",
  "cli",
  "github_issue",
  "github_pull_request",
  "improvement",
  "audit",
  "audit_defect",
  "audit_proposal",
  "scheduled_check",
] as const;

export type WorkItemKind = (typeof WORK_ITEM_KINDS)[number];

/** 初期設定の種別。 */
export const SETUP_KIND = "setup" as const satisfies WorkItemKind;

/** レビューの種別。ラベルを付けた PR から足す。 */
export const REVIEW_KIND = "review" as const satisfies WorkItemKind;

/**
 * タスクの流れ。種別ごとに、実行の進み方と終わり方が違う。
 *
 * - `implementation`: 実装して PR を出し、人の確認を待つ(機能、バグ、改善)
 * - `setup`: 設定のファイルを書く PR を出す(初期設定)
 * - `investigation`: 調べて結果の文を残し、人の確認を待つ。何も push しない(調査)
 * - `review`: 他人か自分の PR を読んで、結果の文を残し、人の確認を待つ。何も push しない。結果は、「レビューの投稿」が入っていれば、実行の後に、ファクトリーのコードが GitHub に書く(レビュー)
 */
const WORK_ITEM_FLOWS = [
  "implementation",
  "setup",
  "investigation",
  "review",
] as const;

export type WorkItemFlow = (typeof WORK_ITEM_FLOWS)[number];

/**
 * 種別の流れを答える。
 *
 * 種別で振る舞いを分ける所は、`isSetupKind` ではなく、この関数の答えを漏れなく分ける。
 * そうすれば、新しい流れが、実装の流れに黙って落ちない。
 *
 * @param kind タスクの種別。
 */
export function flowOf(kind: WorkItemKind): WorkItemFlow {
  switch (kind) {
    case "feature":
    case "bug":
    case "chore":
      return "implementation";
    case "setup":
      return "setup";
    case "investigation":
      return "investigation";
    case "review":
      return "review";
  }
}

// 入口ごとに、ファクトリーが着手の前にパターンを選ぶか。入口を足したときに、決め忘れると型検査で落ちるように、すべてを並べる。
const ROUTES_SOURCE = {
  ui: true,
  phone: true,
  mcp: true,
  cli: true,
  github_issue: true,
  github_pull_request: false,
  improvement: false,
  audit: false,
  audit_defect: true,
  audit_proposal: true,
  scheduled_check: true,
} as const satisfies Record<WorkItemSource, boolean>;

/**
 * ファクトリーが、着手の前にパターンを選ぶタスクの入口。
 *
 * タスクの文を外から受け取る入口である。点検のタスクも、頼みはリポジトリの登録から、出力はコマンドから受け取る。監査が見つけた不具合と、監査の提案のタスクは、監査のエージェントの文から作る。どの入口から足しても、選ばなければ、同じ判断を通るようにするため。
 * レビューのタスク(`github_pull_request`)と、ファクトリーが決まった文で足すタスク(`improvement`、`audit`)は、含まない。
 */
export const ROUTED_SOURCES: readonly WorkItemSource[] =
  WORK_ITEM_SOURCES.filter((source) => ROUTES_SOURCE[source]);

/**
 * タスクが、ファクトリーにパターンを選ばせられるタスクかを答える。
 *
 * 入口が、パターンを選ぶ入口(`ROUTED_SOURCES`)で、種別が、実装の流れで、設計から分けたサブタスクではない。状態と、選んだものは問わない。
 * サブタスクを除くのは、親で承認した要件と設計を引き継ぎ、実装から始めると決まっているため。サブタスクの追加元は承認した入口のもので、タスクを足した場合と同じ値になるので、入口では見分けられない。
 * 人の選びを、ファクトリーに戻せるタスクの範囲でもある(`validateWorkItemChanges`)。
 *
 * @param item タスクの入口と種別と、設計から分けたサブタスクか。
 */
export function routesPattern(
  item: Pick<WorkItem, "source" | "kind" | "splitChild">,
): boolean {
  return (
    isOneOf(ROUTED_SOURCES, item.source) &&
    item.splitChild !== true &&
    flowOf(item.kind) === "implementation"
  );
}

/**
 * 流れに乗る種別を、種別の一覧の順に答える。
 *
 * 流れごとに数えるときに使う(確認待ちの調査の数など)。種別を足したときに、数える種別の一覧を書き直さないため。
 *
 * @param flow タスクの流れ。
 */
export function kindsOfFlow(flow: WorkItemFlow): readonly WorkItemKind[] {
  return WORK_ITEM_KINDS.filter((kind) => flowOf(kind) === flow);
}

/**
 * 初期設定の種別かを答える。
 *
 * 振る舞いを分けるためではなく、初期設定そのものを指すときだけ使う(初期設定のタスクの一覧など)。
 * 振る舞いを分けるときは、`flowOf` の答えを漏れなく分ける。
 *
 * @param kind タスクの種別。
 */
export function isSetupKind(kind: WorkItemKind): kind is typeof SETUP_KIND {
  return kind === SETUP_KIND;
}

/**
 * 種別の変更が、流れをまたぐかを答える。
 *
 * またぐ変更は、どの状態でも断る。
 * 実行の流れが、再開のたびに種別を読み直しても、同じ流れで続くようにするため。
 * 調査の結果が、実装のタスクに付いたままにならないようにするためでもある。
 *
 * @param from 今の種別。
 * @param to 変更後の種別。
 */
export function crossesFlowBoundary(
  from: WorkItemKind,
  to: WorkItemKind,
): boolean {
  return flowOf(from) !== flowOf(to);
}

/**
 * タスクが、PR を作る流れに乗っていて、PR への修正依頼と GitHub のコメントの受け取りの対象になりうるかを答える。
 *
 * 初期設定と調査とレビューは、対象にしない。調査とレビューは、PR を作らない。
 *
 * @param kind タスクの種別。
 */
export function followsPullRequest(kind: WorkItemKind): boolean {
  switch (flowOf(kind)) {
    case "implementation":
      return true;
    case "setup":
    case "investigation":
    case "review":
      return false;
  }
}

/**
 * 種別が、PR を書く流れ(実装と初期設定)に乗っているかを答える。
 *
 * 書く流れの実行は、リポジトリの複製に、ブランチと worktree を作って push する。同じリポジトリで同時に進める数は、設定(`parallelWrites`)で決まる。
 * 調査とレビューは、何も push しないので、書く流れではない。
 *
 * @param kind タスクの種別。
 */
export function writesPullRequest(kind: WorkItemKind): boolean {
  switch (flowOf(kind)) {
    case "implementation":
    case "setup":
      return true;
    case "investigation":
    case "review":
      return false;
  }
}

/**
 * タスクが、PR を作らずに結果の文を残す流れ(調査かレビュー)に乗っているかを答える。
 *
 * この流れのタスクは、PR の確認待ちの上限の外にある。着手の確かめと、確認待ちの数え方が、実装の流れと違う。
 *
 * @param kind タスクの種別。
 */
export function leavesResultText(kind: WorkItemKind): boolean {
  switch (flowOf(kind)) {
    case "investigation":
    case "review":
      return true;
    case "implementation":
    case "setup":
      return false;
  }
}

// 調査かレビューが、結果を出した後(確認待ちと完了)かを答える。
// 出した後は、結果を出したリポジトリを、付け替えない。結果は、そのリポジトリのものであるため。
function hasResult(item: {
  readonly kind: WorkItemKind;
  readonly status: WorkItemStatus;
}): boolean {
  return (
    leavesResultText(item.kind) &&
    (item.status === "reported" || item.status === "done")
  );
}

/**
 * タスクの、タイトルと説明が、今は変えられないかを答える。
 *
 * 調査の結果を出した後(確認待ちと完了)は、問いと結果が食い違わないよう変えない。
 * やり直して着手待ちに戻ると、また変えられる。
 * レビューは、いつも変えない。タイトルは、ファクトリーが決めた文(`reviewTitle`)で、説明は持たない。
 *
 * @param item タスクの種別と状態。
 */
export function locksQuestion(item: {
  readonly kind: WorkItemKind;
  readonly status: WorkItemStatus;
}): boolean {
  switch (flowOf(item.kind)) {
    case "investigation":
      return hasResult(item);
    case "review":
      return true;
    case "implementation":
    case "setup":
      return false;
  }
}

/**
 * タスクの、パターンが今は変えられないかを答える。
 *
 * 実行が作業を始めた後(進行中、一時停止、入力待ち、確認待ち、マージ後の CI 待ち、サブタスクの完了待ち、完了)と、進行中か一時停止から中止したタスクは、変えない。
 * 実行の流れが、再開のたびにパターンを読み直しても、同じ工程で続くようにするため。
 * 着手待ち、保留、失敗、続きのない中止のタスクは、変えられる。次の実行が、新しいパターンで始まる。
 *
 * @param item タスクの状態と、進行中か一時停止から中止したか。
 */
export function locksPattern(item: {
  readonly status: WorkItemStatus;
  readonly canceledMidRun: boolean;
}): boolean {
  return (
    locksPlacement(item.status, item.canceledMidRun) ||
    item.status === "merge_checking" ||
    item.status === "awaiting_children" ||
    item.status === "done"
  );
}

export type WorkItemStatus = (typeof WORK_ITEM_STATUSES)[number];
export type WorkItemSource = (typeof WORK_ITEM_SOURCES)[number];

/**
 * MCP の入口から足した、終わっていないタスクの数の上限の既定。設定で変えられる(`count-limits.ts`)。
 *
 * 失敗したタスクは確認待ちに数えられないので、人の確認が追いつかない歯止めが効かない。
 * 積んだ数だけ、実行ごとの時間と金額の上限が使われるので、この数で入口の側から抑える。
 * 変えられるのは、画面からだけである。MCP の入口からは変えられない。
 */
export const MCP_OPEN_ITEM_LIMIT = 20;

/** 作った直後に置ける状態。着手待ちか、保留。 */
export type InitialWorkItemStatus = Extract<WorkItemStatus, "todo" | "on_hold">;

/**
 * 終わったタスクの状態。完了と中止をまとめて、終わっていないタスクの一覧とは別の一覧に並べる。
 *
 * 中止はやり直せば着手待ちに戻るが、戻すまでは人の手を離れているので、終わったタスクに含める。
 */
export const FINISHED_WORK_ITEM_STATUSES = [
  "done",
  "canceled",
] as const satisfies readonly WorkItemStatus[];

/** 終わったタスクの状態(完了か中止)。 */
export type FinishedWorkItemStatus =
  (typeof FINISHED_WORK_ITEM_STATUSES)[number];

/**
 * 元の Issue の変化を、知らせない状態。終わった状態に、マージ後の CI 待ちを足したもの。
 *
 * マージ後の CI 待ちのタスクは、変更がもうマージされているので、Issue に後から付いたコメントは、このタスクには効かない。
 */
export const ISSUE_CHANGES_IGNORED_STATUSES = [
  ...FINISHED_WORK_ITEM_STATUSES,
  "merge_checking",
] as const satisfies readonly WorkItemStatus[];

/**
 * レビューの元のタスクが、指摘の修正依頼を受けず、修正の後の再レビューも待たない状態。
 *
 * 終わったタスク(`FINISHED_WORK_ITEM_STATUSES`)に、マージ後の CI 待ちと、失敗を足したもの。
 * 失敗は、終わっていないタスク(`UnfinishedWorkItemStatus`)でもあるが、この判断では待っても受けない。
 * マージ後の CI 待ちのタスクは、PR がマージされているので、この状態として扱う。
 * 実行中、一時停止、入力待ちなどは含めない。待てば修正依頼を受ける。
 */
export const ENDED_ORIGIN_STATUSES = [
  ...ISSUE_CHANGES_IGNORED_STATUSES,
  "failed",
] as const satisfies readonly WorkItemStatus[];

/** 終わっていないタスクの状態。 */
export type UnfinishedWorkItemStatus = Exclude<
  WorkItemStatus,
  FinishedWorkItemStatus
>;

/** 終わっていないタスクの状態の一覧。`WORK_ITEM_STATUSES` から、終わった状態を除いたもの。 */
export const UNFINISHED_WORK_ITEM_STATUSES = [
  "todo",
  "on_hold",
  "running",
  "paused",
  "awaiting_input",
  "in_review",
  "reported",
  "merge_checking",
  "awaiting_children",
  "failed",
] as const satisfies readonly UnfinishedWorkItemStatus[];

// 使うリポジトリの worktree か PR を持っている状態。
const HOLDING_STATUSES: ReadonlySet<WorkItemStatus> = new Set([
  "running",
  "paused",
  "awaiting_input",
  "in_review",
]);

/**
 * タスクが、使うリポジトリの worktree か PR を持っている状態(進行中、一時停止、入力待ち、確認待ち)かを答える。
 *
 * 持っている間は、使うリポジトリを変えない。リポジトリを外すことも(`judgeRepositoryRemoval`)、タスクのプロダクトとリポジトリを変えることも断る。
 * 続きは、着手したときのリポジトリで進むため。変えると、再開の前の確かめが、続きを進めるのとは別のリポジトリを見る。
 *
 * @param status タスクの状態。
 */
export function holdsRepository(status: WorkItemStatus): boolean {
  return HOLDING_STATUSES.has(status);
}

// タスクのプロダクトとリポジトリを、今は変えられないかを答える。
// worktree か PR を持っている間(`holdsRepository`)に加え、進行中か一時停止から中止したタスク(`isCanceledMidRun`)も変えない。
// その中止は「元に戻す」で一時停止に戻り、着手したときのリポジトリで続きを進めるため。
function locksPlacement(
  status: WorkItemStatus,
  canceledMidRun: boolean,
): boolean {
  return holdsRepository(status) || canceledMidRun;
}

/**
 * 新しく作ったタスク。
 *
 * 並び順は持たない。リポジトリが、追加と同時に末尾の値を振るため。
 */
export type NewWorkItem = {
  readonly id: string;
  readonly title: string;
  readonly kind: WorkItemKind;
  /** ないときは空文字。 */
  readonly description: string;
  /**
   * 属するプロダクトの ID。null なら未定。
   *
   * 生の値で、消したプロダクトの ID のこともある。プロダクトを戻したときに、タスクも戻るようにするため。
   */
  readonly productId: string | null;
  /**
   * 利用者が選んだリポジトリの正式な表記(owner/name)。null なら選んでいない。
   *
   * 生の値で、プロダクトから外したリポジトリのこともある。外したリポジトリを元に戻したときに、選んだリポジトリも戻るようにするため。
   * 実際に使うリポジトリは `effectiveRepository` が決める。
   */
  readonly repository: string | null;
  /** 作った入口。作った後は変えない。 */
  readonly source: WorkItemSource;
  readonly status: WorkItemStatus;
  /**
   * 不具合のタスクが、原因として結んだタスクの ID。結んでいなければ null。
   *
   * 持てるのは、種別が不具合のタスクだけである(`causeErrors`)。結んだ後に原因のタスクを削除しても、完全に消えるまでは残す。
   * 完全に消えるときに、保存先が null に戻す。
   * 省くと、null と同じ(結んでいない)。保存先が読み戻すタスクは、いつも持つ。
   */
  readonly causedBy?: string | null;
  /**
   * 選んだパターン。null なら、種別の既定のパターンを使う(`patternOf`)。
   *
   * 持てるのは、種別が選べるパターン(`patternChoicesOf`)だけである。選ぶのは、人(画面と CLI の入口)か、ファクトリー(`patternChosenBy`)である。
   * ファクトリーが選ぶのは、`routesPattern` のタスクだけである。GitHub の PR、再発防止、監査から足したタスクと、設計から分けたサブタスクは、選ばれない。
   * MCP の入口、GitHub の Issue と PR、再発防止、点検から足したタスクと、人が選ばずに足したタスクは、足した時点では null である。
   * 省くと、null と同じ(選んでいない)。保存先が読み戻すタスクは、いつも持つ。
   */
  readonly pattern?: FlowPattern | null;
  /**
   * パターンを選んだもの。誰も選んでいなければ null。
   *
   * 人の入口が `pattern` を送ると、既定のパターンを選んだときも `human` になる。人の選びは、ファクトリーの判断に勝つ。
   * 省くと、null と同じ。保存先が読み戻すタスクは、いつも持つ。
   */
  readonly patternChosenBy?: PatternChooser | null;
  /**
   * ファクトリーがパターンを選んだ理由の文。ファクトリーが書く。選んだものが `factory` でなければ null。
   *
   * エージェントが書いた文なので、MCP の結果には載せない。
   * 省くと、null と同じ。保存先が読み戻すタスクは、いつも持つ。
   */
  readonly patternReason?: string | null;
  /**
   * ファクトリーがパターンを選んだときに、間違えると戻しにくい変更と判断したか。判断していなければ null。
   *
   * 真なら、門をまとめた流れでも、設計の後で、いつも人の承認を待つ(`holdsAtGate`)。
   * 理由の文(`patternReason`)と一緒に書き、一緒に消える。
   * 省くと、null と同じ。保存先が読み戻すタスクは、いつも持つ。
   */
  readonly patternHardToUndo?: boolean | null;
  /**
   * ファクトリーが、今の文について、パターンの判断を試みた印。試みたときの `updatedAt` と同じ値を持つ。
   *
   * 判断の結果ではなく、試みたことの印である。文が変わると `updatedAt` が進み、この値と食い違って、また判断の対象になる(`needsPatternJudgement`)。
   * 人が選んだときと、やり直しで着手待ちに戻したときは、null に戻す。
   * 省くと、null と同じ(試みていない)。保存先が読み戻すタスクは、いつも持つ。
   */
  readonly patternJudgedAt?: Date | null;
  /**
   * タイトルか説明を最後に変えた時刻。変えたことがなければ null。
   *
   * `updatedAt` は、種別、プロダクト、リポジトリ、原因のタスク、開始日時、「録画を残す」を変えても進む。文が変わったかは、この値で決める。
   * 省くと、null と同じ(変えていない)。保存先が読み戻すタスクは、いつも持つ。
   */
  readonly textUpdatedAt?: Date | null;
  /**
   * 開始日時。この時刻が来るまで、着手待ちのタスクを始めない(`waitsForStartAfter`)。null なら待たない。
   *
   * 過ぎた後も消さない。過ぎた開始日時は、着手に影響しない。
   * 省くと、null と同じ(待たない)。保存先が読み戻すタスクは、いつも持つ。
   */
  readonly startAfter?: Date | null;
  /**
   * 「録画を残す」の入切。着手のときに、実行に写す。種別やリポジトリの設定によらず持てる。
   *
   * 省くと、偽と同じ(切)。保存先が読み戻すタスクは、いつも持つ。
   */
  readonly recording?: boolean;
  /**
   * 初期設定で、Docker を使う設定を書くか。初期設定のタスクだけが、真を持つ。後からは変えられない。
   *
   * 省くと、偽と同じ(使わない)。保存先が読み戻すタスクは、いつも持つ。
   */
  readonly docker?: boolean;
  readonly createdAt: Date;
  /**
   * タスク自身の値(タイトル、種別、説明、プロダクト、リポジトリ、原因のタスク、開始日時、「録画を残す」)を最後に変えた時刻。
   *
   * 作ったときは `createdAt` と同じ。並び順の変更と、値の変わらない保存では変えない。
   */
  readonly updatedAt: Date;
};

/**
 * DB から読み戻したタスク。読み戻したものだけが並び順を持つ。
 *
 * タスクは、ファクトリーが受け取る作業の単位で、スクラムの PBI にあたる。
 * 着手後も完了後も、同じタスクとして扱う。
 * 画面と文書では「タスク」、コードと API では `work item` と書く。
 */
export type WorkItem = NewWorkItem & {
  /**
   * 作った順の通し番号。1 以上の整数で、タスクごとに一意。
   *
   * 消したタスクの番号を、新しいタスクが再び使うことはない。
   */
  readonly number: number;
  /** 小さいほど優先する。同じ値なら ID の順に並べる。 */
  readonly position: number;
  /**
   * 設計から分けたサブタスクか。分割の記録(サブタスクの表)から、保存先が読む。作るときは持たない。
   * 省くと、偽と同じ。保存先が読み戻すタスクは、いつも持つ。
   */
  readonly splitChild?: boolean;
  /**
   * 完了か中止になった時刻。終わっていなければ null。保存先が、状態の移り変わりと一緒に書く。作るときは持たない。
   * 省くと、null と同じ。保存先が読み戻すタスクは、いつも持つ。
   */
  readonly finishedAt?: Date | null;
  /**
   * 効いているプロダクトの ID。生きているプロダクトなら `productId` と同じで、消したプロダクトなら null(未定)。
   *
   * 画面と API は、こちらを使う。`productId` は生の値で、変更の比べに使う。
   */
  readonly effectiveProductId: string | null;
};

/**
 * 原因のタスクと不具合のタスクが、互いを指すときの、相手へのリンク。
 *
 * タイトルは、画面と `afktory show` が、相手を見分けるために出す。
 */
export type WorkItemLink = Pick<WorkItem, "id" | "number" | "title" | "status">;

/**
 * 一覧に並べるタスク。一覧で読まない長い本文と更新日時を運ばないよう、説明と更新日時は持たない。
 * プロダクトは効いている値だけを持つ。生の値は、変更の比べにだけ使うため。
 * リポジトリは、着手できない理由を決めるために生の値を持つ。API の一覧には出さない。
 */
export type WorkItemSummary = Omit<
  WorkItem,
  | "description"
  | "updatedAt"
  | "productId"
  | "causedBy"
  | "pattern"
  | "patternChosenBy"
  | "patternReason"
  | "patternHardToUndo"
  | "patternJudgedAt"
  | "textUpdatedAt"
  | "finishedAt"
  | "recording"
  | "docker"
> & {
  /** 完了か中止になった時刻。終わっていなければ null。終了の一覧の並びと日付に使う。 */
  readonly finishedAt: Date | null;
};

/** タスクにする前の入力。値の形は検査済みで、決まりに合うかどうかをこれから確かめる。 */
type WorkItemInput = {
  readonly title: string;
  readonly kind: string;
  readonly description: string;
  readonly productId: string | null;
  readonly repository: string | null;
  /** 原因のタスクの ID。省くか null なら、結ばない。 */
  readonly causedBy?: string | null | undefined;
  /** パターン。省くか null なら、種別の既定のパターンを使う。 */
  readonly pattern?: string | null | undefined;
  /** 開始日時。省くか null なら、待たない。 */
  readonly startAfter?: Date | null | undefined;
  /** 「録画を残す」の入切。省くと、切。 */
  readonly recording?: boolean | undefined;
  /** 初期設定で、Docker を使う設定を書くか。省くと、使わない。真にできるのは、初期設定だけ。 */
  readonly docker?: boolean | undefined;
};

/**
 * 決まりに合うと確かめた入力。タイトルは、前後の空白を除いてある。プロダクトは、生きているか確かめてある。
 * リポジトリは、そのプロダクトにあるか確かめてある。原因のタスクは、結べるか確かめてある。
 */
export type ValidWorkItemInput = {
  readonly title: string;
  readonly kind: WorkItemKind;
  readonly description: string;
  readonly productId: string | null;
  readonly repository: string | null;
  readonly causedBy: string | null;
  /** 選んだパターン。既定のパターンを選んだときも、選ばなかったときも null。 */
  readonly pattern: FlowPattern | null;
  /** パターンを選んだもの。`pattern` を送った入力(既定のパターンと null も含む)は `human`、送らなかった入力は null。 */
  readonly patternChosenBy: PatternChooser | null;
  /** 開始日時。待たないなら null。 */
  readonly startAfter: Date | null;
  /** 「録画を残す」の入切。 */
  readonly recording: boolean;
  /** 初期設定で、Docker を使う設定を書くか。 */
  readonly docker: boolean;
};

/**
 * 変更を当てた後の、タスク自身の値。書き換える値になる。
 *
 * パターンの理由と、戻しにくい変更かと、判断の印は、変更の入力にはなく、今の値から引き継ぐか、選び手が変わるときに消える。
 */
export type ChangedWorkItemValues = Omit<ValidWorkItemInput, "docker"> & {
  readonly patternReason: string | null;
  readonly patternHardToUndo: boolean | null;
  readonly patternJudgedAt: Date | null;
};

/**
 * タスクを作るときだけ呼ぶ、ID と時刻の取り出し口。
 *
 * 値でなく関数で受けるのは、決まりに合わない入力のために ID を使い切らないため。
 */
type WorkItemSupply = {
  readonly generateId: () => string;
  readonly now: () => Date;
};

/** タスクを作る入口と、作った直後の状態。 */
type WorkItemEntry = {
  readonly source: WorkItemSource;
  readonly status: InitialWorkItemStatus;
};

// 種別、状態、入口は、DB では検査しない文字列なので、読み戻すときにも確かめる。
// 通し番号は、DB の列の型が整数かどうかまでは保証しないので、1 以上の整数かを確かめる。
type StoredFields = {
  readonly number: number;
  readonly kind: string;
  readonly status: string;
  readonly source: string;
  readonly startAfter?: Date | null;
  readonly createdAt: Date;
};

// パターンと、その選び手は、DB では検査しない文字列なので、読み戻すときに確かめる。一覧の行は持たない。省くと、null と同じ。
// 理由は文、判断の印は時刻で、時刻だけを確かめる。
type StoredWorkItem = Omit<
  WorkItem,
  keyof StoredFields | "pattern" | "patternChosenBy"
> &
  StoredFields & {
    readonly pattern?: string | null;
    readonly patternChosenBy?: string | null;
  };

type StoredWorkItemSummary = Omit<WorkItemSummary, keyof StoredFields> &
  StoredFields;

/**
 * 値が `WorkItemKind` かを答える。DB の種別の列は検査しないので、読み戻すときに使う。
 *
 * 判定は型ガードの1か所に書く。呼び出し側は結果を変数に取り、エラーの列挙と型の絞り込みの両方に使う。
 *
 * @param value DB から読んだ文字列。
 */
export function isWorkItemKind(value: string): value is WorkItemKind {
  return isOneOf(WORK_ITEM_KINDS, value);
}

export function isWorkItemSource(value: string): value is WorkItemSource {
  return isOneOf(WORK_ITEM_SOURCES, value);
}

/**
 * 値が `WorkItemStatus` かを答える。DB の状態の列は検査しないので、読み戻すときに使う。
 *
 * @param value DB から読んだ文字列。
 */
export function isWorkItemStatus(value: string): value is WorkItemStatus {
  return isOneOf(WORK_ITEM_STATUSES, value);
}

function requiredText(field: string, text: string, max: number): FieldError[] {
  const length = countGraphemes(text);
  if (length === 0) return [{ field, code: "required" }];
  if (length > max) return [{ field, code: "too_long", max }];
  return [];
}

function optionalText(field: string, text: string, max: number): FieldError[] {
  return countGraphemes(text) > max ? [{ field, code: "too_long", max }] : [];
}

function invalidValue(field: string): FieldError[] {
  return [{ field, code: "invalid_value" }];
}

// 日時が壊れていれば(読めない値なら)誤りにする。ない日時(null)は、誤りではない。
function invalidDate(field: string, value: Date | null): FieldError[] {
  return value !== null && Number.isNaN(value.getTime())
    ? invalidValue(field)
    : [];
}

function locked(field: string): FieldError[] {
  return [{ field, code: "locked" }];
}

/** プロダクトが生きていれば、そのリポジトリの正式な表記を答える関数。消えていれば undefined。ユースケースが保存先から作って渡す。 */
type ProductRepositories = (productId: string) => readonly string[] | undefined;

// プロダクトのリポジトリを読む。未定のプロダクトは問い合わせずに undefined にする。
function repositoriesOf(
  productId: string | null,
  productRepositories: ProductRepositories,
): readonly string[] | undefined {
  return productId === null ? undefined : productRepositories(productId);
}

// 送られたプロダクトが生きているかを確かめる。null(未定)と、送らなかった値は確かめない。
// `repositories` は、送られたプロダクトのリポジトリで、undefined なら消えている。
function productErrors(
  productId: string | null | undefined,
  repositories: readonly string[] | undefined,
): FieldError[] {
  if (typeof productId !== "string") return [];
  return repositories === undefined ? invalidValue("productId") : [];
}

/** 原因にしたいタスクを引く関数。生きている(削除していない)タスクの種別を答え、なければ undefined。ユースケースが保存先から作って渡す。 */
export type CauseLookup = (id: string) => Pick<WorkItem, "kind"> | undefined;

/**
 * 原因のタスクを結んでよいかを確かめる。
 *
 * 結べるのは、種別が不具合のタスクだけである。結ぶ先は、生きている実装の流れのタスクで、自分自身ではない。
 * 削除したタスクは、完全に消えるまで残るが、結べない。保存先が、生きているタスクだけを答えるため。
 * 結ぶ先のタスクの種別も、状態も、プロダクトも、リポジトリも問わない。別のリポジトリで、不具合が見つかることがある。
 * 不具合のタスクを原因にしてもよい。つながりをたどる深さは、決めない。
 *
 * @param input 結ぼうとするタスクの、種別と、原因のタスクの ID。
 * @param findCause 原因にしたいタスクを引く関数。
 * @param own 今のタスクの ID と原因のタスク。まだないタスク(追加)は undefined。今と同じ原因は、引かずに受ける。結んだ後に原因のタスクが削除されても、ほかの値の変更を妨げないため。
 * @returns 結べなければ、欄 `causedBy` の誤り。
 */
function causeErrors(
  input: {
    readonly kind: WorkItemKind;
    readonly causedBy: string | null | undefined;
  },
  findCause: CauseLookup,
  own?: Pick<WorkItem, "id" | "causedBy">,
): FieldError[] {
  const { kind, causedBy } = input;
  if (causedBy === null || causedBy === undefined) return [];
  if (kind !== "bug" || causedBy === own?.id) return invalidValue("causedBy");
  if (causedBy === own?.causedBy) return [];
  const cause = findCause(causedBy);
  return cause !== undefined && flowOf(cause.kind) === "implementation"
    ? []
    : invalidValue("causedBy");
}

// 新しく渡された開始日時を確かめる。null(待たない)と、送らなかった値は確かめない。
// 時刻は、確かめるときだけ読む。時計を渡さない呼び出しでは、過ぎたかを決められないので、どの開始日時も受けない。
function startAfterErrors(
  startAfter: Date | null | undefined,
  now: (() => Date) | undefined,
): FieldError[] {
  if (startAfter === null || startAfter === undefined) return [];
  return now !== undefined && acceptsStartAfter(startAfter, now())
    ? []
    : invalidValue("startAfter");
}

// 2つの開始日時が同じか。null と undefined は、どちらも待たないことを表す。
function sameStartAfter(
  a: Date | null | undefined,
  b: Date | null | undefined,
): boolean {
  return (a?.getTime() ?? null) === (b?.getTime() ?? null);
}

/**
 * タスクの、着手の前にだけ効く値(開始日時と「録画を残す」)が、今は変えられないかを答える。
 *
 * 変えられるのは、着手待ちと保留の間だけである。着手した後は、開始日時を待つものがなく、録画は着手したときの値を実行が使う。
 * やり直しで着手待ちに戻ったタスクは、また変えられる。
 *
 * @param status タスクの状態。
 */
function locksPreStartFields(status: WorkItemStatus): boolean {
  return status !== "todo" && status !== "on_hold";
}

// 種別のタスクが選べるパターンかを答える。
function allowsPattern(kind: WorkItemKind, pattern: FlowPattern): boolean {
  return patternChoicesOf(kind).some((choice) => choice === pattern);
}

// 送られたパターンが、種別のタスクの選べるものかを確かめる。null(既定を使う)と、送らなかった値は確かめない。
// 返す値は、保存する値で、種別の既定のパターンは、選ばなかったことにして null にする。
function patternChoice(
  kind: WorkItemKind,
  pattern: string | null | undefined,
): { readonly errors: FieldError[]; readonly value: FlowPattern | null } {
  if (pattern === null || pattern === undefined) {
    return { errors: [], value: null };
  }
  if (!isFlowPattern(pattern) || !allowsPattern(kind, pattern)) {
    return { errors: invalidValue("pattern"), value: null };
  }
  return {
    errors: [],
    value: pattern === defaultPatternOf(kind) ? null : pattern,
  };
}

/**
 * タスクに選ぶパターンを、保存する値にする。
 *
 * 種別の既定のパターンは、選ばなかったことにして null にする(人が選ぶときと同じ)。
 *
 * @param kind タスクの種別。
 * @param pattern 選ぶパターン。
 * @returns 保存する値。種別が選べないパターンなら undefined。
 */
export function storedPatternOf(
  kind: WorkItemKind,
  pattern: FlowPattern,
): FlowPattern | null | undefined {
  const choice = patternChoice(kind, pattern);
  return choice.errors.length > 0 ? undefined : choice.value;
}

// Docker を使う設定を書けるのは、初期設定だけである。
function dockerErrors(input: WorkItemInput): FieldError[] {
  return input.docker === true && !setsUpDocker(input)
    ? invalidValue("docker")
    : [];
}

/**
 * タスクにする入力が、決まりに合うかを確かめる。
 *
 * タイトルは、前後の空白を除いてから数える。
 * 説明は、書かれたとおりに残す。Markdown では空白にも意味があるので、除かず、整形もしない。
 *
 * @param input 確かめる入力。
 * @param productRepositories プロダクトのリポジトリを答える関数。プロダクトが送られたときだけ呼ぶ。
 * @param acceptedKinds 受ける種別。省くと、人の入口から足せる種別(`ADDABLE_KINDS`)。
 * @param findCause 原因にしたいタスクを引く関数。原因のタスクが送られたときだけ呼ぶ。省くと、どのタスクも引けない。
 * @param now 今の時刻を答える関数。開始日時が送られたときだけ呼ぶ。省くと、どの開始日時も受けない。
 * @returns 決まりに合えば空白を除いた入力を、合わなければ理由をすべて返す。
 */
export function validateWorkItemInput(
  input: WorkItemInput,
  productRepositories: ProductRepositories,
  acceptedKinds: readonly WorkItemKind[] = ADDABLE_KINDS,
  findCause: CauseLookup = () => undefined,
  now?: () => Date,
): Result<ValidWorkItemInput> {
  const title = input.title.trim();
  const { kind, productId, repository } = input;

  const kindIsValid =
    isWorkItemKind(kind) && acceptedKinds.some((accepted) => accepted === kind);
  const repositories = repositoriesOf(productId, productRepositories);

  // 消えたプロダクトのリポジトリは確かめられない。同じ原因のエラーを2つ出さない。
  const productIssues = productErrors(productId, repositories);
  const patternIssue = kindIsValid
    ? patternChoice(kind, input.pattern)
    : { errors: [], value: null };

  const errors = [
    ...requiredText("title", title, TITLE_MAX_LENGTH),
    ...(kindIsValid ? [] : invalidValue("kind")),
    ...productIssues,
    ...(productIssues.length > 0
      ? []
      : repositoryErrors(repository, repositories)),
    ...optionalText("description", input.description, DESCRIPTION_MAX_LENGTH),
    ...(kindIsValid
      ? causeErrors({ kind, causedBy: input.causedBy }, findCause)
      : []),
    ...patternIssue.errors,
    ...startAfterErrors(input.startAfter, now),
    ...dockerErrors(input),
  ];
  if (!kindIsValid || errors.length > 0) return { ok: false, errors };

  return {
    ok: true,
    value: {
      title,
      kind,
      description: input.description,
      productId,
      repository,
      causedBy: input.causedBy ?? null,
      pattern: patternIssue.value,
      // 人の入口が送った印。null を送ったときも、既定のパターンを選んだことにする。
      patternChosenBy: input.pattern === undefined ? null : "human",
      startAfter: input.startAfter ?? null,
      recording: input.recording ?? false,
      docker: setsUpDocker(input),
    },
  };
}

/** タスクへの変更の入力。値の形は検査済み。省いた項目は変えない。 */
type WorkItemChangesInput = {
  readonly title?: string | undefined;
  readonly kind?: string | undefined;
  readonly description?: string | undefined;
  readonly productId?: string | null | undefined;
  readonly repository?: string | null | undefined;
  /** 原因のタスクの ID。null なら、結びを外す。 */
  readonly causedBy?: string | null | undefined;
  /** パターン。null なら、種別の既定のパターンに戻す。 */
  readonly pattern?: string | null | undefined;
  /** 真なら、パターンの選びを外して、ファクトリーに選び直させる。`pattern` とは一緒に送れない。 */
  readonly returnPatternToFactory?: boolean | undefined;
  /** 開始日時。null なら、待たない。 */
  readonly startAfter?: Date | null | undefined;
  /** 「録画を残す」の入切。 */
  readonly recording?: boolean | undefined;
};

/** 決まりに合うと確かめた変更。送られた項目だけを持つ。タイトルは、前後の空白を除いてある。 */
export type ValidWorkItemChanges = {
  readonly title?: string;
  readonly kind?: WorkItemKind;
  readonly description?: string;
  readonly productId?: string | null;
  readonly repository?: string | null;
  readonly causedBy?: string | null;
  /** 保存するパターン。種別の既定のパターンは、null で持つ。 */
  readonly pattern?: FlowPattern | null;
  /**
   * 保存するパターンの選び手。省くと、今の選び手を残す。
   *
   * 人の入口がパターンを送ると、今と同じ値でも `human` にする。
   * ファクトリーが選んだパターンを持つタスクの、タイトルか説明を変えると、パターンと一緒に null にする(選び直すため)。
   */
  readonly patternChosenBy?: PatternChooser | null;
  /**
   * 判断の印を、null に戻す。省くと、今の印を残す(`applyWorkItemChanges`)。
   *
   * ファクトリーに選び直させるときだけ、`pattern` と `patternChosenBy` と一緒に null で持つ。印が残ると、判断を試みたタスクに見えて、選び直さないため。
   */
  readonly patternJudgedAt?: null;
  readonly startAfter?: Date | null;
  readonly recording?: boolean;
};

/** 変更を確かめるときに見る、今のタスク。 */
type EditedWorkItem = Pick<
  WorkItem,
  | "id"
  | "kind"
  | "title"
  | "description"
  | "productId"
  | "effectiveProductId"
  | "repository"
  | "status"
  | "causedBy"
  | "pattern"
  | "patternChosenBy"
  | "source"
  | "splitChild"
  | "startAfter"
  | "recording"
> & {
  readonly canceledMidRun: boolean;
  /** 開いた入力待ちの止まりがあるか。省くと、ない。入力待ちから中止したタスクを、見分けるのに使う。 */
  readonly hasOpenInputRequest?: boolean;
  /** 変更を求めた入口。省くと、画面と CLI の入口と同じ。 */
  readonly entry?: "human" | "mcp";
  /** MCP の入口にも、パターンを選ばせるか(作業の依頼を任せているか)。省くと、選ばせない。 */
  readonly patternDelegated?: boolean;
  /** 要件と設計の承認を、MCP の入口に任せているか。省くと、任せていない。 */
  readonly documentsDelegated?: boolean;
};

// MCP の入口は、作業の依頼を任せる間だけ、パターンを選べる。パターンを選ぶと、要件と設計の費用と時間がかかるため。
function keepsPatternFrom(item: EditedWorkItem): boolean {
  return item.entry === "mcp" && item.patternDelegated !== true;
}

// MCP の入口は、要件と設計の承認を任せていない間は、人の確認を待つ門を減らせない。
// 減らせると、利用者が自分で行うと決めた承認が、なくなるため。
function keepsGates(item: EditedWorkItem): boolean {
  return item.entry === "mcp" && item.documentsDelegated !== true;
}

/**
 * パターンを「ファクトリーに任せる」変更が、効くかを答える。
 *
 * MCP の入口からは、手で選んだ流れを戻すときだけ効く。ほかは、何も変えず、判断も起こさない。
 * 呼び直すたびに、有料の判断が走らないようにするためである。
 *
 * @param input 変更。
 * @param item 変更を求めた入口と、今のパターンを選んだもの。
 */
export function returnsPatternToFactory(
  {
    returnPatternToFactory,
  }: Pick<WorkItemChangesInput, "returnPatternToFactory">,
  item: Pick<EditedWorkItem, "entry" | "patternChosenBy">,
): boolean {
  return (
    returnPatternToFactory === true &&
    (item.entry !== "mcp" || item.patternChosenBy === "human")
  );
}

// 再発防止(指示の見直しを含む)と監査では、MCP の入口から送った値を、今と同じ値でもすべて断る。
// 人が読んで承認する文と、監査の見方を決める文を、呼んだ Claude に書き換えさせないため。
// 作業の依頼を任せる間も、パターンの入力を含めて、同じである。
function mcpFactoryItemRefusals(
  changes: WorkItemChangesInput,
  item: EditedWorkItem,
): FieldError[] {
  if (item.entry !== "mcp") return [];
  if (item.source !== "improvement" && item.source !== "audit") return [];
  const fields = [
    "title",
    "kind",
    "description",
    "productId",
    "repository",
    "causedBy",
    "pattern",
    "returnPatternToFactory",
    "startAfter",
    "recording",
  ] as const;
  return fields
    .filter((field) => changes[field] !== undefined)
    .flatMap((field) => locked(field));
}

// `locksQuestion` に、MCP の入口だけの決まりを足したもの。
// MCP の入口は、入力待ちのタスクのタイトルと説明も変えられない。続きの実行は、始まるときに文を読む。
// 人が「続ける」を押した後に、呼んだ Claude が、別の頼みにすり替えられないようにするため。
// 入力待ちから中止したタスクも同じ。中止を元に戻すと、同じ止まりに答えられるため。
function locksText(item: EditedWorkItem): boolean {
  if (locksQuestion(item)) return true;
  if (item.entry !== "mcp") return false;
  return (
    item.status === "awaiting_input" ||
    (item.status === "canceled" && item.hasOpenInputRequest === true)
  );
}

function titleErrors(
  title: string | undefined,
  item: EditedWorkItem,
): FieldError[] {
  if (title === undefined) return [];
  return title !== item.title && locksText(item)
    ? locked("title")
    : requiredText("title", title, TITLE_MAX_LENGTH);
}

function descriptionErrors(
  description: string | undefined,
  item: EditedWorkItem,
): FieldError[] {
  if (description === undefined) return [];
  return description !== item.description && locksText(item)
    ? locked("description")
    : optionalText("description", description, DESCRIPTION_MAX_LENGTH);
}

function kindErrors(
  kind: string | undefined,
  item: EditedWorkItem,
): FieldError[] {
  if (kind === undefined) return [];
  if (!isWorkItemKind(kind)) return invalidValue("kind");
  return crossesFlowBoundary(item.kind, kind) ? locked("kind") : [];
}

// 変更後の種別。送った種別が正しくなければ undefined。
function nextKindOf(
  kind: string | undefined,
  item: EditedWorkItem,
): WorkItemKind | undefined {
  if (kind === undefined) return item.kind;
  return isWorkItemKind(kind) ? kind : undefined;
}

// 原因のタスクの確かめと、書く値。
// 原因を送らずに不具合から別の種別へ変えるときは、結びを外してから変えるよう断る。
// 結んだタスクが削除されていれば、画面に出ず、外す手段がないので、断らずに一緒に外す。
function causeChange(
  causedBy: string | null | undefined,
  nextKind: WorkItemKind,
  item: EditedWorkItem,
  findCause: CauseLookup,
): {
  readonly errors: FieldError[];
  readonly value: Pick<ValidWorkItemChanges, "causedBy">;
} {
  const current = item.causedBy ?? null;
  const leavesBug = item.kind === "bug" && nextKind !== "bug";
  if (causedBy === undefined && leavesBug && current !== null) {
    return findCause(current) === undefined
      ? { errors: [], value: { causedBy: null } }
      : { errors: locked("causedBy"), value: {} };
  }
  return {
    errors: causeErrors(
      {
        kind: nextKind,
        causedBy: causedBy === undefined ? current : causedBy,
      },
      findCause,
      item,
    ),
    value: causedBy === undefined ? {} : { causedBy },
  };
}

// プロダクトとリポジトリを確かめる。
// 変えられない間も、今使っている値と同じなら受ける。画面は、生の値ではなく、今使っている値を送るため。
function placementErrors(
  { productId, repository }: WorkItemChangesInput,
  item: EditedWorkItem,
  productRepositories: ProductRepositories,
): FieldError[] {
  // どちらも送らなければ、確かめるものがないので問い合わせない。
  if (productId === undefined && repository === undefined) return [];
  const repositories = repositoriesOf(
    productId === undefined ? item.productId : productId,
    productRepositories,
  );
  const holding =
    locksPlacement(item.status, item.canceledMidRun) || hasResult(item);
  const productIssues =
    holding && productId !== undefined && productId !== item.effectiveProductId
      ? locked("productId")
      : productErrors(productId, repositories);
  const repositoryLocked =
    holding &&
    repository !== undefined &&
    repository !==
      effectiveRepository(
        item.repository,
        repositoriesOf(item.effectiveProductId, productRepositories),
      );
  if (repositoryLocked) return [...productIssues, ...locked("repository")];
  // 消えたプロダクトのリポジトリは確かめられない。同じ原因のエラーを2つ出さない。
  return productIssues.length > 0
    ? productIssues
    : repositoryErrors(repository, repositories);
}

// 送ったパターンを確かめる。
// 作業の依頼を任せていない MCP の入口は、今と同じ値でも断る。パターンを選ぶと、設計の費用と時間がかかるため(docs/development/entries.md)。
// その間は入口の入力にパターンはないが、足されても通さないよう、ここでも断る。
function patternErrors(
  pattern: string | null | undefined,
  nextKind: WorkItemKind | undefined,
  item: EditedWorkItem,
): FieldError[] {
  if (pattern === undefined) return [];
  if (keepsPatternFrom(item)) return locked("pattern");
  // 種別が正しくなければ、選べるパターンが決まらないので、既定のパターン(null)を送ったとみなす。
  const choice =
    nextKind === undefined
      ? { errors: [], value: null }
      : patternChoice(nextKind, pattern);
  if (choice.errors.length > 0) return choice.errors;
  // 作業を始めた後も、今と同じ値なら受ける。画面は、今の値を送るため。
  if (choice.value !== (item.pattern ?? null) && locksPattern(item)) {
    return locked("pattern");
  }
  return dropsGate(choice.value, nextKind, item) ? locked("pattern") : [];
}

// 門を減らせない入口が、門の減るパターンを選んだか。種別が正しくなければ、種別の誤りで断るので、見ない。
function dropsGate(
  pattern: FlowPattern | null,
  nextKind: WorkItemKind | undefined,
  item: EditedWorkItem,
): boolean {
  return (
    keepsGates(item) &&
    nextKind !== undefined &&
    losesGate(patternOf(item), patternOf({ kind: nextKind, pattern }))
  );
}

// パターンをファクトリーに選び直させる変更を確かめる。
// MCP の入口を断る理由と、ここでも断る理由は、`patternErrors` と同じ。
function returnPatternErrors(
  { returnPatternToFactory, pattern }: WorkItemChangesInput,
  item: EditedWorkItem,
): FieldError[] {
  if (returnPatternToFactory !== true) return [];
  if (keepsPatternFrom(item)) return locked("returnPatternToFactory");
  // ファクトリーに任せる選びと、人が選ぶ選びが、同じ変更で食い違う。
  if (pattern !== undefined) return invalidValue("patternChosenBy");
  if (!routesPattern(item)) return invalidValue("returnPatternToFactory");
  // 選び直すと、どのパターンになるか分からないので、今の門があれば、減りうる。
  const drops = keepsGates(item) && hasGate(patternOf(item));
  return locksPattern(item) || drops ? locked("returnPatternToFactory") : [];
}

// パターンと、その選び手と、判断の印に書く値。確かめを通った変更だけを渡す。
function patternValue(
  changes: WorkItemChangesInput,
  nextKind: WorkItemKind,
  item: EditedWorkItem,
): Pick<
  ValidWorkItemChanges,
  "pattern" | "patternChosenBy" | "patternJudgedAt"
> {
  const { title, description, pattern } = changes;
  // 判断の印も消す。残ると、判断を試みたタスクに見えて、選び直さない。
  if (returnsPatternToFactory(changes, item)) {
    return { pattern: null, patternChosenBy: null, patternJudgedAt: null };
  }
  const started = locksPattern(item);
  if (pattern !== undefined) {
    const { value } = patternChoice(nextKind, pattern);
    // 今と同じ値でも、人が選んだことにする。始めた後は、選び手の記録を残す。
    return started
      ? { pattern: value }
      : { pattern: value, patternChosenBy: "human" };
  }
  // ファクトリーは文から選ぶので、文が変わったら選び直させる。
  // MCP の入口では消さない。つないだモデルが、文を書き換えて、自分の工程の選びを消せないようにするため(docs/development/entries.md)。
  const textChanged =
    (title !== undefined && title !== item.title) ||
    (description !== undefined && description !== item.description);
  const reselects =
    textChanged &&
    item.patternChosenBy === "factory" &&
    !started &&
    item.entry !== "mcp";
  return reselects ? { pattern: null, patternChosenBy: null } : {};
}

// 今と同じ開始日時は、過ぎていても受ける。画面が今の値を一緒に送っても、ほかの欄の変更を妨げないため。
function startAfterChangeErrors(
  startAfter: Date | null | undefined,
  item: EditedWorkItem,
  now: (() => Date) | undefined,
): FieldError[] {
  if (startAfter === undefined) return [];
  if (sameStartAfter(startAfter, item.startAfter)) return [];
  return locksPreStartFields(item.status)
    ? locked("startAfter")
    : startAfterErrors(startAfter, now);
}

// 今と同じ値は、着手した後でも受ける。画面が今の値を一緒に送っても、ほかの欄の変更を妨げないため。
// 種別やリポジトリの設定では断らない。設定は、後から変わるため。
function recordingChangeErrors(
  recording: boolean | undefined,
  item: EditedWorkItem,
): FieldError[] {
  if (recording === undefined || recording === keepsRecording(item)) return [];
  return locksPreStartFields(item.status) ? locked("recording") : [];
}

/**
 * タスクへの変更が、決まりに合うかを確かめる。
 *
 * 送られた項目だけを確かめる。後で上限を狭めても、送らない古い値が、変更を妨げないようにするため。
 * ただし、不具合から別の種別へ変えるときは、送らない原因のタスクも見る(`causeChange`)。
 * 今は変えられない項目は `locked` で断る。項目ごとの決まりは、上の `titleErrors` などの関数にある。
 *
 * @param input 確かめる変更。
 * @param item 今のタスク。
 * @param productRepositories プロダクトのリポジトリを答える関数。プロダクトかリポジトリが送られたときだけ呼ぶ。
 * @param findCause 原因にしたいタスクを引く関数。原因のタスクを今と違う値で送ったときと、送らずに不具合から別の種別へ変えるときだけ呼ぶ。
 * @param now 今の時刻を答える関数。開始日時を、今と違う値で送ったときだけ呼ぶ。省くと、どの新しい開始日時も受けない。
 * @returns 決まりに合えば空白を除いた変更を、合わなければ理由をすべて返す。
 */
export function validateWorkItemChanges(
  input: WorkItemChangesInput,
  item: EditedWorkItem,
  productRepositories: ProductRepositories,
  findCause: CauseLookup = () => undefined,
  now?: () => Date,
): Result<ValidWorkItemChanges> {
  const changes = { ...input, title: input.title?.trim() };
  const refusals = mcpFactoryItemRefusals(changes, item);
  if (refusals.length > 0) return { ok: false, errors: refusals };

  const { title, description, productId, repository, startAfter, recording } =
    changes;
  const nextKind = nextKindOf(changes.kind, item);
  const cause =
    nextKind === undefined
      ? { errors: [], value: {} }
      : causeChange(changes.causedBy, nextKind, item, findCause);
  const errors = [
    ...titleErrors(title, item),
    ...kindErrors(changes.kind, item),
    ...cause.errors,
    ...placementErrors(changes, item, productRepositories),
    ...descriptionErrors(description, item),
    ...patternErrors(changes.pattern, nextKind, item),
    ...returnPatternErrors(changes, item),
    ...startAfterChangeErrors(startAfter, item, now),
    ...recordingChangeErrors(recording, item),
  ];
  if (nextKind === undefined || errors.length > 0) return { ok: false, errors };

  return {
    ok: true,
    value: {
      ...(title === undefined ? {} : { title }),
      ...(changes.kind === undefined ? {} : { kind: nextKind }),
      ...(description === undefined ? {} : { description }),
      ...(productId === undefined ? {} : { productId }),
      ...(repository === undefined ? {} : { repository }),
      ...cause.value,
      ...patternValue(changes, nextKind, item),
      ...(startAfter === undefined ? {} : { startAfter }),
      ...(recording === undefined ? {} : { recording }),
    },
  };
}

/**
 * 「録画を残す」が入かを答える。値を持たないタスクと実行は、切とみなす。
 *
 * @param source タスクか、実行の記録。
 */
export function keepsRecording(source: {
  readonly recording?: boolean | undefined;
}): boolean {
  return source.recording ?? false;
}

/**
 * Docker を使う設定を書く、初期設定のタスクかを答える。その実行は、設定がまだなくても、VM の中で動かす。
 *
 * @param item タスクか、確かめる入力。
 */
export function setsUpDocker(item: {
  readonly kind: string;
  readonly docker?: boolean | undefined;
}): boolean {
  return item.kind === SETUP_KIND && item.docker === true;
}

// 当てた後の、着手の前にだけ効く値(開始日時と「録画を残す」)。送らなければ、今の値を残す。
function nextPreStartFields(
  item: WorkItem,
  changes: ValidWorkItemChanges,
): Pick<ChangedWorkItemValues, "startAfter" | "recording"> {
  return {
    startAfter:
      changes.startAfter === undefined
        ? (item.startAfter ?? null)
        : changes.startAfter,
    recording: changes.recording ?? keepsRecording(item),
  };
}

// ファクトリーがパターンを選んだときの判断。選び手が変われば、2つとも消える。
type PatternVerdict = Pick<
  ChangedWorkItemValues,
  "patternReason" | "patternHardToUndo"
>;

const NO_VERDICT: PatternVerdict = {
  patternReason: null,
  patternHardToUndo: null,
};

function patternVerdictOf(
  item: Pick<WorkItem, "patternReason" | "patternHardToUndo">,
): PatternVerdict {
  return {
    patternReason: item.patternReason ?? null,
    patternHardToUndo: item.patternHardToUndo ?? null,
  };
}

function samePatternVerdict(a: PatternVerdict, b: PatternVerdict): boolean {
  return (
    a.patternReason === b.patternReason &&
    a.patternHardToUndo === b.patternHardToUndo
  );
}

// 着手の前にだけ効く値が、どちらも変わらないか。
function samePreStartFields(
  next: Pick<ChangedWorkItemValues, "startAfter" | "recording">,
  item: WorkItem,
): boolean {
  return (
    sameStartAfter(next.startAfter, item.startAfter) &&
    next.recording === keepsRecording(item)
  );
}

// 送らずにプロダクトを変えたら、選んだリポジトリを外す。前のプロダクトのリポジトリは、新しいプロダクトでは選べないため。
function nextRepository(
  item: WorkItem,
  changes: ValidWorkItemChanges,
  productId: string | null,
): string | null {
  if (changes.repository !== undefined) return changes.repository;
  return productId === item.productId ? item.repository : null;
}

// 当てた後のパターン。送らなければ今のパターンを残すが、変更後の種別が選べないパターンなら、選んでいなかったことにする。
function nextPattern(
  current: FlowPattern | null,
  changed: FlowPattern | null | undefined,
  kind: WorkItemKind,
): FlowPattern | null {
  if (changed !== undefined) return changed;
  return current !== null && allowsPattern(kind, current) ? current : null;
}

/**
 * 今のタスクに変更を当てる。
 *
 * @param item 今のタスク。
 * @param changes `validateWorkItemChanges` が確かめた変更。
 * プロダクトは生の値と比べる。消したプロダクトに null を送ると、変わったとして書く。
 * リポジトリを送らずにプロダクトを変えると、リポジトリを null にする。同じプロダクトを送っても、リポジトリは残す。
 * パターンを送らずに種別を変えると、パターンは残す。ただし、変更後の種別が選べないパターンなら、null にして、選び手と理由も null にする。
 * 変更が選び手を持つときは(`patternChosenBy`)、選び手を変更の値にして、理由を null にする。選び手が `human` なら、判断の印も null にする。
 * 判断の印を null で持つ変更(ファクトリーに選び直させる変更)は、判断の印も null にする。
 * 選び手を持たない変更は、選び手と理由と判断の印を、今の値のまま残す。
 *
 * @returns 値が変わるなら、当てた後のタイトル、種別、説明、プロダクト、リポジトリ、原因のタスク、パターン、パターンの選び手と理由と判断の印、開始日時、「録画を残す」。変わらなければ undefined で、書かなくてよいことを表す。
 */
export function applyWorkItemChanges(
  item: WorkItem,
  changes: ValidWorkItemChanges,
): ChangedWorkItemValues | undefined {
  // null は「未定にする」なので、`??` で今の値に戻さない。
  const productId =
    changes.productId === undefined ? item.productId : changes.productId;
  const current = item.causedBy ?? null;
  const kind = changes.kind ?? item.kind;
  const currentPattern = item.pattern ?? null;
  const currentChooser = item.patternChosenBy ?? null;
  const currentJudgedAt = item.patternJudgedAt ?? null;
  const pattern = nextPattern(currentPattern, changes.pattern, kind);
  // 種別を変えて、選んだパターンがなくなったときは、選び手の選びもなくなる。
  // 流れをまたぐ変更は検証が断るので、実際には起きない。`nextPattern` の同じ場合の守りと、同じ理由で残す。
  const patternDropped =
    changes.pattern === undefined &&
    currentPattern !== null &&
    pattern === null;
  const chooserChanged =
    changes.patternChosenBy !== undefined || patternDropped;
  const next = {
    title: changes.title ?? item.title,
    kind,
    description: changes.description ?? item.description,
    productId,
    repository: nextRepository(item, changes, productId),
    causedBy: changes.causedBy === undefined ? current : changes.causedBy,
    pattern,
    patternChosenBy:
      changes.patternChosenBy === undefined
        ? patternDropped
          ? null
          : currentChooser
        : changes.patternChosenBy,
    ...(chooserChanged ? NO_VERDICT : patternVerdictOf(item)),
    patternJudgedAt:
      changes.patternChosenBy === "human" || changes.patternJudgedAt === null
        ? null
        : currentJudgedAt,
    ...nextPreStartFields(item, changes),
  };
  const changed =
    next.title !== item.title ||
    next.kind !== item.kind ||
    next.description !== item.description ||
    next.productId !== item.productId ||
    next.repository !== item.repository ||
    next.causedBy !== current ||
    next.pattern !== currentPattern ||
    next.patternChosenBy !== currentChooser ||
    !samePatternVerdict(next, patternVerdictOf(item)) ||
    next.patternJudgedAt?.getTime() !== currentJudgedAt?.getTime() ||
    !samePreStartFields(next, item);
  return changed ? next : undefined;
}

/**
 * 決まりに合う入力から、新しいタスクを作る。
 *
 * タスクの ID、登録日時の順に、`supply` から1度ずつ取り出す。
 *
 * @param input `validateWorkItemInput` が確かめた入力。
 * @param supply ID と登録日時を取り出す関数。呼び出し側が ports から作って渡す。
 * @param entry 作った入口と、作った直後の状態。保留で作るのは、作ってから保留にする間に、自動の着手が始めないようにするため。
 * @returns `entry` の入口と状態を持つタスク。
 */
export function createWorkItem(
  input: ValidWorkItemInput,
  supply: WorkItemSupply,
  entry: WorkItemEntry,
): NewWorkItem {
  const id = supply.generateId();
  // 登録日時と更新日時を同じ値にするため、時刻は1度だけ読む。
  const now = supply.now();
  return {
    id,
    title: input.title,
    kind: input.kind,
    description: input.description,
    productId: input.productId,
    repository: input.repository,
    source: entry.source,
    status: entry.status,
    causedBy: input.causedBy,
    pattern: input.pattern,
    patternChosenBy: input.patternChosenBy,
    ...NO_VERDICT,
    patternJudgedAt: null,
    startAfter: input.startAfter,
    recording: input.recording,
    docker: input.docker,
    createdAt: now,
    updatedAt: now,
  };
}

// 上限は見ない。後で上限を変えても、古い行を読めるようにするため。
function restore<T extends StoredFields>(
  stored: T,
): Result<
  T & {
    readonly kind: WorkItemKind;
    readonly status: WorkItemStatus;
    readonly source: WorkItemSource;
  }
> {
  const { kind, status, source } = stored;
  const kindIsValid = isWorkItemKind(kind);
  const statusIsValid = isWorkItemStatus(status);
  const sourceIsValid = isWorkItemSource(source);
  const errors = [
    ...(kindIsValid ? [] : invalidValue("kind")),
    ...(statusIsValid ? [] : invalidValue("status")),
    ...(sourceIsValid ? [] : invalidValue("source")),
    ...(Number.isNaN(stored.createdAt.getTime())
      ? invalidValue("createdAt")
      : []),
    ...(stored.startAfter != null && Number.isNaN(stored.startAfter.getTime())
      ? invalidValue("startAfter")
      : []),
    ...(Number.isInteger(stored.number) && stored.number >= 1
      ? []
      : invalidValue("number")),
  ];
  if (!kindIsValid || !statusIsValid || !sourceIsValid || errors.length > 0) {
    return { ok: false, errors };
  }
  return { ok: true, value: { ...stored, kind, status, source } };
}

/**
 * DB から読み戻した値を、タスクに戻す。
 *
 * @param stored DB の1行。
 * @returns 通し番号、種別、状態、入口、登録日時、更新日時、開始日時が正しければタスクを、正しくなければ理由を返す。
 */
export function restoreWorkItem(stored: StoredWorkItem): Result<WorkItem> {
  const restored = restore(stored);
  const storedPattern = stored.pattern ?? null;
  const pattern =
    storedPattern === null || isFlowPattern(storedPattern)
      ? storedPattern
      : undefined;
  const storedChooser = stored.patternChosenBy ?? null;
  const patternChosenBy =
    storedChooser === null || isPatternChooser(storedChooser)
      ? storedChooser
      : undefined;
  const patternJudgedAt = stored.patternJudgedAt ?? null;
  const textUpdatedAt = stored.textUpdatedAt ?? null;
  const finishedAt = stored.finishedAt ?? null;
  // `restore` は一覧と共用で、一覧の行は更新日時を持たないので、ここで足して確かめる。
  // パターンと、その選び手と判断の印も一覧の行は持たないので、ここで確かめる。種別が読めないときは、種別の選べるパターンを調べられないので、値の形だけを見る。
  const errors = [
    ...(restored.ok ? [] : restored.errors),
    ...invalidDate("updatedAt", stored.updatedAt),
    ...(pattern === undefined ||
    (restored.ok &&
      pattern !== null &&
      !allowsPattern(restored.value.kind, pattern))
      ? invalidValue("pattern")
      : []),
    ...(patternChosenBy === undefined ? invalidValue("patternChosenBy") : []),
    ...invalidDate("patternJudgedAt", patternJudgedAt),
    ...invalidDate("textUpdatedAt", textUpdatedAt),
    ...invalidDate("finishedAt", finishedAt),
  ];
  if (
    !restored.ok ||
    pattern === undefined ||
    patternChosenBy === undefined ||
    errors.length > 0
  ) {
    return { ok: false, errors };
  }
  return {
    ok: true,
    value: {
      ...restored.value,
      pattern,
      patternChosenBy,
      ...patternVerdictOf(stored),
      patternJudgedAt,
      textUpdatedAt,
      finishedAt,
    },
  };
}

/**
 * DB から読み戻した一覧用の値を、一覧のタスクに戻す。
 *
 * @param stored DB の一覧用の1行。
 * @returns 通し番号、種別、状態、入口、登録日時、終わった時刻、開始日時が正しければ一覧のタスクを、正しくなければ理由を返す。
 */
export function restoreWorkItemSummary(
  stored: StoredWorkItemSummary,
): Result<WorkItemSummary> {
  const restored = restore(stored);
  // `restore` は詳細と共用で、詳細は終わった時刻を省けるので、ここで足して確かめる。
  if (
    stored.finishedAt === null ||
    !Number.isNaN(stored.finishedAt.getTime())
  ) {
    return restored;
  }
  const errors = [
    ...(restored.ok ? [] : restored.errors),
    ...invalidValue("finishedAt"),
  ];
  return { ok: false, errors };
}
