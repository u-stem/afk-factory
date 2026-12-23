import {
  defaultPatternOf,
  type FlowPattern,
  isFlowPattern,
  isPatternChooser,
  patternChoicesOf,
  type PatternChooser,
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

/**
 * 分ける案を受け取るときの、子の組み立てた説明(`childDescription`)の上限を答える。
 *
 * 子の説明には、親の題が入る。親の題は、設計の承認を待つ間も変えられ、子は承認の時点の題で組み立てる。
 * 後で題が上限まで伸びても、子の説明が `DESCRIPTION_MAX_LENGTH` に収まるように、題が伸びうる分を引いておく。
 *
 * @param parentTitle 今の親の題。
 * @returns 書記素の数。
 */
export function childItemDescriptionLimit(parentTitle: string): number {
  return (
    DESCRIPTION_MAX_LENGTH -
    Math.max(0, TITLE_MAX_LENGTH - countGraphemes(parentTitle))
  );
}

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
 * レビューの項目は、ラベルを付けた PR から、ファクトリーだけが足す。人の入口は、レビューを足せない。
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
 * 作業項目を作った入口。
 *
 * - `ui`: 画面
 * - `mcp`: MCP の入口
 * - `cli`: CLI(`afkctl`)
 * - `github_issue`: GitHub の Issue。ファクトリーが、ラベルを付けた Issue から足した
 * - `github_pull_request`: GitHub の PR。ファクトリーが、ラベルを付けた PR から、レビューの項目として足した
 * - `improvement`: 改善の提案。同じ失敗が繰り返されたときに、ファクトリーが保留の項目として足した(`improvement-proposal.ts`)。新しいモデルが動いたときに足す、指示の見直しの項目も含む(`model-review.ts`)
 * - `audit`: 監査。マージされた PR を見直すために、ファクトリーが調査の項目として足した(`merged-audit.ts`)
 */
export const WORK_ITEM_SOURCES = [
  "ui",
  "mcp",
  "cli",
  "github_issue",
  "github_pull_request",
  "improvement",
  "audit",
] as const;

export type WorkItemKind = (typeof WORK_ITEM_KINDS)[number];

/** 初期設定の種別。 */
export const SETUP_KIND = "setup" as const satisfies WorkItemKind;

/** レビューの種別。ラベルを付けた PR から足す。 */
export const REVIEW_KIND = "review" as const satisfies WorkItemKind;

/**
 * 作業項目の流れ。種別ごとに、実行の進み方と終わり方が違う。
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
 * @param kind 作業項目の種別。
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

/**
 * ファクトリーが、着手の前にパターンを選ぶ項目の入口。
 *
 * 項目の文を外から受け取る入口である。どの入口から足しても、選ばなければ、同じ判断を通るようにするため。
 * レビューの項目(`github_pull_request`)と、ファクトリーが決まった文で足す項目(`improvement`、`audit`)は、含まない。
 */
export const ROUTED_SOURCES = [
  "ui",
  "mcp",
  "cli",
  "github_issue",
] as const satisfies readonly WorkItemSource[];

/**
 * 項目が、ファクトリーにパターンを選ばせられる項目かを答える。
 *
 * 入口が、パターンを選ぶ入口(`ROUTED_SOURCES`)で、種別が、実装の流れで、設計から分けた子ではない。状態と、選んだものは問わない。
 * 子を除くのは、親で承認した要件と設計を説明に持ち、実装から始めると決まっているため。子の追加元は画面なので、入口では見分けられない。
 * 人の選びを、ファクトリーに戻せる項目の範囲でもある(`validateWorkItemChanges`)。
 *
 * @param item 項目の入口と種別と、設計から分けた子か。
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
 * @param flow 作業項目の流れ。
 */
export function kindsOfFlow(flow: WorkItemFlow): readonly WorkItemKind[] {
  return WORK_ITEM_KINDS.filter((kind) => flowOf(kind) === flow);
}

/**
 * 初期設定の種別かを答える。
 *
 * 振る舞いを分けるためではなく、初期設定そのものを指すときだけ使う(初期設定の項目の一覧など)。
 * 振る舞いを分けるときは、`flowOf` の答えを漏れなく分ける。
 *
 * @param kind 作業項目の種別。
 */
export function isSetupKind(kind: WorkItemKind): kind is typeof SETUP_KIND {
  return kind === SETUP_KIND;
}

/**
 * 種別の変更が、流れをまたぐかを答える。
 *
 * またぐ変更は、どの状態でも断る。
 * 実行の流れが、再開のたびに種別を読み直しても、同じ流れで続くようにするため。
 * 調査の結果が、実装の項目に付いたままにならないようにするためでもある。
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
 * 項目が、PR を作る流れに乗っていて、PR への修正依頼と GitHub のコメントの受け取りの対象になりうるかを答える。
 *
 * 初期設定と調査とレビューは、対象にしない。調査とレビューは、PR を作らない。
 *
 * @param kind 作業項目の種別。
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
 * @param kind 作業項目の種別。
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
 * 項目が、PR を作らずに結果の文を残す流れ(調査かレビュー)に乗っているかを答える。
 *
 * この流れの項目は、PR の確認待ちの上限の外にある。着手の確かめと、確認待ちの数え方が、実装の流れと違う。
 *
 * @param kind 作業項目の種別。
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
 * 項目の、タイトルと説明が、今は変えられないかを答える。
 *
 * 調査の結果を出した後(確認待ちと完了)は、問いと結果が食い違わないよう変えない。
 * やり直して着手待ちに戻ると、また変えられる。
 * レビューは、いつも変えない。タイトルは、ファクトリーが決めた文(`reviewTitle`)で、説明は持たない。
 *
 * @param item 項目の種別と状態。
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
 * 項目の、パターンが今は変えられないかを答える。
 *
 * 実行が作業を始めた後(進行中、一時停止、入力待ち、確認待ち、マージ後の CI 待ち、子の完了待ち、完了)と、進行中か一時停止から中止した項目は、変えない。
 * 実行の流れが、再開のたびにパターンを読み直しても、同じ工程で続くようにするため。
 * 着手待ち、保留、失敗、続きのない中止の項目は、変えられる。次の実行が、新しいパターンで始まる。
 *
 * @param item 項目の状態と、進行中か一時停止から中止したか。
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
 * MCP の入口から足した、終わっていない作業項目の数の上限。
 *
 * 失敗した項目は確認待ちに数えられないので、人の確認が追いつかない歯止めが効かない。
 * 積んだ数だけ、実行ごとの時間と金額の上限が使われるので、この数で入口の側から抑える。
 * 設定にはしない。MCP の入口から変えられないようにするため。
 */
export const MCP_OPEN_ITEM_LIMIT = 20;

/** 作った直後に置ける状態。着手待ちか、保留。 */
export type InitialWorkItemStatus = Extract<WorkItemStatus, "todo" | "on_hold">;

/**
 * 終わった項目の状態。完了と中止をまとめて、終わっていない項目の一覧とは別の一覧に並べる。
 *
 * 中止はやり直せば着手待ちに戻るが、戻すまでは人の手を離れているので、終わった項目に含める。
 */
export const FINISHED_WORK_ITEM_STATUSES = [
  "done",
  "canceled",
] as const satisfies readonly WorkItemStatus[];

/** 終わった項目の状態(完了か中止)。 */
export type FinishedWorkItemStatus =
  (typeof FINISHED_WORK_ITEM_STATUSES)[number];

/**
 * 元の Issue の変化を、知らせない状態。終わった状態に、マージ後の CI 待ちを足したもの。
 *
 * マージ後の CI 待ちの項目は、変更がもうマージされているので、Issue に後から付いたコメントは、この項目には効かない。
 */
export const ISSUE_CHANGES_IGNORED_STATUSES = [
  ...FINISHED_WORK_ITEM_STATUSES,
  "merge_checking",
] as const satisfies readonly WorkItemStatus[];

/**
 * レビューの元の項目が、指摘の修正依頼を受けず、修正の後の再レビューも待たない状態。
 *
 * 終わった項目(`FINISHED_WORK_ITEM_STATUSES`)に、マージ後の CI 待ちと、失敗を足したもの。
 * 失敗は、終わっていない項目(`UnfinishedWorkItemStatus`)でもあるが、この判断では待っても受けない。
 * マージ後の CI 待ちの項目は、PR がマージされているので、この状態として扱う。
 * 実行中、一時停止、入力待ちなどは含めない。待てば修正依頼を受ける。
 */
export const ENDED_ORIGIN_STATUSES = [
  ...ISSUE_CHANGES_IGNORED_STATUSES,
  "failed",
] as const satisfies readonly WorkItemStatus[];

/** 終わっていない項目の状態。 */
export type UnfinishedWorkItemStatus = Exclude<
  WorkItemStatus,
  FinishedWorkItemStatus
>;

/** 終わっていない項目の状態の一覧。`WORK_ITEM_STATUSES` から、終わった状態を除いたもの。 */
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
 * 作業項目が、使うリポジトリの worktree か PR を持っている状態(進行中、一時停止、入力待ち、確認待ち)かを答える。
 *
 * 持っている間は、使うリポジトリを変えない。リポジトリを外すことも(`judgeRepositoryRemoval`)、項目のプロダクトとリポジトリを変えることも断る。
 * 続きは、着手したときのリポジトリで進むため。変えると、再開の前の確かめが、続きを進めるのとは別のリポジトリを見る。
 *
 * @param status 作業項目の状態。
 */
export function holdsRepository(status: WorkItemStatus): boolean {
  return HOLDING_STATUSES.has(status);
}

// 作業項目のプロダクトとリポジトリを、今は変えられないかを答える。
// worktree か PR を持っている間(`holdsRepository`)に加え、進行中か一時停止から中止した項目(`isCanceledMidRun`)も変えない。
// その中止は「元に戻す」で一時停止に戻り、着手したときのリポジトリで続きを進めるため。
function locksPlacement(
  status: WorkItemStatus,
  canceledMidRun: boolean,
): boolean {
  return holdsRepository(status) || canceledMidRun;
}

/**
 * 新しく作った作業項目。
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
   * 生の値で、消したプロダクトの ID のこともある。プロダクトを戻したときに、作業項目も戻るようにするため。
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
   * 不具合の項目が、原因として結んだ項目の ID。結んでいなければ null。
   *
   * 持てるのは、種別が不具合の項目だけである(`causeErrors`)。結んだ後に原因の項目を削除しても、完全に消えるまでは残す。
   * 完全に消えるときに、保存先が null に戻す。
   * 省くと、null と同じ(結んでいない)。保存先が読み戻す項目は、いつも持つ。
   */
  readonly causedBy?: string | null;
  /**
   * 選んだパターン。null なら、種別の既定のパターンを使う(`patternOf`)。
   *
   * 持てるのは、種別が選べるパターン(`patternChoicesOf`)だけである。選ぶのは、人(画面と CLI の入口)か、ファクトリー(`patternChosenBy`)である。
   * ファクトリーが選ぶのは、`routesPattern` の項目だけである。GitHub の PR、改善の提案、監査から足した項目と、設計から分けた子は、選ばれない。
   * MCP の入口、GitHub の Issue と PR、改善の提案から足した項目と、人が選ばずに足した項目は、足した時点では null である。
   * 省くと、null と同じ(選んでいない)。保存先が読み戻す項目は、いつも持つ。
   */
  readonly pattern?: FlowPattern | null;
  /**
   * パターンを選んだもの。誰も選んでいなければ null。
   *
   * 人の入口が `pattern` を送ると、既定のパターンを選んだときも `human` になる。人の選びは、ファクトリーの判断に勝つ。
   * 省くと、null と同じ。保存先が読み戻す項目は、いつも持つ。
   */
  readonly patternChosenBy?: PatternChooser | null;
  /**
   * ファクトリーがパターンを選んだ理由の文。ファクトリーが書く。選んだものが `factory` でなければ null。
   *
   * エージェントが書いた文なので、MCP の結果には載せない。
   * 省くと、null と同じ。保存先が読み戻す項目は、いつも持つ。
   */
  readonly patternReason?: string | null;
  /**
   * ファクトリーが、今の文について、パターンの判断を試みた印。試みたときの `updatedAt` と同じ値を持つ。
   *
   * 判断の結果ではなく、試みたことの印である。文が変わると `updatedAt` が進み、この値と食い違って、また判断の対象になる(`needsPatternJudgement`)。
   * 人が選んだときと、やり直しで着手待ちに戻したときは、null に戻す。
   * 省くと、null と同じ(試みていない)。保存先が読み戻す項目は、いつも持つ。
   */
  readonly patternJudgedAt?: Date | null;
  /**
   * タイトルか説明を最後に変えた時刻。変えたことがなければ null。
   *
   * `updatedAt` は、種別、プロダクト、リポジトリ、原因の項目、開始日時を変えても進む。文が変わったかは、この値で決める。
   * 省くと、null と同じ(変えていない)。保存先が読み戻す項目は、いつも持つ。
   */
  readonly textUpdatedAt?: Date | null;
  /**
   * 開始日時。この時刻が来るまで、着手待ちの項目を始めない(`waitsForStartAfter`)。null なら待たない。
   *
   * 過ぎた後も消さない。過ぎた開始日時は、着手に影響しない。
   * 省くと、null と同じ(待たない)。保存先が読み戻す項目は、いつも持つ。
   */
  readonly startAfter?: Date | null;
  readonly createdAt: Date;
  /**
   * 項目自身の値(タイトル、種別、説明、プロダクト、リポジトリ、原因の項目、開始日時)を最後に変えた時刻。
   *
   * 作ったときは `createdAt` と同じ。並び順の変更と、値の変わらない保存では変えない。
   */
  readonly updatedAt: Date;
};

