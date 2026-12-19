import type { FinishedList, Product, WorkItemList } from "@/cli/client";
import type { RenderEnv } from "@/cli/context";
import type { Safe } from "@/cli/lib/safe";
import { MARK_GLYPHS, type MarkKind, withMark } from "@/cli/lib/style";
import { rowNote } from "@/cli/render/notes";
import { type Cell, columnWidths, formatTable, type Row } from "@/cli/table";
import type { WorkItemStatus, WorkItemSummary } from "@/shared/api-types";
import { formatDate } from "@/shared/date-format";
import { doneEmptyText, unfinishedEmptyText } from "@/shared/empty-text";
import { KIND_LABELS, STATUS_LABELS } from "@/shared/work-item-labels";
import {
  listedStatusOf,
  SECTION_ORDER,
  type SectionFactory,
  type SectionId,
  sectionNote,
  sectionOf,
} from "@/shared/work-item-sections";

/**
 * 状態で絞った一覧が空のときの文を決める。
 *
 * 絞っていないときは、画面の空の表示と同じ文である(`shared/empty-text.ts`)。
 * 絞ったときは、項目がないのではなく、その状態の項目がないことを伝える。画面の状態の名前で書く。
 *
 * @param status 絞った状態。絞っていなければ undefined。
 * @param inProduct プロダクトで絞っているか。
 * @param otherwise 状態で絞っていないときの文。
 */
function emptyText(
  status: WorkItemStatus | undefined,
  inProduct: boolean,
  otherwise: string,
): string {
  if (status === undefined) return otherwise;
  return `${inProduct ? "このプロダクトの" : ""}${STATUS_LABELS[status]}の作業項目はありません。`;
}

// 番号の列だけを右に寄せる。ほかの列は左に寄せる。
const ALIGN = ["right"] as const;

// 区切りの見出しの印。人の手が要るものは `!`、失敗は `✗`、ファクトリーが進めているものは `›`、待っているだけのものは `-`。
const SECTION_MARKS: Record<SectionId, MarkKind> = {
  awaiting_input: "attention",
  failed: "failed",
  in_review: "attention",
  paused: "idle",
  running: "running",
  merge_checking: "running",
  todo: "idle",
  on_hold: "idle",
};

// 一覧の1行。プロダクトの列は、どれかの項目にプロダクト名が付くときだけ置く。
function toRows(
  items: readonly Safe<WorkItemSummary>[],
  products: readonly Safe<Product>[],
  env: RenderEnv,
  lead: (item: Safe<WorkItemSummary>) => Cell,
  date: (item: Safe<WorkItemSummary>) => string | null,
): Row[] {
  const names = new Map(products.map((product) => [product.id, product.name]));
  const withProduct = items.some(
    (item) => item.productId !== null && names.has(item.productId),
  );
  return items.map((item) => {
    const note = rowNote(item, env);
    const iso = date(item);
    return {
      cells: [
        { text: `#${item.number}`, paint: env.style.dim },
        lead(item),
        { text: item.title },
        ...(withProduct
          ? [
              {
                text:
                  item.productId === null
                    ? ""
                    : (names.get(item.productId) ?? ""),
                paint: env.style.dim,
              },
            ]
          : []),
        {
          text:
            iso === null
              ? ""
              : formatDate(new Date(iso), env.now, env.timeZone),
          paint: env.style.dim,
        },
      ],
      ...(note === undefined
        ? {}
        : { note: { text: note, paint: env.style.dim } }),
    };
  });
}

// 終わった項目の状態の列。端末では、完了に `✓`、中止に `-` を、ラベルの前に付ける。
// 印の色は、幅を数えた後に掛ける。印そのものは、1桁で、文字の先頭に置く。
function finishedCell(status: WorkItemStatus, env: RenderEnv): Cell {
  const label = STATUS_LABELS[status];
  if (!env.style.marked) return { text: label };
  const kind: MarkKind = status === "done" ? "done" : "idle";
  return {
    text: `${MARK_GLYPHS[kind]} ${label}`,
    paint: (text) =>
      `${env.style.mark(kind)}${text.slice(MARK_GLYPHS[kind].length)}`,
  };
}

// 終わった項目の数。プロダクトで絞っていれば、そのプロダクトの数である。
function doneCountOf(
  list: Safe<WorkItemList>,
  product: Safe<Product> | undefined,
): number {
  return product === undefined
    ? list.doneCount
    : (list.doneCountByProduct[product.id] ?? 0);
}

