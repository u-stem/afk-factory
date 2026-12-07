import type {
  FinishedList,
  Product,
  WorkItemList,
  WorkItemSummary,
} from "@/cli/client";
import type { RenderEnv } from "@/cli/context";
import { KIND_LABELS, SECTION_ORDER, STATUS_LABELS } from "@/cli/labels";
import { formatDate } from "@/cli/lib/date-format";
import { toOneLine } from "@/cli/lib/text";
import { rowNote } from "@/cli/render/notes";
import { columnWidths, formatTable, type Row } from "@/cli/table";

// 区切りの見出しの横に添える、並びの意味。画面の一覧と同じ文である。
const SECTION_NOTES = {
  todo: "上から順に着手します",
  on_hold: "着手されません",
} as const;

/**
 * 未完了の表示が空のときの文を決める。画面の空の表示と同じ文である。
 *
 * @param inProduct プロダクトで絞っているか。
 * @param doneCount 同じ範囲の、終わった項目の数。
 */
export function unfinishedEmptyText(
  inProduct: boolean,
  doneCount: number,
): string {
  const scope = inProduct ? "このプロダクトの" : "";
  return doneCount === 0
    ? `${scope}作業項目はまだありません。`
    : `${scope}未完了の作業項目はありません。`;
}

/**
 * 完了の表示が空のときの文を決める。画面の空の表示と同じ文である。
 *
 * @param inProduct プロダクトで絞っているか。
 */
export function doneEmptyText(inProduct: boolean): string {
  return inProduct
    ? "このプロダクトの完了した作業項目はまだありません。"
    : "完了した作業項目はまだありません。";
}

// 番号の列だけを右に寄せる。ほかの列は左に寄せる。
const ALIGN = ["right"] as const;

// 一覧の1行。プロダクトの列は、どれかの項目にプロダクト名が付くときだけ置く。
function toRows(
  items: readonly WorkItemSummary[],
  products: readonly Product[],
  env: RenderEnv,
  lead: (item: WorkItemSummary) => string,
  date: (item: WorkItemSummary) => string | null,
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
        { text: lead(item) },
        { text: toOneLine(item.title) },
        ...(withProduct
          ? [
              {
                text: toOneLine(names.get(item.productId ?? "") ?? ""),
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

/**
 * 未完了の一覧を、状態の区切りに分けて、表にする。画面の一覧と同じ並びと見出しである。
 *
 * @param list 未完了の一覧。
 * @param products 生きているプロダクト。プロダクトの列の名前を引く。
 * @param env 端末の状態と時刻。
 * @param only 絞り込むプロダクト。絞らなければ undefined。
 * @returns 出力する行。
 */
export function renderUnfinished(
  list: WorkItemList,
  products: readonly Product[],
  env: RenderEnv,
  only: Product | undefined,
): string[] {
  const items = list.items.filter(
    (item) => only === undefined || item.productId === only.id,
  );
  const doneCount =
    only === undefined
      ? list.doneCount
      : (list.doneCountByProduct[only.id] ?? 0);
  if (items.length === 0) {
    return [unfinishedEmptyText(only !== undefined, doneCount)];
  }
  // 区切りごとに整えても、列がそろうよう、全体の幅を先に数える。
  const all = toRows(
    items,
    products,
    env,
    (item) => KIND_LABELS[item.kind],
    (item) => item.createdAt,
  );
  const minWidths = columnWidths(all);
  const lines: string[] = [];
  for (const status of SECTION_ORDER) {
    const inSection = all.filter((_, index) => items[index]?.status === status);
    if (inSection.length === 0) continue;
    if (lines.length > 0) lines.push("");
    const heading = `${STATUS_LABELS[status]} (${inSection.length})`;
    const note =
      status === "todo" || status === "on_hold"
        ? `  ${env.style.dim(SECTION_NOTES[status])}`
        : "";
    const paint = status === "failed" ? env.style.red : env.style.bold;
    lines.push(paint(heading) + note);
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
  if (doneCount > 0) {
    lines.push(
      "",
      env.style.dim(`終わった項目 ${doneCount} 件（afkctl list --done）`),
    );
  }
  return lines;
}

/**
 * 終わった項目(完了と中止)の一覧を、表にする。新しい順で、区切らずに1本に並べる。
 *
 * @param page 終わった項目の一覧。
 * @param products 生きているプロダクト。プロダクトの列の名前を引く。
 * @param env 端末の状態と時刻。
 * @param inProduct プロダクトで絞っているか。空の文を決める。
 * @returns 出力する行。
 */
export function renderFinished(
  page: FinishedList,
  products: readonly Product[],
  env: RenderEnv,
  inProduct: boolean,
): string[] {
  if (page.items.length === 0) return [doneEmptyText(inProduct)];
  const table = toRows(
    page.items,
    products,
    env,
    (item) => STATUS_LABELS[item.status],
    (item) => item.finishedAt,
  );
  const lines = formatTable(table, {
    align: ALIGN,
    flex: 2,
    indent: "",
    width: env.width,
  });
  if (page.hasMore) {
    lines.push(
      "",
      env.style.dim("さらに古い項目があります。--limit で件数を増やせます。"),
    );
  }
  return lines;
}
