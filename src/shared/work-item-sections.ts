import type { Factory, WorkItemStatus } from "@/shared/api-types";
import type {
  FindingFixWait,
  ReviewResultWait,
} from "@/shared/finding-fix-text";
import { type IdleStatusSource, updatePendingText } from "@/shared/idle-status";
import { waitsForStart } from "@/shared/start-after-text";
import { STATUS_LABELS } from "@/shared/work-item-labels";

/**
 * 要対応、自動、保留のタブの区切り。状態ごとに1つである。
 * 例外は、次の2つである。どちらも、項目の状態は変えない。
 * - `review_waiting`(レビュー・修正待ち): 確認待ちの項目のうち、レビューか指摘の修正を待つものを分けて並べる(`sectionOf`)
 * - `scheduled`(予約): 着手待ちの項目のうち、開始日時がまだ来ていないものを分けて並べる(`isScheduled`)
 */
export type SectionId =
  | "awaiting_input"
  | "failed"
  | "in_review"
  | "paused"
  | "running"
  | "review_waiting"
  | "merge_checking"
  | "awaiting_children"
  | "todo"
  | "scheduled"
  | "on_hold";

/**
 * 区切りの並び。人の出番の順で、人が手を付けるもの(入力待ち、失敗、確認待ち、一時停止)を上に、ファクトリーに任せたもの(進行中、着手待ち)を下に置く。
 * 入力待ちは、作業のフォルダを残して人の補足を待っているので、いちばん上に置く。
 * 確認待ちの区切り(`in_review`)には、PR の確認待ち(`in_review`)と、調査の結果の確認待ち(`reported`)が一緒に並ぶ。人が待たれている状態は、1つの名前で呼ぶため。
 * 予約(`scheduled`)は、時刻が来るまで着手の順に入らないので、着手待ちの下に置く。
 * 保留は、人が手を付ける必要もファクトリーが進める予定もないので、いちばん下に置く。
 *
 * 一時停止は、再開するか中止するかを人が決めるまで進まないので、進行中より上に置く。
 * レビュー・修正待ち(`review_waiting`)は、進行中のすぐ下に置く。項目自身の実行は動いていないが、ほかの項目の実行が進めているため。
 * マージ後の CI 待ち(`merge_checking`)は、レビュー・修正待ちの下、着手待ちの上に置く。ファクトリーが CI の結果を待っている間は自動のタブに、CI が失敗したか終わらないときは、人が決めるので要対応のタブに並ぶ(`postMergeProblem`)。どちらのタブでも、この位置である。
 * 子の完了待ち(`awaiting_children`)は、マージ後の CI 待ちの下、着手待ちの上に置く。子が進む間は自動のタブに、失敗か中止の子か、ごみ箱の子があるときは、人が決めるので要対応のタブに並ぶ(`childrenProgress`)。どちらのタブでも、この位置である。
 */
export const SECTION_ORDER = [
  "awaiting_input",
  "failed",
  "in_review",
  "paused",
  "running",
  "review_waiting",
  "merge_checking",
  "awaiting_children",
  "todo",
  "scheduled",
  "on_hold",
] as const satisfies readonly SectionId[];

/** 区切りの見出し。状態の表示名(`STATUS_LABELS`)と同じ言葉である。状態でない「レビュー・修正待ち」と「予約」だけは、ここで決める。画面と `afkctl list` が使う。 */
export const SECTION_LABELS = {
  awaiting_input: STATUS_LABELS.awaiting_input,
  failed: STATUS_LABELS.failed,
  in_review: STATUS_LABELS.in_review,
  paused: STATUS_LABELS.paused,
  running: STATUS_LABELS.running,
  review_waiting: "レビュー・修正待ち",
  merge_checking: STATUS_LABELS.merge_checking,
  awaiting_children: STATUS_LABELS.awaiting_children,
  todo: STATUS_LABELS.todo,
  scheduled: "予約",
  on_hold: STATUS_LABELS.on_hold,
} as const satisfies Record<SectionId, string>;

// 区切りの見出しの横に添える、並びの意味。ない区切りは添えない。`afkctl list` は、`sectionNote` を通して出す。
// 画面の一覧は、いつもの振る舞いを言い直すだけの文を出さないので、`abnormalSectionNote` だけを通して出す。
const SECTION_NOTES: Partial<Record<SectionId, string>> = {
  todo: "上から順に着手します",
  on_hold: "着手されません",
};

// 自動進行が切れているときの、着手待ちの見出しの横の文。切れていると、着手待ちの項目は始まらない。
// 保留の文(「着手されません」)と言い回しをそろえる。
const AUTO_RUN_OFF_TODO_NOTE = "自動進行が切れているため着手されません";

