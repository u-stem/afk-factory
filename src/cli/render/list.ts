import type { FinishedList, Product, WorkItemList } from "@/cli/client";
import type { RenderEnv } from "@/cli/context";
import type { Safe } from "@/cli/lib/safe";
import { withMark } from "@/cli/lib/style";
import { listNote, rowNote } from "@/cli/render/notes";
import {
  statusMarkOf,
  WORK_SECTION_MARKS,
  WORK_STATE_MARKS,
} from "@/cli/render/status-mark";
import {
  type Cell,
  columnWidths,
  formatTable,
  markedCell,
  type Row,
} from "@/cli/table";
import type { WorkItemStatus, WorkItemSummary } from "@/shared/api-types";
import { COMMAND_NAME } from "@/shared/app-name";
import {
  childrenCountText,
  childrenHoldText,
} from "@/shared/children-progress-text";
import { formatDate } from "@/shared/date-format";
import { doneEmptyText, unfinishedEmptyText } from "@/shared/empty-text";
import { ISSUE_CHANGED_ROW_TEXT } from "@/shared/issue-change-text";
import { shownStatusOf } from "@/shared/shown-status";
import { KIND_LABELS, STATUS_LABELS } from "@/shared/work-item-labels";
import { workItemRef } from "@/shared/work-item-ref";
import { type SectionFactory, todoNoteOf } from "@/shared/work-item-sections";
import {
  WORK_SECTION_LABELS,
  WORK_SECTIONS,
  workListOf,
  type WorkRow,
  type WorkSectionId,
  workSectionNote,
} from "@/shared/work-rows";
import { workStateOf } from "@/shared/work-state";

/** `--status` の指定。 */
export type StatusChoice = {
  /** 指定に当たる状態。1つ以上。 */
  readonly statuses: readonly WorkItemStatus[];
  /** 画面の名前で指定したか。画面に出す状態(`shownStatusOf`)で比べる。API の名前なら、記録の状態で比べる。 */
  readonly byLabel: boolean;
  /** 空の文に出す名前。API の名前の指定では、同じ名前のほかの状態が残っていることがあるので、API の名前を添える。 */
  readonly name: string;
};

/**
 * タスクが、`--status` の指定に当たるかを答える。
 *
 * @param item 一覧のタスク。
 * @param choice 指定。
 */
export function isChosen(
  item: Pick<WorkItemSummary, "status" | "run">,
  { statuses, byLabel }: StatusChoice,
): boolean {
  return statuses.includes(
    byLabel ? shownStatusOf(item.status, item.run) : item.status,
  );
}

/**
 * 状態で絞った一覧が空のときの文を決める。
 *
 * 絞っていないときは、画面の空の表示と同じ文である(`shared/empty-text.ts`)。
 * 絞ったときは、タスクがないのではなく、その状態のタスクがないことを伝える。
 *
 * @param status 絞った状態の名前。絞っていなければ undefined。
 * @param inProduct プロダクトで絞っているか。
 * @param otherwise 状態で絞っていないときの文。
 */
function emptyText(
  status: string | undefined,
  inProduct: boolean,
  otherwise: string,
): string {
  if (status === undefined) return otherwise;
  return `${inProduct ? "このプロダクトの" : ""}${status}のタスクはありません。`;
}

// 番号の列だけを右に寄せる。ほかの列は左に寄せる。
const ALIGN = ["right"] as const;

// 生きているプロダクトの名前を引く表。
function productNames(
  products: readonly Safe<Product>[],
): ReadonlyMap<string, string> {
  return new Map(products.map((product) => [product.id, product.name]));
}

// プロダクトの列。どれかの行にプロダクト名が付くときだけ置く。
function productCells(
  productId: string | null,
  names: ReadonlyMap<string, string>,
  shown: boolean,
  env: RenderEnv,
): Cell[] {
  if (!shown) return [];
  const text = productId === null ? "" : (names.get(productId) ?? "");
  return [{ text, paint: env.style.dim }];
}

function noteOf(text: string | undefined, env: RenderEnv): Pick<Row, "note"> {
  return text === undefined || text === ""
    ? {}
    : { note: { text, paint: env.style.dim } };
}

// 終わったタスクの状態の列。端末では、完了に `✓`、中止に `-` を、ラベルの前に付ける。
function finishedCell(status: WorkItemStatus, env: RenderEnv): Cell {
  return markedCell(env.style, statusMarkOf({ status }), STATUS_LABELS[status]);
}

// 終わったタスクの数。プロダクトで絞っていれば、そのプロダクトの数である。
function doneCountOf(
  list: Safe<WorkItemList>,
  product: Safe<Product> | undefined,
): number {
  return product === undefined
    ? list.doneCount
    : (list.doneCountByProduct[product.id] ?? 0);
}

type ListRow = WorkRow<Safe<WorkItemSummary>>;

// レビューか監査が、元のタスクの行を引き受けているか。
function isAttached({ work, item }: ListRow): boolean {
  return work.id !== item.id;
}

