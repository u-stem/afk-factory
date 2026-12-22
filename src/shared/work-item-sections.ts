import type { Factory, WorkItemStatus } from "@/shared/api-types";
import type {
  FindingFixWait,
  ReviewResultWait,
} from "@/shared/finding-fix-text";
import { type IdleStatusSource, updatePendingText } from "@/shared/idle-status";

/** 要対応、自動、保留のタブの、状態ごとの区切り。 */
export type SectionId =
  | "awaiting_input"
  | "failed"
  | "in_review"
  | "paused"
  | "running"
  | "merge_checking"
  | "awaiting_children"
  | "todo"
  | "on_hold";

/**
 * 区切りの並び。人の出番の順で、人が手を付けるもの(入力待ち、失敗、確認待ち、一時停止)を上に、ファクトリーに任せたもの(進行中、待機中)を下に置く。
 * 入力待ちは、作業のフォルダを残して人の補足を待っているので、いちばん上に置く。
 * 確認待ちの区切り(`in_review`)には、PR の確認待ち(`in_review`)と、調査の結果の確認待ち(`reported`)が一緒に並ぶ。人が待たれている状態は、1つの名前で呼ぶため。
 * 保留は、人が手を付ける必要もファクトリーが進める予定もないので、いちばん下に置く。
 *
 * 一時停止は、再開するか中止するかを人が決めるまで進まないので、進行中より上に置く。
 * マージ後の CI 待ち(`merge_checking`)は、進行中の下、待機中の上に置く。ファクトリーが CI の結果を待っている間は自動のタブに、CI が失敗したか終わらないときは、人が決めるので要対応のタブに並ぶ(`postMergeProblem`)。どちらのタブでも、この位置である。
 * 子の完了待ち(`awaiting_children`)は、マージ後の CI 待ちの下、待機中の上に置く。子が進む間は自動のタブに、失敗か中止の子か、ごみ箱の子があるときは、人が決めるので要対応のタブに並ぶ(`childrenProgress`)。どちらのタブでも、この位置である。
 */
export const SECTION_ORDER = [
  "awaiting_input",
  "failed",
  "in_review",
  "paused",
  "running",
  "merge_checking",
  "awaiting_children",
  "todo",
  "on_hold",
] as const satisfies readonly SectionId[];

// 区切りの見出しの横に添える、並びの意味。ない区切りは添えない。`afkctl list` は、`sectionNote` を通して出す。
// 画面の一覧は、いつもの振る舞いを言い直すだけの文を出さないので、`abnormalSectionNote` だけを通して出す。
const SECTION_NOTES: Partial<Record<SectionId, string>> = {
  todo: "上から順に着手します",
  on_hold: "着手されません",
};

// 自動進行が切れているときの、待機中の見出しの横の文。切れていると、待機中の項目は着手されない。
// 保留の文(「着手されません」)と言い回しをそろえる。
const AUTO_RUN_OFF_TODO_NOTE = "自動進行が切れているため着手されません";

/** 待機中の見出しの横の文を決めるための、ファクトリーの状態。 */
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
 * 区切りに、いつもと違うことを伝える文を決める。
 *
 * 伝えるのは、自動進行が切れていて、待機中の項目が着手されないことだけである。
 * 自動の更新のために着手を控えていることは、画面ではファクトリーの知らせが伝えるので、ここでは伝えない。同じ文が2つ並ぶため。
 * ファクトリーの状態を読めていないとき(`factory` が undefined)は、伝えない。切れていると分からないものを、切れていると言わないため。
 *
 * @param id 区切り。
 * @param factory ファクトリーの状態(`sectionFactory`)。読めていなければ undefined。
 * @returns 伝える文。いつもどおりなら undefined。
 */
export function abnormalSectionNote(
  id: SectionId,
  factory: SectionFactory | undefined,
): string | undefined {
  return id === "todo" && factory?.autoRun === false
    ? AUTO_RUN_OFF_TODO_NOTE
    : undefined;
}

