import type { StartBlocker, WorkItemSummary } from "@/shared/api-types";
import { type ChildrenProgressField } from "@/shared/children-progress-text";
import { shownStatusOf } from "@/shared/shown-status";
import { waitsForStart } from "@/shared/start-after-text";
import {
  autoRunOffNoteOf,
  type SectionFactory,
  type SectionId,
  sectionOf,
} from "@/shared/work-item-sections";

/**
 * 一覧の区切り。次に動くのが誰かで分け、上から並べる順に持つ。
 *
 * - `turn`(要対応): 人が動くと進むもの
 * - `live`(進行中): 始まっていて、終わっていない仕事。ほかの作業か CI の終わりを待つものも入る
 * - `todo`(着手待ち): まだ始まっていない仕事
 * - `held`(止めているもの): 人が戻すまで進まないもの(保留と、人が止めた一時停止)
 */
export const WORK_SECTIONS = ["turn", "live", "todo", "held"] as const;

/** 一覧の区切り。 */
export type WorkSectionId = (typeof WORK_SECTIONS)[number];

/** 区切りの見出し。 */
export const WORK_SECTION_LABELS = {
  turn: "要対応",
  live: "進行中",
  todo: "着手待ち",
  held: "止めているもの",
} as const satisfies Record<WorkSectionId, string>;

/**
 * 行を組み立てる材料。一覧の1件の一部である。
 *
 * `turn`、`parent`、`origin` を持たない古いサーバーの応答では、番かを状態から決め、どのタスクも自分の行にする。
 */
export type WorkListItem = Pick<
  WorkItemSummary,
  "id" | "number" | "title" | "productId" | "kind" | "status"
> &
  Partial<
    Pick<
      WorkItemSummary,
      | "turn"
      | "parent"
      | "origin"
      | "inputState"
      | "startBlocker"
      | "issueChanged"
    >
  > &
  ChildrenProgressField & {
    readonly startAfter?: string | null | undefined;
    readonly run: Pick<
      NonNullable<WorkItemSummary["run"]>,
      "pauseReason" | "resumeRequested"
    > | null;
  };

/** 行が指す仕事。番号と題を出し、行を押したときの行き先を決める。終わった仕事は一覧にないので、監査が持つリンクから作る。 */
type WorkHead = Pick<WorkListItem, "id" | "number" | "title" | "productId">;

/** 一覧の1行。 */
export type WorkRow<T> = {
  readonly work: WorkHead;
  /** 状態と、次にすることを決めるタスク。ふだんは `work` 自身で、レビューか監査が番を引き受けたときだけ、そのタスクである。 */
  readonly item: T;
  /** 親を離れて1行になったサブタスクの、親。題の下に添える。 */
  readonly parent: Pick<WorkHead, "id" | "number" | "title"> | null;
  /** 仕事の元の Issue に、確認済みにしていない変化があるか。レビューか監査が番を引き受けていても、`work` のものを言う。 */
  readonly issueChanged: boolean;
  /** 親の下に初めから出すサブタスク。動いているものか、なければ次に始まる1件である。 */
  readonly children: readonly WorkRow<T>[];
};

/** 組み立てた一覧。 */
export type WorkList<T> = {
  /** 行のある区切り。上から並べる順。 */
  readonly sections: readonly {
    readonly id: WorkSectionId;
    readonly rows: readonly WorkRow<T>[];
  }[];
  /** 監査が動いているか始まるのを待つ、終わった仕事。どの区切りにも入れず、終わった仕事の並びに添える。 */
  readonly auditing: readonly WorkRow<T>[];
};

// 人の番の状態。`turn` を持たない古いサーバーの応答だけに使う。
const TURN_SECTIONS: ReadonlySet<SectionId | undefined> = new Set<SectionId>([
  "awaiting_input",
  "failed",
  "in_review",
  "paused",
  "merge_checking",
]);

// 人が何もしなくても続く一時停止の理由。`turn` を持たない古いサーバーの応答だけに使う。
const PASSING_PAUSES: ReadonlySet<string | null> = new Set([
  "usage_limit",
  "requirements_redo",
  "design_redo",
  "mockup_redo",
]);

