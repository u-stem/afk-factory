import type { Factory, StartBlocker, WorkItemStatus } from "@/shared/api-types";
import {
  type ChildrenProgressField,
  childrenStalled,
} from "@/shared/children-progress-text";
import type { FactoryWait, FindingFixWait } from "@/shared/finding-fix-text";
import { type IdleStatusSource, updatePendingText } from "@/shared/idle-status";
import type { PostMergeProblemText } from "@/shared/post-merge-text";
import { waitsForStart } from "@/shared/start-after-text";
import { STATUS_LABELS } from "@/shared/work-item-labels";

/**
 * 要対応、自動、保留のタブの区切り。状態ごとに1つである。
 * 例外は、次の2つである。どちらも、項目の状態は変えない。
 * - `waiting`(結果待ち): ほかの作業か CI が終わるまで進まない項目を、状態によらずまとめて並べる(`sectionOf` と `todoSectionOf`)
 * - `scheduled`(予約): 着手待ちの項目のうち、開始日時がまだ来ていないものを分けて並べる(`todoSectionOf`)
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
 * マージ後の CI 待ち(`merge_checking`)とサブ項目の完了待ち(`awaiting_children`)の区切りには、人が決める項目だけが並ぶ。CI が失敗したか終わらない項目(`postMergeProblem`)と、失敗か中止のサブ項目か、ごみ箱のサブ項目がある親(`childrenStalled`)である。人の出番なので、進行中より上に置く。
 * 結果待ち(`waiting`)は、進行中のすぐ下に置く。項目自身の実行は動いていないが、ほかの作業か CI が進んでいるため。枠が空いても順番では始まらないので、着手待ちとは分ける。
 */
export const SECTION_ORDER = [
  "awaiting_input",
  "failed",
  "in_review",
  "paused",
  "merge_checking",
  "awaiting_children",
  "running",
  "waiting",
  "todo",
  "scheduled",
  "on_hold",
] as const satisfies readonly SectionId[];