/**
 * DB から読み戻した作業項目。読み戻したものだけが並び順を持つ。
 *
 * 作業項目は、ファクトリーが受け取る作業の単位で、スクラムの PBI にあたる。
 * 着手後も完了後も、同じ作業項目として扱う。
 * 「タスク」の名前は、後で作業項目を分けたものに使うので、ここでは使わない。
 */
export type WorkItem = NewWorkItem & {
  /**
   * 作った順の通し番号。1 以上の整数で、項目ごとに一意。
   *
   * 消した項目の番号を、新しい項目が再び使うことはない。
   */
  readonly number: number;
  /** 小さいほど優先する。同じ値なら ID の順に並べる。 */
  readonly position: number;
  /**
   * 設計から分けた子か。分割の記録(子の表)から、保存先が読む。作るときは持たない。
   * 省くと、偽と同じ。保存先が読み戻す項目は、いつも持つ。
   */
  readonly splitChild?: boolean;
  /**
   * 効いているプロダクトの ID。生きているプロダクトなら `productId` と同じで、消したプロダクトなら null(未定)。
   *
   * 画面と API は、こちらを使う。`productId` は生の値で、変更の比べに使う。
   */
  readonly effectiveProductId: string | null;
};

/**
 * 原因の項目と不具合の項目が、互いを指すときの、相手へのリンク。
 *
 * タイトルは、画面と `afkctl show` が、相手を見分けるために出す。
 */