// 人が動くと進むタスクか。`turn` を持たない古いサーバーの応答では、状態から決める。
function asksPerson(item: WorkListItem): boolean {
  const { turn, run, inputState } = item;
  if (turn !== undefined) return turn !== null;
  const section = sectionOf(item);
  if (!TURN_SECTIONS.has(section)) return false;
  if (section === "awaiting_input") return inputState !== "queued";
  if (section !== "paused" || run === null) return true;
  return !run.resumeRequested && !PASSING_PAUSES.has(run.pauseReason);
}

// タスクを、それだけで置く区切り。親か元のタスクの行に入るかは見ない。
function sectionOfItem(item: WorkListItem): WorkSectionId {
  const { status, run } = item;
  const stoppedByPerson =
    status === "paused" && run?.pauseReason === "user" && !run.resumeRequested;
  if (stoppedByPerson || status === "on_hold") return "held";
  if (status === "todo") return "todo";
  return asksPerson(item) ? "turn" : "live";
}

// 要対応の並び。仕事を止めているものから順に並べる。入力待ちは、作業のフォルダを残して人の補足を待っているので、いちばん上に置く。
const TURN_ORDER: readonly (SectionId | undefined)[] = [
  "awaiting_input",
  "failed",
  "in_review",
  "paused",
  "merge_checking",
  "awaiting_children",
];

// 画面に出す状態で並べる。要件や設計の確認は、ほかの確認待ちと同じ所に並ぶ。
// 表にないものは、末尾に置く。サブタスクを中止した親が、残りのサブタスクを待っているときである。
function turnRank({ item }: WorkRow<WorkListItem>): number {
  const status = shownStatusOf(item.status, item.run);
  const rank = TURN_ORDER.indexOf(sectionOf({ ...item, status }));
  return rank === -1 ? TURN_ORDER.length : rank;
}

function headOf({ id, number, title, productId }: WorkHead): WorkHead {
  return { id, number, title, productId };
}

type PlacedRow<T> = { readonly id: WorkSectionId; readonly row: WorkRow<T> };

// 元のタスクの行に入れるレビューと監査を、元のタスクの ID ごとに1件だけ選ぶ。選ばれなかったものは、自分の行を持つ。
// 2件以上あれば、人の番のものを先に選ぶ。
function attachedByOrigin<T extends WorkListItem>(
  items: readonly T[],
): ReadonlyMap<string, T> {
  const byId = new Map(items.map((item) => [item.id, item]));
  const attached = new Map<string, T>();
  const asking = items.filter(asksPerson);
  for (const item of [...asking, ...items]) {
    const { origin } = item;
    if (origin == null || attached.has(origin.id)) continue;
    const owner = byId.get(origin.id);
    if (needsFix(item)) continue;
    // 終わった元のタスクは一覧にないので、レビューか監査が、元のタスクの行を作る。
    const finished = origin.status === "done" || origin.status === "canceled";
    const joins = owner === undefined ? finished : !hidesOther(owner, item);
    if (joins) attached.set(origin.id, item);
  }
  return attached;
}

// 人が直すまで、始まらない理由。設定か編集で直すものは、画面の行が、次にすること(「設定を直す」「編集する」)を出す。
const FIXED_BY_PERSON: ReadonlySet<StartBlocker> = new Set<StartBlocker>([
  "no_product",
  "no_repository",
  "repository_not_chosen",
  "missing_config",
  "invalid_config",
  "extension_denied",
  "extension_unavailable",
  "extension_invalid",
  "not_found",
  "owner_outside",
  "no_push",
  "archived",
  "docker_not_ready",
  "docker_login_missing",
  "docker_github_login",
]);

// 人が直すまで始まらない、着手待ちのレビューか監査か。元のタスクの行に入れると、直すことが見えなくなる。
function needsFix({ status, startBlocker }: WorkListItem): boolean {
  return (
    status === "todo" &&
    startBlocker != null &&
    FIXED_BY_PERSON.has(startBlocker)
  );
}

// 元のタスクとレビューか監査を1行にすると、どちらかの、人に言うことが見えなくなるか。
// 人が止めたものは、止めているものに並べる。元のタスクの行に入れると、どれを戻すかが分からなくなる。
// PR の確認は、レビューの結果を読んでからすることなので、隠れてよい。マージ後の CI の失敗などは、別に知らせる。
function hidesOther(owner: WorkListItem, attached: WorkListItem): boolean {
  if (sectionOfItem(attached) === "held") return true;
  return (
    asksPerson(attached) &&
    owner.status !== "in_review" &&
    (asksPerson(owner) || sectionOfItem(owner) === "held")
  );
}