/**
 * 終わっていない項目の一覧を、状態の区切りに分けて、表にする。区切りの並びと見出しは、画面の要対応、自動、保留のタブを、この順に続けたものである。
 *
 * 絞り込みは、呼び出し側が済ませた一覧を受ける。ここでは、空のときの文を決めるために、絞った条件だけを受ける。
 *
 * @param list 絞り込んだ後の、終わっていない項目の一覧。
 * @param products 生きているプロダクト。プロダクトの列の名前を引く。
 * @param env 端末の状態と時刻。
 * @param filter 絞った条件(プロダクトと状態。絞っていなければ undefined)と、自動進行の入切。
 *   入切は、待機中の見出しの横の文を決める。ファクトリーの状態を読めていなければ undefined。
 * @returns 出力する行。
 */
export function renderUnfinished(
  list: Safe<WorkItemList>,
  products: readonly Safe<Product>[],
  env: RenderEnv,
  filter: {
    readonly product: Safe<Product> | undefined;
    readonly status: WorkItemStatus | undefined;
    readonly factory: SectionFactory | undefined;
  },
): string[] {
  const { items } = list;
  if (items.length === 0) {
    const inProduct = filter.product !== undefined;
    return [
      emptyText(
        filter.status,
        inProduct,
        unfinishedEmptyText(inProduct, doneCountOf(list, filter.product)),
      ),
    ];
  }
  // 区切りごとに整えても、列がそろうよう、全体の幅を先に数える。
  const all = toRows(
    items,
    products,
    env,
    (item) => ({ text: KIND_LABELS[item.kind] }),
    (item) => item.createdAt,
  );
  const minWidths = columnWidths(all);
  const lines: string[] = [];
  // 項目ごとの区切り。確認待ちの区切りには、PR の確認待ちと、調査の結果の確認待ちが一緒に入る。
  const sectionIds = items.map((item) => sectionOf(listedStatusOf(item)));
  for (const id of SECTION_ORDER) {
    const inSection = all.filter((_, index) => sectionIds[index] === id);
    if (inSection.length === 0) continue;
    if (lines.length > 0) lines.push("");
    const { style } = env;
    const text = sectionNote(id, filter.factory);
    const note = text === undefined ? "" : `  ${style.dim(text)}`;
    const heading = `${style.bold(STATUS_LABELS[id])} ${style.dim(String(inSection.length))}`;
    lines.push(withMark(style, SECTION_MARKS[id], heading) + note);
    lines.push(
      ...formatTable(inSection, {
        align: ALIGN,
        flex: 2,
        indent: "  ",
        width: env.width,
        minWidths,
      }),
    );
  }
  return lines;
}

/**
 * 終わっていない項目の一覧の後に添える、終わった項目への案内を決める。
 *
 * 一覧の表には含めない。結果ではなく助言なので、標準エラーに書く。
 *
 * @param list 絞り込んだ後の、終わっていない項目の一覧。
 * @param product 絞ったプロダクト。絞っていなければ undefined。
 * @returns 案内の文。終わった項目がなく、空の一覧でもなければ undefined。
 */
export function unfinishedNotice(
  list: Safe<WorkItemList>,
  product: Safe<Product> | undefined,
): string | undefined {
  if (list.items.length === 0) return undefined;
  const doneCount = doneCountOf(list, product);
  return doneCount > 0
    ? `終わった項目${doneCount}件（afkctl list --done）`
    : undefined;
}

/**
 * 終わった項目(完了と中止)の一覧を、表にする。新しい順で、区切らずに1本に並べる。
 *
 * @param page 絞り込んだ後の、終わった項目の一覧。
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
        filter.status,
        filter.inProduct,
        doneEmptyText(filter.inProduct),
      ),
    ];
  }
  const table = toRows(
    page.items,
    products,
    env,
    (item) => finishedCell(item.status, env),
    (item) => item.finishedAt,
  );
  return formatTable(table, {
    align: ALIGN,
    flex: 2,
    indent: "",
    width: env.width,
  });
}

/** 終わった項目の一覧の、続きの種類。`limit` は `--limit` で増やせる続き、`ceiling` は読める上限より古い続き。 */
export type MoreFinished = "limit" | "ceiling";

/**
 * 終わった項目の一覧の後に添える、続きがあることの案内を決める。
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
      return "さらに古い項目があります。--limit で件数を増やせます。";
    case "ceiling":
      return `新しい${ceiling}件までを読みました。それより古い項目は一覧に出せません。`;
    case undefined:
      return undefined;
  }
}