/** 区切りの見出し。状態の表示名(`STATUS_LABELS`)と同じ言葉である。状態でない「結果待ち」と「予約」だけは、ここで決める。画面と `afkctl list` が使う。 */
export const SECTION_LABELS = {
  awaiting_input: STATUS_LABELS.awaiting_input,
  failed: STATUS_LABELS.failed,
  in_review: STATUS_LABELS.in_review,
  paused: STATUS_LABELS.paused,
  merge_checking: STATUS_LABELS.merge_checking,
  awaiting_children: STATUS_LABELS.awaiting_children,
  running: STATUS_LABELS.running,
  waiting: "結果待ち",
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
 * 項目が並ぶ区切りを答える。着手待ちの項目が、予約か結果待ちに並ぶかは見ない(`todoSectionOf`)。タブは、どれでも自動なので変わらない。
 *
 * 確認待ちのレビューの項目が、指摘の修正かその後の再レビューを待っている間は、人の出番ではない。ファクトリーが進めているが、項目自身の実行は動いていないので、進行中と分けて、結果待ちに置く。
 * PR の確認待ちの項目が、レビューか修正依頼をファクトリーが進めるのを待っている間も、同じである。
 * 待っているかは、サーバーが決める(`findingFixWait` と `factoryWait`)。「おかえり」の「あなたの番」も、同じ答えで決める。
 * マージ後の CI 待ちとサブ項目の完了待ちの項目も、人に知らせる問題がなければ、結果待ちに置く。
 * ほかの項目は、自分の状態の区切りに置く。
 *
 * @param item 項目の状態と、指摘の修正か、ファクトリーが PR を進めるのを待っているかと、マージの後の問題と、サブ項目の進み具合。省いた欄は、ないとする。
 * @returns 区切り。終わった項目(完了と中止)は、区切りに入れないので undefined。
 */
export function sectionOf(item: SectionItem): SectionId | undefined {
  return waitsForResult(item) ? "waiting" : SECTION_OF[item.status];
}

/** 項目が並ぶ区切りを決める材料。着手待ちの項目の、着手できない理由と開始日時は含めない(`TodoItem`)。 */
type SectionItem = {
  readonly status: WorkItemStatus;
  readonly findingFixWait?: FindingFixWait | null | undefined;
  readonly factoryWait?: FactoryWait | null | undefined;
  readonly postMergeProblem?: PostMergeProblemText | null | undefined;
} & ChildrenProgressField;

// 着手待ちでない項目が、人の出番ではなく、ほかの作業か CI の終わりを待っているか。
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
 * 項目が終わっている(完了か中止)かを答える。終わった項目は、ほかのタブではなく終了のタブに並ぶ。
 *
 * @param status 項目の状態。
 */
export function isFinished(status: WorkItemStatus): boolean {
  return SECTION_OF[status] === undefined;
}

/** 着手待ちの項目の区切りを決める材料。`startAfter` は開始日時(ISO 8601)、`startBlocker` は着手できない理由。 */
export type TodoItem = Parameters<typeof waitsForStart>[0] & {
  readonly startBlocker?: StartBlocker | null | undefined;
};

// 着手できない理由のうち、ほかの作業か CI の終わりを待つもの。
// 同じリポジトリの作業と、同じ PR の別の作業の待ち(`repository_busy`、`pull_request_busy`)は入れない。枠の空きと一緒に短い間隔で変わり、行が区切りの間を行き来するため。
const RESULT_WAITS: ReadonlySet<StartBlocker> = new Set<StartBlocker>([
  "ci_running",
  "predecessor_unmerged",
  "setup_in_progress",
]);

/**
 * 着手待ちの項目が並ぶ区切りを答える。区切り分けと、並べ替えと順位の対象(着手待ちに並ぶものだけ)が、同じ答えを使う。
 *
 * 開始日時がまだ来ていない項目は、予約に置く。
 * 自動進行が切れている間は、待っているものが片づいても始まらないので、着手待ちに残す。
 *
 * @param item 着手待ちの項目の、開始日時と、着手できない理由。
 * @param now 今の時刻(エポックからのミリ秒)。開始日時が来たかを決めるのに使う。
 * @param autoRun 自動進行が入っているか。読めていなければ undefined で、入っているとみなす。
 */
export function todoSectionOf(
  item: TodoItem,
  now: number,
  autoRun: boolean | undefined,
): "scheduled" | "waiting" | "todo" {
  if (waitsForStart(item, now)) return "scheduled";
  if (autoRun === false) return "todo";
  return item.startBlocker != null && RESULT_WAITS.has(item.startBlocker)
    ? "waiting"
    : "todo";
}

/**
 * 終わっていない作業項目を、区切りに分ける。画面の一覧と `afkctl list` が、同じ分け方と並びを使う。
 *
 * 区切りは人の出番の順に並べる。項目がない区切りは返さない。
 * 終わった項目は、どの区切りにも入れない。
 * 着手待ちの項目は、着手待ち、結果待ち、予約のどれかに入れる(`todoSectionOf`)。保留の項目は、開始日時を持っていても、保留に入れる。
 *
 * @param items 一覧の並び順の項目。
 * @param now 今の時刻(エポックからのミリ秒)。開始日時が来たかを決めるのに使う。
 * @param autoRun 自動進行が入っているか。読めていなければ undefined で、入っているとみなす。
 * @returns 区切りと、その中の項目。予約の中は、開始日時の早い順で、同じ日時なら一覧の並び順。ほかの区切りの中は、一覧の並び順のまま。
 */
export function groupWorkItems<T extends SectionItem & TodoItem>(
  items: readonly T[],
  now: number,
  autoRun: boolean | undefined,
): readonly { readonly id: SectionId; readonly items: readonly T[] }[] {
  return SECTION_ORDER.flatMap((id) => {
    const inSection = items.filter(
      (item) =>
        (item.status === "todo"
          ? todoSectionOf(item, now, autoRun)
          : sectionOf(item)) === id,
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
  // 予約の項目は、必ず開始日時を持つ(`todoSectionOf`)。
  const at = (item: T) => Date.parse(String(item.startAfter));
  return items.toSorted((a, b) => at(a) - at(b));
}