function sharesProduct(
  a: Pick<WorkListItem, "productId">,
  b: Pick<WorkListItem, "productId">,
): boolean {
  return a.productId === b.productId;
}

// サブタスクを持つ親の行。
function placeParent<T extends WorkListItem>(
  parent: T,
  children: readonly PlacedRow<T>[],
): PlacedRow<T> {
  const has = (id: WorkSectionId) => children.some((child) => child.id === id);
  // 別のプロダクトに移したサブタスクは、自分の行を持つ。親の区切りを決めるときだけ数える。
  const nested = (id: WorkSectionId) =>
    children
      .filter(({ id: at, row }) => at === id && sharesProduct(parent, row.work))
      .map(({ row }) => row);
  const live = nested("live");
  const waiting = [...nested("todo"), ...nested("held")].slice(0, 1);
  const row: WorkRow<T> = {
    work: headOf(parent),
    item: parent,
    parent: null,
    issueChanged: parent.issueChanged === true,
    children: has("live") || has("turn") ? live : waiting,
  };
  const { childrenProgress: progress } = parent;
  // 終わっていないのに一覧にないサブタスクは、中止したか、ごみ箱にある。親がひとりでには完了にならないので、人が決める。
  const missing =
    progress != null && progress.total - progress.done > children.length;
  if (missing) return { id: "turn", row };
  const onlyHeld =
    children.length > 0 && children.every((child) => child.id === "held");
  return { id: onlyHeld ? "held" : "live", row };
}

// どのタスクも1行にした並び。親の区切りだけは、サブタスクを見て決める。
function flatRows<T extends WorkListItem>(
  items: readonly T[],
): readonly PlacedRow<T>[] {
  const placed = items.map((item) => placeItem(item, undefined));
  const childrenOf = Map.groupBy(placed, ({ row }) => row.parent?.id);
  return placed.map((entry) => {
    const { item } = entry.row;
    return item.status === "awaiting_children"
      ? {
          id: placeParent(item, childrenOf.get(item.id) ?? []).id,
          row: entry.row,
        }
      : entry;
  });
}

// サブタスクを持たないタスクの行。レビューか監査が人の番なら、この行が引き受ける。レビューの結果は、PR を確かめる前に読むものだからである。
function placeItem<T extends WorkListItem>(
  item: T,
  attached: T | undefined,
): PlacedRow<T> {
  const acting =
    attached !== undefined && asksPerson(attached) ? attached : item;
  return {
    id: sectionOfItem(acting),
    row: {
      work: headOf(item),
      item: acting,
      parent: item.parent ?? null,
      issueChanged: item.issueChanged === true,
      children: [],
    },
  };
}

// 仕事ごとの行。レビューと監査は元のタスクの行に入れ、サブタスクは、ふだんは親の下に置く。
function workRows<T extends WorkListItem>(
  items: readonly T[],
): Omit<WorkList<T>, "sections"> & {
  readonly placed: readonly PlacedRow<T>[];
} {
  const attached = attachedByOrigin(items);
  const isAttached = (item: T) =>
    item.origin != null && attached.get(item.origin.id) === item;
  // 自分の行を持つタスク。元のタスクの行に入るレビューと監査を除く。
  const owners = items.filter((item) => !isAttached(item));
  const ownerIds = new Set(owners.map((item) => item.id));
  const splitParents = new Map(
    owners
      .filter((item) => item.status === "awaiting_children")
      .map((item) => [item.id, item]),
  );
  // サブタスクが並ぶ親の ID。親が終わったか、中止したか、消えていれば、サブタスクは自分の行を持つ。
  const familyOf = ({ parent }: T): T | undefined =>
    parent == null ? undefined : splitParents.get(parent.id);
  const own = owners.map((item) => ({
    item,
    entry: placeItem(item, attached.get(item.id)),
  }));
  const childrenOf = Map.groupBy(own, ({ item }) => familyOf(item)?.id);

  const placed = own.flatMap(({ item, entry }) => {
    if (splitParents.has(item.id)) {
      // 親の下では、親の題を添えない。
      const children = (childrenOf.get(item.id) ?? []).map((child) => ({
        id: child.entry.id,
        row: { ...child.entry.row, parent: null },
      }));
      return [placeParent(item, children)];
    }
    const family = familyOf(item);
    const standsAlone =
      family === undefined ||
      entry.id === "turn" ||
      !sharesProduct(family, item);
    return standsAlone ? [entry] : [];
  });

  // 元のタスクが終わったレビューと監査。元のタスクは一覧にないので、リンクから行を作る。
  const finished = items.flatMap((item) => {
    const { origin } = item;
    return origin != null && isAttached(item) && !ownerIds.has(origin.id)
      ? [
          {
            id: sectionOfItem(item),
            row: {
              work: headOf(origin),
              item,
              parent: origin.parent,
              // 終わったタスクの Issue の変化は、知らせない。
              issueChanged: false,
              children: [],
            },
          },
        ]
      : [];
  });
  const stands = ({ id }: PlacedRow<T>) => id === "turn" || id === "held";
  return {
    placed: [...placed, ...finished.filter(stands)],
    auditing: finished.filter((entry) => !stands(entry)).map(({ row }) => row),
  };
}