export type WorkItemLink = Pick<WorkItem, "id" | "number" | "title" | "status">;

/**
 * 一覧に並べる作業項目。一覧で読まない長い本文と更新日時を運ばないよう、説明と更新日時は持たない。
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
  | "patternJudgedAt"
  | "textUpdatedAt"
> & {
  /** 完了か中止になった時刻。終わっていなければ null。終了の一覧の並びと日付に使う。 */
  readonly finishedAt: Date | null;
};

/** 作業項目にする前の入力。値の形は検査済みで、決まりに合うかどうかをこれから確かめる。 */
type WorkItemInput = {
  readonly title: string;
  readonly kind: string;
  readonly description: string;
  readonly productId: string | null;
  readonly repository: string | null;
  /** 原因の項目の ID。省くか null なら、結ばない。 */
  readonly causedBy?: string | null | undefined;
  /** パターン。省くか null なら、種別の既定のパターンを使う。 */
  readonly pattern?: string | null | undefined;
  /** 開始日時。省くか null なら、待たない。 */
  readonly startAfter?: Date | null | undefined;
};

/**
 * 決まりに合うと確かめた入力。タイトルは、前後の空白を除いてある。プロダクトは、生きているか確かめてある。
 * リポジトリは、そのプロダクトにあるか確かめてある。原因の項目は、結べるか確かめてある。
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
};

/**
 * 変更を当てた後の、項目自身の値。書き換える値になる。
 *
 * パターンの理由と判断の印は、変更の入力にはなく、今の値から引き継ぐか、選び手が変わるときに消える。
 */