// 自動進行が切れているときの、予約の見出しの横の文。日時が来れば始まると読めるので、始まらないことを言う。
const AUTO_RUN_OFF_SCHEDULED_NOTE =
  "自動進行が切れているため日時が来ても着手されません";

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
 * 区切りに、いつもと違うことを伝える文を決める。
 *
 * 伝えるのは、自動進行が切れていて、着手待ちと予約の項目が始まらないことだけである。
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
  if (factory?.autoRun !== false) return undefined;
  switch (id) {
    case "todo":
      return AUTO_RUN_OFF_TODO_NOTE;
    case "scheduled":
      return AUTO_RUN_OFF_SCHEDULED_NOTE;
    default:
      return undefined;
  }
}

/**
 * 区切りの見出しの横に添える文を決める。
 *
 * 着手待ちの文は、自動進行が切れているときと、自動の更新のために着手を控えているときに替える。どちらも、上から順には着手されないため。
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
 * 項目が並ぶ区切りを答える。着手待ちの項目が、開始日時を待って予約に並ぶかは見ない(`groupWorkItems`)。
 *
 * 確認待ちのレビューの項目が、指摘の修正かその後の再レビューを待っている間は、人の出番ではない。ファクトリーが進めているが、項目自身の実行は動いていないので、進行中と分けて、レビュー・修正待ちに置く。
 * PR の確認待ちの項目が、その PR のレビューの結果を待っている間も、同じである。
 * 待っているかは、サーバーが決める(`findingFixWait` と `reviewResultWait`)。「おかえり」の「あなたの番」も、同じ答えで決める。
 * ほかの項目は、自分の状態の区切りに置く。
 *
 * @param item 項目の状態と、指摘の修正かレビューの結果を待っているか。
 * @returns 区切り。終わった項目(完了と中止)は、区切りに入れないので undefined。
 */
export function sectionOf(item: {
  readonly status: WorkItemStatus;
  readonly findingFixWait?: FindingFixWait | null | undefined;
  readonly reviewResultWait?: ReviewResultWait | null | undefined;
}): SectionId | undefined {
  const waiting =
    (item.status === "reported" && item.findingFixWait != null) ||
    (item.status === "in_review" && item.reviewResultWait != null);
  return waiting ? "review_waiting" : SECTION_OF[item.status];
}

/**
 * 項目が終わっている(完了か中止)かを答える。終わった項目は、ほかのタブではなく終了のタブに並ぶ。
 *
 * @param status 項目の状態。
 */
export function isFinished(status: WorkItemStatus): boolean {
  return SECTION_OF[status] === undefined;
}

/**
 * 項目が、予約の区切りに並ぶかを答える。着手待ちで、開始日時がまだ来ていない項目である。
 *
 * @param item 項目の状態と、開始日時(ISO 8601)。
 * @param now 今の時刻(エポックからのミリ秒)。
 */
export function isScheduled(
  item: Parameters<typeof waitsForStart>[0],
  now: number,
): boolean {
  return item.status === "todo" && waitsForStart(item, now);
}

/**
 * 終わっていない作業項目を、区切りに分ける。画面の一覧と `afkctl list` が、同じ分け方と並びを使う。
 *
 * 区切りは人の出番の順に並べる。項目がない区切りは返さない。
 * 終わった項目は、どの区切りにも入れない。
 * 着手待ちの項目のうち、開始日時がまだ来ていないものは、予約に入れる。保留の項目は、開始日時を持っていても、保留に入れる。
 *
 * @param items 一覧の並び順の項目。
 * @param now 今の時刻(エポックからのミリ秒)。開始日時が来たかを決めるのに使う。
 * @returns 区切りと、その中の項目。予約の中は、開始日時の早い順で、同じ日時なら一覧の並び順。ほかの区切りの中は、一覧の並び順のまま。
 */
export function groupWorkItems<
  T extends {
    readonly status: WorkItemStatus;
    readonly findingFixWait?: FindingFixWait | null | undefined;
    readonly reviewResultWait?: ReviewResultWait | null | undefined;
    readonly startAfter?: string | null | undefined;
  },
>(
  items: readonly T[],
  now: number,
): readonly { readonly id: SectionId; readonly items: readonly T[] }[] {
  return SECTION_ORDER.flatMap((id) => {
    const inSection = items.filter(
      (item) => (isScheduled(item, now) ? "scheduled" : sectionOf(item)) === id,
    );
    if (inSection.length === 0) return [];
    return [
      {
        id,
        items: id === "scheduled" ? byStartAfter(inSection) : inSection,
      },
    ];
  });
}

// 開始日時の早い順に並べる。同じ日時の項目は、渡された順のまま残る(並べ替えは安定である)。
function byStartAfter<
  T extends { readonly startAfter?: string | null | undefined },
>(items: readonly T[]): readonly T[] {
  // 予約の項目は、必ず開始日時を持つ(`isScheduled`)。
  const at = (item: T) => Date.parse(String(item.startAfter));
  return items.toSorted((a, b) => at(a) - at(b));
}