/**
 * 終わっていないタスクから、一覧の行を組み立てる。画面の一覧と `afktory list` が、同じ組み立て方を使う。
 *
 * 1行は、1つの仕事である。レビューと監査は、元のタスクの行に入れる。人の番なら、元のタスクの行が引き受ける。
 * 1行にすると、人に言うことがどちらか見えなくなるときは、レビューと監査が自分の行を持つ。
 * サブタスクは、親の下に置く。人の番のサブタスクと、別のプロダクトに移したサブタスクは、親の題を添えて、自分の行を持つ。
 * 親は、終わるまで進行中に留まる。
 *
 * @param items 終わっていないタスクのすべて。一覧の並び順。絞った一覧を渡すと、親と元のタスクを引けない。
 * @param now 今の時刻(エポックからのミリ秒)。開始日時が来たかを決めるのに使う。
 * @param options `flat` は、仕事にまとめず、どのタスクも1行にするか。状態で絞った一覧に使う。
 * @returns 区切りごとの行と、監査が動いている終わった仕事。要対応は止めているものの順、着手待ちは開始日時を待つものを末尾にし、ほかは一覧の並び順のまま。
 */
export function workListOf<T extends WorkListItem>(
  items: readonly T[],
  now: number,
  options?: { readonly flat: boolean },
): WorkList<T> {
  const { placed, auditing } =
    options?.flat === true
      ? { placed: flatRows(items), auditing: [] }
      : workRows(items);
  const order = {
    turn: (rows) => rows.toSorted((a, b) => turnRank(a) - turnRank(b)),
    live: (rows) => rows,
    todo: (rows) =>
      rows.toSorted((a, b) => startOf(a.item, now) - startOf(b.item, now)),
    held: (rows) => rows,
  } satisfies Record<
    WorkSectionId,
    (rows: readonly WorkRow<T>[]) => readonly WorkRow<T>[]
  >;
  return {
    sections: WORK_SECTIONS.flatMap((id) => {
      const rows = placed.filter((entry) => entry.id === id);
      return rows.length === 0
        ? []
        : [{ id, rows: order[id](rows.map((entry) => entry.row)) }];
    }),
    auditing,
  };
}

// 着手待ちの中の順。開始日時を待たないタスクは、並び順のまま先頭に置く(並べ替えは安定である)。
function startOf(item: WorkListItem, now: number): number {
  return item.startAfter != null && waitsForStart(item, now)
    ? Date.parse(item.startAfter)
    : 0;
}

/**
 * 区切りの見出しに添える、いつもと違うことの文を決める。
 *
 * 言うのは、自動進行が切れていて、始まるのを待つタスクが始まらないことだけである。
 * 着手待ちの行がなくても、レビューか、サブタスクが始まるのを待っていれば、進行中の見出しに添える。
 *
 * @param shown 行のある区切り。
 * @param id 文を添えるかを決める区切り。
 * @param items 終わっていないタスクのすべて。
 * @param factory ファクトリーの状態(`sectionFactory`)。読めていなければ undefined。
 * @returns 添える文。いつもどおりなら undefined。
 */
export function workSectionNote(
  shown: readonly WorkSectionId[],
  id: WorkSectionId,
  items: readonly Pick<WorkListItem, "status">[],
  factory: SectionFactory | undefined,
): string | undefined {
  const holder = shown.includes("todo") ? "todo" : "live";
  return id === holder && items.some(({ status }) => status === "todo")
    ? autoRunOffNoteOf(factory)
    : undefined;
}