export type ChangedWorkItemValues = ValidWorkItemInput & {
  readonly patternReason: string | null;
  readonly patternJudgedAt: Date | null;
};

/**
 * 作業項目を作るときだけ呼ぶ、ID と時刻の取り出し口。
 *
 * 値でなく関数で受けるのは、決まりに合わない入力のために ID を使い切らないため。
 */
type WorkItemSupply = {
  readonly generateId: () => string;
  readonly now: () => Date;
};

/** 作業項目を作る入口と、作った直後の状態。 */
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

function isWorkItemSource(value: string): value is WorkItemSource {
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

/** 原因にしたい項目を引く関数。生きている(削除していない)項目の種別を答え、なければ undefined。ユースケースが保存先から作って渡す。 */
export type CauseLookup = (id: string) => Pick<WorkItem, "kind"> | undefined;

/**
 * 原因の項目を結んでよいかを確かめる。
 *
 * 結べるのは、種別が不具合の項目だけである。結ぶ先は、生きている実装の流れの項目で、自分自身ではない。
 * 削除した項目は、完全に消えるまで残るが、結べない。保存先が、生きている項目だけを答えるため。
 * 結ぶ先の項目の種別も、状態も、プロダクトも、リポジトリも問わない。別のリポジトリで、不具合が見つかることがある。
 * 不具合の項目を原因にしてもよい。つながりをたどる深さは、決めない。
 *
 * @param input 結ぼうとする項目の、種別と、原因の項目の ID。
 * @param findCause 原因にしたい項目を引く関数。
 * @param own 今の項目の ID と原因の項目。まだない項目(追加)は undefined。今と同じ原因は、引かずに受ける。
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
 * 項目の、開始日時が今は変えられないかを答える。
 *
 * 変えられるのは、着手待ちと保留の間だけである。着手した後は、待つものがない。
 * やり直しで着手待ちに戻った項目は、また変えられる。
 *
 * @param status 作業項目の状態。
 */
function locksStartAfter(status: WorkItemStatus): boolean {
  return status !== "todo" && status !== "on_hold";
}

// 種別の項目が選べるパターンかを答える。
function allowsPattern(kind: WorkItemKind, pattern: FlowPattern): boolean {
  return patternChoicesOf(kind).some((choice) => choice === pattern);
}

// 送られたパターンが、種別の項目の選べるものかを確かめる。null(既定を使う)と、送らなかった値は確かめない。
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
 * 項目に選ぶパターンを、保存する値にする。
 *
 * 種別の既定のパターンは、選ばなかったことにして null にする(人が選ぶときと同じ)。
 *
 * @param kind 作業項目の種別。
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

/**
 * 作業項目にする入力が、決まりに合うかを確かめる。
 *
 * タイトルは、前後の空白を除いてから数える。
 * 説明は、書かれたとおりに残す。Markdown では空白にも意味があるので、除かず、整形もしない。
 *
 * @param input 確かめる入力。
 * @param productRepositories プロダクトのリポジトリを答える関数。プロダクトが送られたときだけ呼ぶ。
 * @param acceptedKinds 受ける種別。省くと、人の入口から足せる種別(`ADDABLE_KINDS`)。
 * @param findCause 原因にしたい項目を引く関数。原因の項目が送られたときだけ呼ぶ。省くと、どの項目も引けない。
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
    },
  };
}

/** 作業項目への変更の入力。値の形は検査済み。省いた項目は変えない。 */
type WorkItemChangesInput = {
  readonly title?: string | undefined;
  readonly kind?: string | undefined;
  readonly description?: string | undefined;
  readonly productId?: string | null | undefined;
  readonly repository?: string | null | undefined;
  /** 原因の項目の ID。null なら、結びを外す。 */
  readonly causedBy?: string | null | undefined;
  /** パターン。null なら、種別の既定のパターンに戻す。 */
  readonly pattern?: string | null | undefined;
  /** 真なら、パターンの選びを外して、ファクトリーに選び直させる。`pattern` とは一緒に送れない。 */
  readonly returnPatternToFactory?: boolean | undefined;
  /** 開始日時。null なら、待たない。 */
  readonly startAfter?: Date | null | undefined;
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
   * ファクトリーが選んだパターンを持つ項目の、タイトルか説明を変えると、パターンと一緒に null にする(選び直すため)。
   */
  readonly patternChosenBy?: PatternChooser | null;
  /**
   * 判断の印を、null に戻す。省くと、今の印を残す(`applyWorkItemChanges`)。
   *
   * ファクトリーに選び直させるときだけ、`pattern` と `patternChosenBy` と一緒に null で持つ。印が残ると、判断を試みた項目に見えて、選び直さないため。
   */
  readonly patternJudgedAt?: null;
  readonly startAfter?: Date | null;
};

/**
 * 作業項目への変更が、決まりに合うかを確かめる。
 *
 * 送られた項目だけを、追加と同じ決まりで確かめる。送らない項目は、今の値のまま残るので見ない。
 * 後で上限を狭めても、送らない古い値が変更を妨げないようにするため。
 * リポジトリは、送ったあとのプロダクト(送らなければ今のプロダクト)にあるかを確かめる。
 * 進行中、一時停止、入力待ち、確認待ちの項目と、そこから続きのある中止をした項目では、プロダクトとリポジトリを、今使っている値と違う値にする変更を `locked` で断る(`locksPlacement`)。
 * 種別を、流れをまたいで変える変更(初期設定へ、初期設定から、調査へ、調査から)も、状態によらず `locked` で断る(`crossesFlowBoundary`)。
 * 調査の結果を出した後と、レビューの項目では(`locksQuestion`)、タイトルと説明を、今の値と違う値にする変更も `locked` で断る。
 * 調査の結果を出した後と、レビューの結果を出した後(`hasResult`)は、プロダクトとリポジトリも、上と同じく断る。
 * MCP の入口(`item.entry` が `mcp`)からは、改善の提案(追加元が `improvement`)と監査(追加元が `audit`)の、どの状態でも、送ったどの値の変更も `locked` で断る。今の値と同じ値を送っても、断る。
 * 新しいモデルに足す、指示の見直しの項目も、追加元が `improvement` なので、同じに断る。
 * MCP の入口(`item.entry` が `mcp`)からは、入力待ちの項目と、入力待ちから中止した項目の、タイトルと説明を、今の値と違う値にする変更も `locked` で断る。
 * MCP の入口からは、パターンを送った変更も、今の値と同じでも `locked` で断る。パターンを選ぶと、設計の費用と時間がかかるため。
 * 画面と CLI の入口は、変えられる。人が自分で見て変えるため。
 * 今使っている値とは、効いているプロダクト(`effectiveProductId`)と、`effectiveRepository` が決めるリポジトリである。
 * パターンは、選べるもの(`patternChoicesOf`)だけを受ける。作業を始めた後(`locksPattern`)は、今の値と違う値にする変更を `locked` で断る。
 * 今の値と同じなら、断らない。画面は、今の値を送るため。種別の既定のパターンは、null として扱う。
 * パターンを送った変更は、今と同じ値でも、選び手を `human` にする(`patternChosenBy`)。人の選びは、ファクトリーの判断に勝つ。
 * `returnPatternToFactory` を真にした変更は、パターンと選び手と判断の印を null に戻す。ファクトリーにパターンを選ばせられる項目(`routesPattern`)だけが受ける。
 * ファクトリーにパターンを選ばせられない項目は `returnPatternToFactory` の `invalid_value`、`pattern` と一緒に送った変更は、選び手が食い違うので `patternChosenBy` の `invalid_value`、作業を始めた後(`locksPattern`)の項目と MCP の入口は `returnPatternToFactory` の `locked` で断る。
 * パターンを送らずに、ファクトリーが選んだ項目の、タイトルか説明を今の値と違う値にすると、パターンと選び手を null にする。文が変わったので、選び直すため。作業を始めた後(`locksPattern`)は、消さない。
 * 原因の項目は、どの状態でも、結んだり外したりできる(`causeErrors`)。今の値と同じなら、確かめない。結んだ後に原因の項目が削除されても、ほかの値の変更を妨げないため。
 * 種別を不具合以外に変えるときは、原因の項目を外す(`causedBy` を null で送る)。外さずに変えると、欄 `causedBy` の `locked` で断る。
 * ただし、結んだ原因の項目が削除されていて見えないときは、断らずに、同じ更新で結びを外す。
 * 開始日時は、着手待ちと保留の間だけ変えられる(`locksStartAfter`)。ほかの状態では、今の値と違う値にする変更を `locked` で断る。
 * 新しい開始日時が、過ぎているか、上限より先なら、`invalid_value` で断る(`acceptsStartAfter`)。
 * 今の値と同じなら、過ぎていても断らない。ほかの欄だけを直す変更が、今の値を一緒に送っても、妨げないため。
 *
 * @param input 確かめる変更。
 * @param item 今の作業項目。プロダクトを送らなかったときに、今のプロダクトを知るのに使う。状態、続きのある中止か、今の値は、変えられるかを決めるのに使う。
 * @param productRepositories プロダクトのリポジトリを答える関数。プロダクトかリポジトリが送られたときだけ呼ぶ。
 * @param findCause 原因にしたい項目を引く関数。原因の項目を、今と違う値で送ったときだけ呼ぶ。
 * @param now 今の時刻を答える関数。開始日時を、今と違う値で送ったときだけ呼ぶ。省くと、どの新しい開始日時も受けない。
 * @returns 決まりに合えば空白を除いた変更を、合わなければ理由をすべて返す。
 */
export function validateWorkItemChanges(
  input: WorkItemChangesInput,
  item: Pick<
    WorkItem,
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
  > & {
    /** 今の作業項目の ID。原因に、自分自身を選べなくするのに使う。 */
    readonly id: string;
    readonly canceledMidRun: boolean;
    /** 開いた入力待ちの止まりがあるか。省くと、ない。入力待ちから中止した項目を、見分けるのに使う。 */
    readonly hasOpenInputRequest?: boolean;
    /** 変更を求めた入口。`mcp` のときだけ、入力待ちの項目の、タイトルと説明を変えさせない。省くと、画面と CLI の入口と同じ。 */
    readonly entry?: "human" | "mcp";
  },
  productRepositories: ProductRepositories,
  findCause: CauseLookup = () => undefined,
  now?: () => Date,
): Result<ValidWorkItemChanges> {
  const title = input.title?.trim();
  const {
    kind,
    description,
    productId,
    repository,
    causedBy,
    pattern,
    returnPatternToFactory,
    startAfter,
  } = input;

  // 改善の提案(追加元が `improvement`)は、MCP の入口から、どの状態でも、送ったどの値も変えられない。
  // 人が読んで承認する文を、呼んだ Claude が書き換えたり、承認の後に書き換えて、やり直させたりしないため。
  // 値が今と同じかは見ず、送った値をすべて `locked` で断る。画面と CLI は、変えられる。
  // 新しいモデルに足す、指示の見直しの項目も、追加元が同じなので、同じに断る。
  // 監査(追加元が `audit`)も同じである。頼みの文は、ファクトリーの決まった文で、呼んだ Claude が書き換えて、監査の見方を変えないため。
  if (
    item.entry === "mcp" &&
    (item.source === "improvement" || item.source === "audit")
  ) {
    const sent = (
      [
        ["title", title],
        ["kind", kind],
        ["description", description],
        ["productId", productId],
        ["repository", repository],
        ["causedBy", causedBy],
        ["pattern", pattern],
        ["startAfter", startAfter],
      ] as const
    ).filter(([, value]) => value !== undefined);
    if (sent.length > 0) {
      return {
        ok: false,
        errors: sent.map(([field]) => ({ field, code: "locked" })),
      };
    }
  }

  const kindIsValid = kind === undefined || isWorkItemKind(kind);
  // プロダクトもリポジトリも送らなければ、確かめるものがないので問い合わせない。
  const repositories =
    productId === undefined && repository === undefined
      ? undefined
      : repositoriesOf(
          productId === undefined ? item.productId : productId,
          productRepositories,
        );

  // 進行中、一時停止、入力待ち、確認待ちの間と、続きのある中止の間と、調査の結果を出した後は、プロダクトとリポジトリを変えない。
  // 調査とレビューの結果は、調べたリポジトリのものなので、結果を出した後に、リポジトリを付け替えない。
  // 今使っている値と同じなら、変えないので受ける。画面は、生の値ではなく、今使っている値を出して送るため。
  const holding =
    locksPlacement(item.status, item.canceledMidRun) || hasResult(item);
  const productLocked =
    holding && productId !== undefined && productId !== item.effectiveProductId;
  const repositoryLocked =
    holding &&
    repository !== undefined &&
    repository !==
      effectiveRepository(
        item.repository,
        repositoriesOf(item.effectiveProductId, productRepositories),
      );

  // 消えたプロダクトのリポジトリは確かめられない。同じ原因のエラーを2つ出さない。
  const productIssues = productLocked
    ? locked("productId")
    : productErrors(productId, repositories);
  const repositoryIssues =
    productIssues.length > 0 ? [] : repositoryErrors(repository, repositories);

  // 流れをまたぐ種別の変更は、値の形が正しいときだけ見る。
  const kindLocked =
    kind !== undefined &&
    isWorkItemKind(kind) &&
    crossesFlowBoundary(item.kind, kind);

  // 調査の結果を出した後は、問いを変えない。今の値と同じなら、変えないので受ける。
  // MCP の入口は、入力待ちの項目の、タイトルと説明も変えられない。続きの実行は、始まるときに項目のタイトルと説明を読んで頼まれる。
  // 人が止まりを読んで「続ける」を押した後に、呼んだ Claude が書き換えて、人の優先で動く実行に、別の頼みを渡せないようにするため。
  // 画面と CLI は、始まるまでの間も変えられる。人が自分で見て変えた値は、頼みに入る。
  // 入力待ちから中止した項目(開いた止まりが残る)も同じ。中止を元に戻すと、入力待ちに戻って、同じ止まりに答えられるため。
  const questionLocked =
    locksQuestion(item) ||
    (item.entry === "mcp" &&
      (item.status === "awaiting_input" ||
        (item.status === "canceled" && item.hasOpenInputRequest === true)));
  const titleLocked =
    questionLocked && title !== undefined && title !== item.title;
  const descriptionLocked =
    questionLocked &&
    description !== undefined &&
    description !== item.description;

  // 送った値が今と違うときは、結べるかを確かめる。
  // 今と同じ値は、結べるかを確かめない。原因の項目が、結んだ後に削除されていても、ほかの値を変えられるようにするため。
  const nextKind = kindIsValid ? (kind ?? item.kind) : undefined;
  // 原因の項目を送らずに、不具合から別の種別へ変えるとき。
  // 結んだ原因の項目が見えるなら、外してから変えるよう断る(`locked`)。
  // 原因の項目を削除してあれば、詳細には出ず、外す手段がないので、同じ更新で外す。
  const keptCause =
    nextKind !== undefined &&
    nextKind !== "bug" &&
    item.kind === "bug" &&
    causedBy === undefined
      ? (item.causedBy ?? null)
      : null;
  const clearsHiddenCause =
    keptCause !== null && findCause(keptCause) === undefined;
  const causeIssues =
    nextKind === undefined
      ? []
      : keptCause !== null
        ? clearsHiddenCause
          ? []
          : locked("causedBy")
        : causeErrors(
            {
              kind: nextKind,
              causedBy: causedBy === undefined ? item.causedBy : causedBy,
            },
            findCause,
            item,
          );

  // 送ったパターンは、変更後の種別で確かめる。種別が変わるときも、流れをまたがないので、選べるパターンは同じである。
  const patternIssue =
    nextKind === undefined
      ? { errors: [], value: null }
      : patternChoice(nextKind, pattern);
  const patternLocked =
    pattern !== undefined &&
    patternIssue.errors.length === 0 &&
    patternIssue.value !== (item.pattern ?? null) &&
    locksPattern(item);

  // MCP の入口は、パターンを送ったら、今の値と同じでも断る。入口が入力に載せなくても、ここでも断る(docs/development/entries.md)。
  const patternRefusedForEntry = item.entry === "mcp" && pattern !== undefined;

  // ファクトリーに選び直させる変更は、MCP の入口からは断る。パターンを選ぶのと同じく、設計の費用と時間がかかる選びに戻すため。
  // パターンと一緒には送れない。ファクトリーに任せる選びと、人が選ぶ選びが、同じ変更で食い違うため。
  // ファクトリーにパターンを選ばせられない項目(`routesPattern`)は、断る。作業を始めた後(`locksPattern`)は、パターンを変えないので、断る。
  const returnsPattern = returnPatternToFactory === true;
  const returnIssues: readonly FieldError[] = !returnsPattern
    ? []
    : item.entry === "mcp"
      ? locked("returnPatternToFactory")
      : pattern !== undefined
        ? invalidValue("patternChosenBy")
        : !routesPattern(item)
          ? invalidValue("returnPatternToFactory")
          : locksPattern(item)
            ? locked("returnPatternToFactory")
            : [];

  const startAfterIssues =
    startAfter === undefined || sameStartAfter(startAfter, item.startAfter)
      ? []
      : locksStartAfter(item.status)
        ? locked("startAfter")
        : startAfterErrors(startAfter, now);

  const errors = [
    ...(title === undefined
      ? []
      : titleLocked
        ? locked("title")
        : requiredText("title", title, TITLE_MAX_LENGTH)),
    ...(kindIsValid ? [] : invalidValue("kind")),
    ...(kindLocked ? locked("kind") : []),
    ...causeIssues,
    ...productIssues,
    ...(repositoryLocked ? locked("repository") : repositoryIssues),
    ...(description === undefined
      ? []
      : descriptionLocked
        ? locked("description")
        : optionalText("description", description, DESCRIPTION_MAX_LENGTH)),
    ...(patternLocked || patternRefusedForEntry
      ? locked("pattern")
      : patternIssue.errors),
    ...returnIssues,
    ...startAfterIssues,
  ];
  if (!kindIsValid || errors.length > 0) return { ok: false, errors };

  // 人がパターンを送ると、今と同じ値でも、人が選んだことにする。人の選びは、ファクトリーの判断に勝つ。
  // 作業を始めた後(`locksPattern`)は、今と同じ値を送っても、選び手を変えない。始めた後は、記録を残すため。
  // 送らずに、ファクトリーが選んだ項目のタイトルか説明を変えるときは、選びを消す。文が変わったので、選び直すため。
  // 作業を始めた後(`locksPattern`)は、パターンを変えないので、選びも消さない。
  // MCP の入口は、消さない。つないだモデルが、文を書き換えて、自分の工程の選びを消せないようにするため(docs/development/entries.md)。
  const textChanged =
    (title !== undefined && title !== item.title) ||
    (description !== undefined && description !== item.description);
  // ファクトリーに選び直させるときは、選びと判断の印を消す。判断の印が残ると、試みた項目に見えて、選び直さないため。
  const patternValue: Pick<
    ValidWorkItemChanges,
    "pattern" | "patternChosenBy" | "patternJudgedAt"
  > = returnsPattern
    ? { pattern: null, patternChosenBy: null, patternJudgedAt: null }
    : pattern !== undefined
      ? locksPattern(item)
        ? { pattern: patternIssue.value }
        : { pattern: patternIssue.value, patternChosenBy: "human" }
      : item.patternChosenBy === "factory" &&
          textChanged &&
          !locksPattern(item) &&
          item.entry !== "mcp"
        ? { pattern: null, patternChosenBy: null }
        : {};

  return {
    ok: true,
    value: {
      ...(title === undefined ? {} : { title }),
      ...(kind === undefined ? {} : { kind }),
      ...(description === undefined ? {} : { description }),
      ...(productId === undefined ? {} : { productId }),
      ...(repository === undefined ? {} : { repository }),
      ...(clearsHiddenCause
        ? { causedBy: null }
        : causedBy === undefined
          ? {}
          : { causedBy }),
      ...patternValue,
      ...(startAfter === undefined ? {} : { startAfter }),
    },
  };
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
 * 今の作業項目に変更を当てる。
 *
 * @param item 今の作業項目。
 * @param changes `validateWorkItemChanges` が確かめた変更。
 * プロダクトは生の値と比べる。消したプロダクトに null を送ると、変わったとして書く。
 * リポジトリを送らずにプロダクトを変えると、リポジトリを null にする。同じプロダクトを送っても、リポジトリは残す。
 * パターンを送らずに種別を変えると、パターンは残す。ただし、変更後の種別が選べないパターンなら、null にして、選び手と理由も null にする。
 * 変更が選び手を持つときは(`patternChosenBy`)、選び手を変更の値にして、理由を null にする。選び手が `human` なら、判断の印も null にする。
 * 判断の印を null で持つ変更(ファクトリーに選び直させる変更)は、判断の印も null にする。
 * 選び手を持たない変更は、選び手と理由と判断の印を、今の値のまま残す。
 *
 * @returns 値が変わるなら、当てた後のタイトル、種別、説明、プロダクト、リポジトリ、原因の項目、パターン、パターンの選び手と理由と判断の印、開始日時。変わらなければ undefined で、書かなくてよいことを表す。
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
    patternReason: chooserChanged ? null : (item.patternReason ?? null),
    patternJudgedAt:
      changes.patternChosenBy === "human" || changes.patternJudgedAt === null
        ? null
        : currentJudgedAt,
    startAfter:
      changes.startAfter === undefined
        ? (item.startAfter ?? null)
        : changes.startAfter,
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
    next.patternReason !== (item.patternReason ?? null) ||
    next.patternJudgedAt?.getTime() !== currentJudgedAt?.getTime() ||
    !sameStartAfter(next.startAfter, item.startAfter);
  return changed ? next : undefined;
}

/**
 * 決まりに合う入力から、新しい作業項目を作る。
 *
 * 項目の ID、登録日時の順に、`supply` から1度ずつ取り出す。
 *
 * @param input `validateWorkItemInput` が確かめた入力。
 * @param supply ID と登録日時を取り出す関数。呼び出し側が ports から作って渡す。
 * @param entry 作った入口と、作った直後の状態。保留で作るのは、作ってから保留にする間に、自動の着手が始めないようにするため。
 * @returns `entry` の入口と状態を持つ作業項目。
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
    patternReason: null,
    patternJudgedAt: null,
    startAfter: input.startAfter,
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
 * DB から読み戻した値を、作業項目に戻す。
 *
 * @param stored DB の1行。
 * @returns 通し番号、種別、状態、入口、登録日時、更新日時、開始日時が正しければ作業項目を、正しくなければ理由を返す。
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
  // `restore` は一覧と共用で、一覧の行は更新日時を持たないので、ここで足して確かめる。
  // パターンと、その選び手と判断の印も一覧の行は持たないので、ここで確かめる。種別が読めないときは、種別の選べるパターンを調べられないので、値の形だけを見る。
  const errors = [
    ...(restored.ok ? [] : restored.errors),
    ...(Number.isNaN(stored.updatedAt.getTime())
      ? invalidValue("updatedAt")
      : []),
    ...(pattern === undefined ||
    (restored.ok &&
      pattern !== null &&
      !allowsPattern(restored.value.kind, pattern))
      ? invalidValue("pattern")
      : []),
    ...(patternChosenBy === undefined ? invalidValue("patternChosenBy") : []),
    ...(patternJudgedAt !== null && Number.isNaN(patternJudgedAt.getTime())
      ? invalidValue("patternJudgedAt")
      : []),
    ...(textUpdatedAt !== null && Number.isNaN(textUpdatedAt.getTime())
      ? invalidValue("textUpdatedAt")
      : []),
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
      patternReason: stored.patternReason ?? null,
      patternJudgedAt,
      textUpdatedAt,
    },
  };
}

/**
 * DB から読み戻した一覧用の値を、一覧の作業項目に戻す。
 *
 * @param stored DB の一覧用の1行。
 * @returns 通し番号、種別、状態、入口、登録日時、終わった時刻、開始日時が正しければ一覧の作業項目を、正しくなければ理由を返す。
 */
export function restoreWorkItemSummary(
  stored: StoredWorkItemSummary,
): Result<WorkItemSummary> {
  const restored = restore(stored);
  // `restore` は詳細と共用で、詳細の行は終わった時刻を持たないので、ここで足して確かめる。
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
