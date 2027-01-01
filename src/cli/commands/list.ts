import type { Product, WorkItemList } from "@/cli/client";
import {
  type CommandSpec,
  flagOption,
  type ParsedArgs,
  stringOption,
} from "@/cli/command";
import type { Choice } from "@/cli/command";
import { JSON_OPTION, readLimit } from "@/cli/commands/shared";
import { advise, type Context, printJson, println } from "@/cli/context";
import { usageError } from "@/cli/errors";
import { type Safe, toSafe } from "@/cli/lib/safe";
import {
  finishedNotice,
  isChosen,
  type MoreFinished,
  renderFinished,
  renderUnfinished,
  type StatusChoice,
  unfinishedNotice,
} from "@/cli/render/list";
import { resolveProduct } from "@/cli/resolve";
import type { WorkItemStatus } from "@/shared/api-types";
import { COMMAND_NAME } from "@/shared/app-name";
import { LIST_DEFAULT_LIMIT, LIST_MAX_LIMIT } from "@/shared/server-limits";
import { STATUS_LABELS } from "@/shared/work-item-labels";
import {
  type SectionFactory,
  sectionFactory,
} from "@/shared/work-item-sections";

// 補完に出す状態。API の名前に、画面の名前を添える。
const STATUS_CHOICES: readonly Choice[] = Object.entries(STATUS_LABELS).map(
  ([value, note]) => ({ value, note }),
);

// 終わったタスクの、続きの種類。状態で絞ったときは、絞った後の件数が `limit` を超えるなら、`--limit` で増やせる。
// そうでなくて、読んだ上限より古いタスクがあるなら、上限のせいで出せない。
function moreFinished(
  olderExists: boolean,
  matched: number,
  limit: number,
  status: WorkItemStatus | undefined,
): MoreFinished | undefined {
  if (status !== undefined && matched > limit) return "limit";
  if (!olderExists) return undefined;
  return status === undefined && limit < LIST_MAX_LIMIT ? "limit" : "ceiling";
}

function isStatus(value: string): value is WorkItemStatus {
  return Object.hasOwn(STATUS_LABELS, value);
}

// 終わったタスクの状態。終わっていないタスクの一覧には出ず、終了の一覧にだけ出る。
function isFinishedStatus(status: WorkItemStatus): boolean {
  return status === "done" || status === "canceled";
}

/**
 * 状態の指定を読む。API の名前(`on_hold`)も、画面の名前(`保留`)も受ける。
 *
 * API の名前は、状態を1つに決める。画面の名前は、その名前を持つ状態すべてに当たる。
 * 「確認待ち」は、PR の確認待ち(`in_review`)と、調査の結果の確認待ち(`reported`)の両方である。要件、設計、ワークフローの変更の確認を待つ一時停止も、画面と同じく当たる(`isChosen`)。
 *
 * @param text `--status` の値。
 * @returns 指定に当たる状態と、画面の名前で指定したか。
 * @throws {CliError} 状態にない値(使い方の誤り)。
 */
export function parseStatuses(text: string): StatusChoice {
  const wanted = text.trim();
  const apiName = wanted.toLowerCase();
  if (isStatus(apiName)) {
    return {
      statuses: [apiName],
      byLabel: false,
      name: `${STATUS_LABELS[apiName]}（${apiName}）`,
    };
  }
  const labeled = Object.keys(STATUS_LABELS)
    .filter(isStatus)
    .filter((status) => STATUS_LABELS[status] === wanted);
  if (labeled.length > 0) {
    return { statuses: labeled, byLabel: true, name: wanted };
  }
  const names = Object.entries(STATUS_LABELS)
    .map(([status, label]) => `${status}（${label}）`)
    .join("、");
  throw usageError(
    `状態を読めません: ${text}`,
    `次のどれかにしてください: ${names}`,
  );
}

// 見出しの横の文を決めるために、自動進行の入切を読む。
// 読めなければ(接続の失敗も含む)、入切は分からないものとして、今までの文のままにする。一覧そのものは、すでに読めているため。
async function readSectionFactory(
  context: Context,
): Promise<SectionFactory | undefined> {
  try {
    return sectionFactory(await context.api.getFactory());
  } catch {
    return undefined;
  }
}

// 状態とプロダクトで絞った一覧。
// 終わったタスクの数は、プロダクトで絞ったときだけ、そのプロダクトの数にする。表の案内(`afktory list --done`)と同じ数え方である。
function narrowedList(
  list: WorkItemList,
  status: StatusChoice | undefined,
  productId: string | undefined,
): WorkItemList {
  const items = list.items.filter(
    (item) =>
      (status === undefined || isChosen(item, status)) &&
      (productId === undefined || item.productId === productId),
  );
  if (productId === undefined) return { ...list, items };
  return {
    ...list,
    items,
    doneCount: list.doneCountByProduct[productId] ?? 0,
    doneCountByProduct: Object.fromEntries(
      Object.entries(list.doneCountByProduct).filter(
        ([id]) => id === productId,
      ),
    ),
  };
}