// タスクがレビューか監査のときの名前。元のタスクを持つのは、この2つだけである。
function checkName({ kind }: Pick<WorkItemSummary, "kind">): string {
  return kind === "review" ? KIND_LABELS.review : "監査";
}

// 行の状態の列。要対応の行には、言うことがなくても状態の名前を出す。ほかの区切りでは、見出しが言うので空にする。
function stateCell(row: ListRow, section: WorkSectionId, env: RenderEnv): Cell {
  const { item } = row;
  if (item.childrenProgress != null) {
    return { text: childrenCountText(item.childrenProgress) };
  }
  const state = workStateOf(item, { attached: isAttached(row) });
  if (state !== undefined) {
    return markedCell(env.style, WORK_STATE_MARKS[state.mark], state.label);
  }
  return {
    text:
      section === "turn"
        ? STATUS_LABELS[shownStatusOf(item.status, item.run)]
        : "",
  };
}

// 行がどのタスクにつながるか。`afktory show` に渡せるよう、番号で言う。
function linkText(row: ListRow): string | undefined {
  const { item, parent } = row;
  if (isAttached(row)) return `${checkName(item)} ${workItemRef(item.number)}`;
  if (item.origin != null) {
    return `${workItemRef(item.origin.number)} の${checkName(item)}`;
  }
  return parent === null
    ? undefined
    : `${workItemRef(parent.number)} のサブタスク`;
}

// 行の下の文のうち、状態の列で足りるものを除いた残り。
function reasonText(
  row: ListRow,
  section: WorkSectionId,
  env: RenderEnv,
): string | undefined {
  const { item } = row;
  if (item.childrenProgress != null) {
    return section === "turn"
      ? childrenHoldText(item.childrenProgress)
      : undefined;
  }
  // 結果が出たことは、状態の列が言う。
  if (isAttached(row) && item.status === "reported") return undefined;
  return listNote(item, env);
}

function toRow(
  row: ListRow,
  section: WorkSectionId,
  nested: boolean,
  names: ReadonlyMap<string, string>,
  withProduct: boolean,
  env: RenderEnv,
): Row {
  const { work } = row;
  const note = [
    linkText(row),
    reasonText(row, section, env),
    row.issueChanged ? ISSUE_CHANGED_ROW_TEXT : undefined,
  ]
    .filter((part) => part !== undefined)
    .join(" · ");
  return {
    cells: [
      { text: workItemRef(work.number), paint: env.style.dim },
      { text: nested ? `└ ${work.title}` : work.title },
      // サブタスクのプロダクトは、親の行が言う。
      ...productCells(nested ? null : work.productId, names, withProduct, env),
      stateCell(row, section, env),
    ],
    ...noteOf(note, env),
  };
}

/**
 * 終わっていないタスクの一覧を、仕事ごとの行にして、区切りに分けた表にする。区切りと並びは、画面の一覧と同じ関数(`workListOf`)で決める。
 *
 * 監査が動いている終わった仕事は、進行中の末尾に並べる。終わった仕事を並べる区切りを持たないためである。
 *
 * @param list 終わっていないタスクの一覧。絞る前のすべてを渡す。親と元のタスクを引くためである。
 * @param products 生きているプロダクト。プロダクトの列の名前を引く。
 * @param env 端末の状態と時刻。
 * @param filter 絞った条件(プロダクトと状態の指定。絞っていなければ undefined)と、自動進行の入切。
 *   状態で絞っていれば、仕事にまとめず、どのタスクも1行にする。
 *   入切は、見出しの横の文を決める。ファクトリーの状態を読めていなければ undefined。
 * @returns 出力する行。
 */
export function renderUnfinished(
  list: Safe<WorkItemList>,
  products: readonly Safe<Product>[],
  env: RenderEnv,
  filter: {
    readonly product: Safe<Product> | undefined;
    readonly status: StatusChoice | undefined;
    readonly factory: SectionFactory | undefined;
  },
): string[] {
  const { items } = list;
  const { product, status, factory } = filter;
  const sections = sectionsOf(items, env, status, product?.id);
  if (sections.length === 0) {
    const inProduct = product !== undefined;
    return [
      emptyText(
        status?.name,
        inProduct,
        unfinishedEmptyText(inProduct, doneCountOf(list, product)),
      ),
    ];
  }
  const names = productNames(products);
  const withProduct = sections.some(({ rows }) =>
    rows.some(({ work }) => names.has(work.productId ?? "")),
  );
  const tables = sections.map(({ id, rows }) => ({
    id,
    count: rows.length,
    table: rows.flatMap((row) => [
      toRow(row, id, false, names, withProduct, env),
      ...row.children.map((child) =>
        toRow(child, id, true, names, withProduct, env),
      ),
    ]),
  }));
  // 区切りごとに整えても、列がそろうよう、全体の幅を先に数える。
  const minWidths = columnWidths(tables.flatMap(({ table }) => table));
  const shown = sections.map(({ id }) => id);
  const { style } = env;
  return tables.flatMap(({ id, count, table }, index) => {
    const text =
      id === "todo"
        ? todoNoteOf(factory)
        : workSectionNote(shown, id, items, factory);
    const note = text === undefined ? "" : `  ${style.dim(text)}`;
    const heading = `${style.bold(WORK_SECTION_LABELS[id])} ${style.dim(String(count))}`;
    return [
      ...(index === 0 ? [] : [""]),
      withMark(style, WORK_SECTION_MARKS[id], heading) + note,
      ...formatTable(table, {
        align: ALIGN,
        flex: 1,
        indent: "  ",
        width: env.width,
        minWidths,
      }),
    ];
  });
}

