import type { Factory, WorkItemStatus } from "@/shared/api-types";
import {
  type ChildrenProgressField,
  childrenStalled,
} from "@/shared/children-progress-text";
import type { FactoryWait, FindingFixWait } from "@/shared/finding-fix-text";
import { type IdleStatusSource, updatePendingText } from "@/shared/idle-status";
import type { PostMergeProblemText } from "@/shared/post-merge-text";

/**
 * タスクを、それだけで見たときの、進み具合の区分。状態ごとに1つである。
 * 例外は `waiting` で、ほかの作業か CI が終わるまで進まないタスクを、状態によらずまとめる(`sectionOf`)。タスクの状態は変えない。
 *
 * 一覧の区切り(`WorkSectionId`)は、これと、人の番かどうかから決まる。
 */
export type SectionId =
  | "awaiting_input"
  | "failed"
  | "in_review"
  | "paused"
  | "merge_checking"
  | "awaiting_children"
  | "running"
  | "waiting"
  | "todo"
  | "on_hold";

// 着手待ちの見出しの横に添える、並びの意味。いつもの振る舞いを言い直すだけなので、`afktory list` だけが出し、画面は出さない。
const TODO_NOTE = "上から順に着手します";

// 自動進行が切れているときの、着手待ちの見出しの横の文。切れていると、着手待ちのタスクは始まらない。
const AUTO_RUN_OFF_TODO_NOTE = "自動進行が無効のため着手されません";

/** 着手待ちの見出しの横の文を決めるための、ファクトリーの状態。 */
export type SectionFactory = {
  /** 自動進行が入っているか。 */
  readonly autoRun: boolean;
  /** 自動の更新のために、新しい着手を控えている間の文(`updatePendingText`)。控えていなければ null。 */
  readonly updatePending: string | null;
};

/**
 * ファクトリーの状態から、見出しの横の文を決めるための値を取り出す。
 *
 * @param factory ファクトリーの状態。読めていなければ null か undefined。
 * @returns 取り出した値。ファクトリーの状態を読めていなければ undefined。
 */
export function sectionFactory(
  factory:
    | (Pick<IdleStatusSource, "idleReason" | "update"> & {
        readonly settings: Pick<Factory["settings"], "autoRun">;
      })
    | null
    | undefined,
): SectionFactory | undefined {
  return factory === null || factory === undefined
    ? undefined
    : {
        autoRun: factory.settings.autoRun,
        updatePending: updatePendingText(factory) ?? null,
      };
}

/**
 * 自動進行が切れているため、着手待ちのタスクが始まらないことを伝える文を決める。
 *
 * 自動の更新のために着手を控えていることは、画面ではファクトリーの知らせが伝えるので、ここでは伝えない。同じ文が2つ並ぶため。
 * ファクトリーの状態を読めていないとき(`factory` が undefined)は、伝えない。切れていると分からないものを、切れていると言わないため。
 *
 * @param factory ファクトリーの状態(`sectionFactory`)。読めていなければ undefined。
 * @returns 伝える文。いつもどおりなら undefined。
 */
export function autoRunOffNoteOf(
  factory: SectionFactory | undefined,
): string | undefined {
  return factory?.autoRun === false ? AUTO_RUN_OFF_TODO_NOTE : undefined;
}

/**
 * `afktory list` の、着手待ちの見出しの横に添える文を決める。
 *
 * 自動進行が切れているときと、自動の更新のために着手を控えているときは、いつもの文から替える。どちらも、上から順には着手されないため。
 * 2つが重なるときは、自動進行の文にする。更新が入った後も、着手されないため。
 * `afktory list` にはファクトリーの知らせがないので、着手を控えていることも、ここで伝える。
 *
 * @param factory ファクトリーの状態(`sectionFactory`)。読めていなければ undefined。
 * @returns 添える文。
 */
export function todoNoteOf(factory: SectionFactory | undefined): string {
  return autoRunOffNoteOf(factory) ?? factory?.updatePending ?? TODO_NOTE;
}

// 終わったタスク(完了と中止)は、区分を持たない。履歴に並ぶため。
const SECTION_OF = {
  awaiting_input: "awaiting_input",
  failed: "failed",
  in_review: "in_review",
  // 人が待たれている状態は、1つの名前で呼ぶため、調査の結果の確認待ちも、PR の確認待ちと同じにする。
  reported: "in_review",
  paused: "paused",
  running: "running",
  merge_checking: "merge_checking",
  awaiting_children: "awaiting_children",
  todo: "todo",
  on_hold: "on_hold",
  done: undefined,
  canceled: undefined,
} as const satisfies Record<WorkItemStatus, SectionId | undefined>;

/**
 * タスクの、進み具合の区分を答える。親か元のタスクの行に入るかは見ない。
 *
 * 確認待ちのレビューのタスクが、指摘の修正かその後の再レビューを待っている間は、人の出番ではない。ファクトリーが進めているが、タスク自身の実行は動いていないので、進行中と分けて、`waiting` とする。
 * PR の確認待ちのタスクが、レビューか修正依頼をファクトリーが進めるのを待っている間も、同じである。
 * 待っているかは、サーバーが決める(`findingFixWait` と `factoryWait`)。「おかえり」の「あなたの番」も、同じ答えで決める。
 * マージ後の CI 待ちとサブタスクの完了待ちのタスクも、人に知らせる問題がなければ、`waiting` とする。
 * ほかのタスクは、自分の状態の区分とする。
 *
 * @param item タスクの状態と、指摘の修正か、ファクトリーが PR を進めるのを待っているかと、マージの後の問題と、サブタスクの進み具合。省いた欄は、ないとする。
 * @returns 区分。終わったタスク(完了と中止)は undefined。
 */
export function sectionOf(item: SectionItem): SectionId | undefined {
  return waitsForResult(item) ? "waiting" : SECTION_OF[item.status];
}

/** タスクの区分を決める材料。 */
type SectionItem = {
  readonly status: WorkItemStatus;
  readonly findingFixWait?: FindingFixWait | null | undefined;
  readonly factoryWait?: FactoryWait | null | undefined;
  readonly postMergeProblem?: PostMergeProblemText | null | undefined;
} & ChildrenProgressField;

// 着手待ちでないタスクが、人の出番ではなく、ほかの作業か CI の終わりを待っているか。
function waitsForResult(item: SectionItem): boolean {
  switch (item.status) {
    case "reported":
      return item.findingFixWait != null;
    case "in_review":
      return item.factoryWait != null;
    case "merge_checking":
      return item.postMergeProblem == null;
    case "awaiting_children":
      return !childrenStalled(item);
    default:
      return false;
  }
}

/**
 * タスクが終わっている(完了か中止)かを答える。終わったタスクは、履歴に並ぶ。
 *
 * @param status タスクの状態。
 */
export function isFinished(status: WorkItemStatus): boolean {
  return SECTION_OF[status] === undefined;
}