/**
 * 区切りの見出しの横に添える文を決める。
 *
 * 待機中の文は、自動進行が切れているときと、自動の更新のために着手を控えているときに替える。どちらも、上から順には着手されないため。
 * 2つが重なるときは、自動進行の文にする。更新が入った後も、着手されないため。
 * `afkctl list` にはファクトリーの知らせがないので、着手を控えていることも、ここで伝える。
 *
 * @param id 区切り。
 * @param factory ファクトリーの状態(`sectionFactory`)。読めていなければ undefined。
 * @returns 添える文。添えない区切りは undefined。
 */
export function sectionNote(
  id: SectionId,
  factory: SectionFactory | undefined,
): string | undefined {
  const pending = id === "todo" ? factory?.updatePending : null;
  return abnormalSectionNote(id, factory) ?? pending ?? SECTION_NOTES[id];
}

// 終わった項目(完了と中止)は、要対応、自動、保留のタブの区切りに入れない。終了のタブに並ぶため。
const SECTION_OF = {
  awaiting_input: "awaiting_input",
  failed: "failed",
  in_review: "in_review",
  // 調査の結果の確認待ちは、PR の確認待ちと同じ区切りに並べる。行は、種別と2行目で見分ける。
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
 * 一覧が、項目を置く状態を答える。タブと区切りは、この状態で決める。
 *
 * 確認待ちのレビューの項目が、指摘の修正かその後の再レビューを待っている間は、人の出番ではない。ファクトリーが進めているので、進行中に置く。
 * PR の確認待ちの項目が、その PR のレビューの結果を待っている間も、同じである。
 * 待っているかは、サーバーが決める(`findingFixWait` と `reviewResultWait`)。「おかえり」の「あなたの番」も、同じ答えで決める。
 * ほかの項目は、自分の状態に置く。
 *
 * @param item 項目の状態と、指摘の修正かレビューの結果を待っているか。
 */
export function listedStatusOf(item: {
  readonly status: WorkItemStatus;
  readonly findingFixWait?: FindingFixWait | null | undefined;
  readonly reviewResultWait?: ReviewResultWait | null | undefined;
}): WorkItemStatus {
  const waiting =
    (item.status === "reported" && item.findingFixWait != null) ||
    (item.status === "in_review" && item.reviewResultWait != null);
  return waiting ? "running" : item.status;
}

/**
 * 状態が並ぶ区切りを答える。
 *
 * @param status 項目の状態。
 * @returns 区切り。終わった項目(完了と中止)は、区切りに入れないので undefined。
 */
export function sectionOf(status: WorkItemStatus): SectionId | undefined {
  return SECTION_OF[status];
}

/**
 * 項目が終わっている(完了か中止)かを答える。終わった項目は、ほかのタブではなく終了のタブに並ぶ。
 *
 * @param status 項目の状態。
 */
export function isFinished(status: WorkItemStatus): boolean {
  return sectionOf(status) === undefined;
}

/**
 * 終わっていない作業項目を、状態の区切りに分ける。
 *
 * 区切りは人の出番の順に並べる。項目がない区切りは返さない。
 * 終わった項目は、どの区切りにも入れない。
 *
 * @param items 一覧の並び順の項目。
 * @returns 区切りと、その中の項目。各区切りの中は、一覧の並び順のまま。
 */
export function groupWorkItems<
  T extends {
    readonly status: WorkItemStatus;
    readonly findingFixWait?: FindingFixWait | null | undefined;
    readonly reviewResultWait?: ReviewResultWait | null | undefined;
  },
>(
  items: readonly T[],
): readonly { readonly id: SectionId; readonly items: readonly T[] }[] {
  return SECTION_ORDER.flatMap((id) => {
    const inSection = items.filter(
      (item) => sectionOf(listedStatusOf(item)) === id,
    );
    return inSection.length === 0 ? [] : [{ id, items: inSection }];
  });
}