// 行のある区切り。状態とプロダクトで絞るのは、行を組み立てた後である。
function sectionsOf(
  items: readonly Safe<WorkItemSummary>[],
  env: RenderEnv,
  status: StatusChoice | undefined,
  productId: string | undefined,
): readonly {
  readonly id: WorkSectionId;
  readonly rows: readonly ListRow[];
}[] {
  const { sections, auditing } = workListOf(items, env.now.getTime(), {
    flat: status !== undefined,
  });
  return WORK_SECTIONS.map((id) => ({
    id,
    rows: [
      ...(sections.find((section) => section.id === id)?.rows ?? []),
      ...(id === "live" ? auditing : []),
    ].filter(
      ({ work, item }) =>
        (productId === undefined || work.productId === productId) &&
        (status === undefined || isChosen(item, status)),
    ),
  })).filter(({ rows }) => rows.length > 0);
}

/**
 * 終わっていないタスクの一覧の後に添える、終わったタスクへの案内を決める。
 *
 * 一覧の表には含めない。結果ではなく助言なので、標準エラーに書く。
 *
 * @param list 絞り込んだ後の、終わっていないタスクの一覧。
 * @param product 絞ったプロダクト。絞っていなければ undefined。
 * @returns 案内の文。終わったタスクがなく、空の一覧でもなければ undefined。
 */
export function unfinishedNotice(
  list: Safe<WorkItemList>,
  product: Safe<Product> | undefined,
): string | undefined {
  if (list.items.length === 0) return undefined;
  const doneCount = doneCountOf(list, product);
  return doneCount > 0
    ? `終わったタスク${doneCount}件（${COMMAND_NAME} list --done）`
    : undefined;
}

/**
 * 終わったタスク(完了と中止)の一覧を、表にする。新しい順で、区切らずに1本に並べる。
 *
 * @param page 絞り込んだ後の、終わったタスクの一覧。
 * @param products 生きているプロダクト。プロダクトの列の名前を引く。
 * @param env 端末の状態と時刻。
 * @param filter 絞った条件。プロダクトで絞っているかと、状態。空の文を決める。
 * @returns 出力する行。
 */
export function renderFinished(
  page: Safe<FinishedList>,
  products: readonly Safe<Product>[],
  env: RenderEnv,
  filter: {
    readonly inProduct: boolean;
    readonly status: WorkItemStatus | undefined;
  },
): string[] {
  if (page.items.length === 0) {
    return [
      emptyText(
        filter.status === undefined ? undefined : STATUS_LABELS[filter.status],
        filter.inProduct,
        doneEmptyText(filter.inProduct),
      ),
    ];
  }
  const names = productNames(products);
  const withProduct = page.items.some(({ productId }) =>
    names.has(productId ?? ""),
  );
  const table = page.items.map((item) => ({
    cells: [
      { text: workItemRef(item.number), paint: env.style.dim },
      finishedCell(item.status, env),
      { text: item.title },
      ...productCells(item.productId, names, withProduct, env),
      {
        text:
          item.finishedAt === null
            ? ""
            : formatDate(new Date(item.finishedAt), env.now, env.timeZone),
        paint: env.style.dim,
      },
    ],
    ...noteOf(rowNote(item, env), env),
  }));
  return formatTable(table, {
    align: ALIGN,
    flex: 2,
    indent: "",
    width: env.width,
  });
}

/** 終わったタスクの一覧の、続きの種類。`limit` は `--limit` で増やせる続き、`ceiling` は読める上限より古い続き。 */
export type MoreFinished = "limit" | "ceiling";

/**
 * 終わったタスクの一覧の後に添える、続きがあることの案内を決める。
 *
 * 表には含めない。結果ではなく助言なので、標準エラーに書く。
 *
 * @param more 続きの種類。続きがなければ undefined。
 * @param ceiling 読める件数の上限。
 * @returns 案内の文。続きがなければ undefined。
 */
export function finishedNotice(
  more: MoreFinished | undefined,
  ceiling: number,
): string | undefined {
  switch (more) {
    case "limit":
      return "さらに古いタスクがあります。--limit で件数を増やせます。";
    case "ceiling":
      return `新しい${ceiling}件までを読みました。それより古いタスクは一覧に表示できません。`;
    case undefined:
      return undefined;
  }
}