// 終わっていないタスクの一覧を読んで、出す。
async function printUnfinished(
  context: Context,
  products: Safe<readonly Product[]>,
  status: StatusChoice | undefined,
  only: Safe<Product> | undefined,
): Promise<void> {
  const list = await context.api.listWorkItems();
  const narrowed = narrowedList(list, status, only?.id);
  if (context.json) return printJson(context, narrowed);
  // 絞る前のタスクを渡す。行を組み立てるとき、親と元のタスクを引くためである。
  const safe = toSafe({ ...narrowed, items: list.items });
  // 始まるのを待つタスクがなければ、見出しの横の文は変わらないので、読まない。
  const factory = narrowed.items.some((item) => item.status === "todo")
    ? await readSectionFactory(context)
    : undefined;
  for (const line of renderUnfinished(safe, products, context, {
    product: only,
    status,
    factory,
  })) {
    println(context, line);
  }
  const notice = unfinishedNotice(toSafe(narrowed), only);
  if (notice !== undefined) advise(context, notice);
}

async function run(args: ParsedArgs, context: Context): Promise<void> {
  const statusText = stringOption(args, "status");
  const choice =
    statusText === undefined ? undefined : parseStatuses(statusText);
  // 当たる状態は、同じ名前を持つので、文に出す名前は、どれで引いても同じである。
  const status = choice?.statuses[0];
  // 完了と中止は、終了の一覧にだけ出る。`--status` がそれなら、`--done` を付けなくても、終了の一覧を読む。
  const finishedStatus = choice?.statuses.some(isFinishedStatus) === true;
  if (flagOption(args, "done") && status !== undefined && !finishedStatus) {
    throw usageError(
      `--done の一覧には完了と中止のタスクだけが表示されます。${STATUS_LABELS[status]}のタスクは --done を付けずに表示できます。`,
    );
  }
  const done = flagOption(args, "done") || finishedStatus;
  if (!done && stringOption(args, "limit") !== undefined) {
    throw usageError("--limit は --done と一緒に使います。");
  }
  const limit = readLimit(args, {
    fallback: LIST_DEFAULT_LIMIT,
    max: LIST_MAX_LIMIT,
  });
  const products = toSafe(await context.api.listProducts());
  const productText = stringOption(args, "product");
  const only =
    productText === undefined
      ? undefined
      : resolveProduct(products, productText);

  if (done) {
    // 状態で絞るときは、読める上限(新しい1000件)まで読んでから絞り、先頭の `limit` 件に切る。
    // 先に件数で切ると、`-L 5` で、絞った後に5件に満たなくなる。
    const page = await context.api.listFinishedWorkItems({
      limit: choice === undefined ? limit : LIST_MAX_LIMIT,
      productId: only?.id,
    });
    const matched =
      choice === undefined
        ? page.items
        : page.items.filter((item) => isChosen(item, choice));
    const more = moreFinished(page.hasMore, matched.length, limit, status);
    const shown = {
      items: matched.slice(0, limit),
      hasMore: more !== undefined,
    };
    if (context.json) return printJson(context, shown);
    const filter = { inProduct: only !== undefined, status };
    for (const line of renderFinished(
      toSafe(shown),
      products,
      context,
      filter,
    )) {
      println(context, line);
    }
    const notice = finishedNotice(more, LIST_MAX_LIMIT);
    if (notice !== undefined) advise(context, notice);
    return;
  }

  await printUnfinished(context, products, choice, only);
}

export const listCommand: CommandSpec = {
  name: "list",
  group: "見る",
  summary: "タスクの一覧（--done で終了のタスク）",
  positionals: [],
  options: {
    done: {
      type: "boolean",
      description: "終了（完了と中止）のタスクを新しい順に表示する",
    },
    status: {
      type: "string",
      short: "s",
      value: "状態",
      description: "この状態だけ表示する（着手待ち、失敗、完了 など）",
      candidates: STATUS_CHOICES,
    },
    product: {
      type: "string",
      short: "p",
      value: "プロダクト",
      description: "このプロダクトのタスクだけを表示する（名前か ID）",
      candidates: "product",
    },
    limit: {
      type: "string",
      short: "L",
      value: "件数",
      numeric: true,
      description: `--done で読む件数（1 から ${LIST_MAX_LIMIT}、既定 ${LIST_DEFAULT_LIMIT}）`,
    },
    json: JSON_OPTION,
  },
  examples: [
    [`${COMMAND_NAME} list`, "終わっていないタスクを要対応から順に表示する"],
    [`${COMMAND_NAME} list --status 失敗`, "失敗したタスクだけを表示する"],
    [
      `${COMMAND_NAME} list --status 完了`,
      "完了したタスクを新しい順に表示する",
    ],
    [`${COMMAND_NAME} list --done --limit 10`, "最近終わった10件を表示する"],
  ],
  run,
};
