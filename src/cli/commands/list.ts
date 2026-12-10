import {
  type CommandSpec,
  flagOption,
  type ParsedArgs,
  stringOption,
} from "@/cli/command";
import type { Choice } from "@/cli/command";
import { JSON_OPTION } from "@/cli/commands/shared";
import { advise, type Context, printJson, println } from "@/cli/context";
import { usageError } from "@/cli/errors";
import { toSafe } from "@/cli/lib/safe";
import {
  finishedNotice,
  type MoreFinished,
  renderFinished,
  renderUnfinished,
  unfinishedNotice,
} from "@/cli/render/list";
import { resolveProduct } from "@/cli/resolve";
import type { WorkItemStatus } from "@/shared/api-types";
import { STATUS_LABELS } from "@/shared/work-item-labels";
import {
  type SectionFactory,
  sectionFactory,
} from "@/shared/work-item-sections";

// 補完に出す状態。API の名前に、画面の名前を添える。
const STATUS_CHOICES: readonly Choice[] = Object.entries(STATUS_LABELS).map(
  ([value, note]) => ({ value, note }),
);

// `--done` が読む件数の既定と上限。画面の終了のタブと、サーバーの上限に合わせる。
const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 1000;

// 終わった項目の、続きの種類。状態で絞ったときは、絞った後の件数が `limit` を超えるなら、`--limit` で増やせる。
// そうでなくて、読んだ上限より古い項目があるなら、上限のせいで出せない。
function moreFinished(
  olderExists: boolean,
  matched: number,
  limit: number,
  status: WorkItemStatus | undefined,
): MoreFinished | undefined {
  if (status !== undefined && matched > limit) return "limit";
  if (!olderExists) return undefined;
  return status === undefined && limit < MAX_LIMIT ? "limit" : "ceiling";
}

function isStatus(value: string): value is WorkItemStatus {
  return Object.hasOwn(STATUS_LABELS, value);
}

// 終わった項目の状態。終わっていない項目の一覧には出ず、終了の一覧にだけ出る。
function isFinishedStatus(status: WorkItemStatus): boolean {
  return status === "done" || status === "canceled";
}

/**
 * 状態の指定を読む。API の名前(`on_hold`)も、画面の名前(`保留`)も受ける。
 *
 * API の名前は、状態を1つに決める。画面の名前は、その名前を持つ状態すべてに当たる。
 * 「確認待ち」は、PR の確認待ち(`in_review`)と、調査の結果の確認待ち(`reported`)の両方である。
 *
 * @param text `--status` の値。
 * @returns 指定に当たる状態。1つ以上。
 * @throws {CliError} 状態にない値(使い方の誤り)。
 */
export function parseStatuses(text: string): readonly WorkItemStatus[] {
  const wanted = text.trim();
  const named = Object.keys(STATUS_LABELS)
    .filter(isStatus)
    .filter((status) => status === wanted.toLowerCase());
  const found =
    named.length > 0
      ? named
      : Object.keys(STATUS_LABELS)
          .filter(isStatus)
          .filter((status) => STATUS_LABELS[status] === wanted);
  if (found.length > 0) return found;
  const names = Object.entries(STATUS_LABELS)
    .map(([status, label]) => `${status}（${label}）`)
    .join("、");
  throw usageError(
    `状態を読めません: ${text}`,
    `次のどれかにしてください: ${names}`,
  );
}

function parseLimit(args: ParsedArgs): number {
  const text = stringOption(args, "limit");
  if (text === undefined) return DEFAULT_LIMIT;
  const limit = Number(text);
  if (!Number.isInteger(limit) || limit < 1 || limit > MAX_LIMIT) {
    throw usageError(
      `--limit は 1 から ${MAX_LIMIT} の整数にしてください: ${text}`,
    );
  }
  return limit;
}

// 待機中の見出しの横の文を決めるために、自動進行の入切を読む。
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

async function run(args: ParsedArgs, context: Context): Promise<void> {
  const statusText = stringOption(args, "status");
  const statuses =
    statusText === undefined ? undefined : parseStatuses(statusText);
  // 当たる状態は、同じ名前を持つので、文に出す名前は、どれで引いても同じである。
  const status = statuses?.[0];
  // 完了と中止は、終了の一覧にだけ出る。`--status` がそれなら、`--done` を付けなくても、終了の一覧を読む。
  const finishedStatus = statuses?.some(isFinishedStatus) === true;
  if (flagOption(args, "done") && status !== undefined && !finishedStatus) {
    throw usageError(
      `--done の一覧には、完了と中止の項目だけが出ます。${STATUS_LABELS[status]}の項目は、--done を付けずに出せます。`,
    );
  }
  const done = flagOption(args, "done") || finishedStatus;
  if (!done && stringOption(args, "limit") !== undefined) {
    throw usageError("--limit は、--done と一緒に使います。");
  }
  const limit = parseLimit(args);
  const products = toSafe(await context.api.listProducts());
  const productText = stringOption(args, "product");
  const only =
    productText === undefined
      ? undefined
      : resolveProduct(products, productText);

  if (done) {
    // 状態で絞るときは、読める上限(新しい 1000 件)まで読んでから絞り、先頭の `limit` 件に切る。
    // 先に件数で切ると、`-L 5` で、絞った後に 5 件に満たなくなる。
    const page = await context.api.listFinishedWorkItems({
      limit: statuses === undefined ? limit : MAX_LIMIT,
      productId: only?.id,
    });
    const matched =
      statuses === undefined
        ? page.items
        : page.items.filter((item) => statuses.includes(item.status));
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
    const notice = finishedNotice(more, MAX_LIMIT);
    if (notice !== undefined) advise(context, notice);
    return;
  }

  const list = await context.api.listWorkItems();
  // 終わった項目の数は、プロダクトで絞ったときだけ、そのプロダクトの数にする。表の案内(`afkctl list --done`)と同じ数え方である。
  const finishedCounts =
    only === undefined
      ? {}
      : {
          doneCount: list.doneCountByProduct[only.id] ?? 0,
          doneCountByProduct: Object.fromEntries(
            Object.entries(list.doneCountByProduct).filter(
              ([id]) => id === only.id,
            ),
          ),
        };
  const narrowed = {
    ...list,
    ...finishedCounts,
    items: list.items.filter(
      (item) =>
        (statuses === undefined || statuses.includes(item.status)) &&
        (only === undefined || item.productId === only.id),
    ),
  };
  if (context.json) return printJson(context, narrowed);
  const safe = toSafe(narrowed);
  // 待機中の項目がなければ、待機中の見出しは出ないので、読まない。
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
  const notice = unfinishedNotice(safe, only);
  if (notice !== undefined) advise(context, notice);
}

export const listCommand: CommandSpec = {
  name: "list",
  group: "見る",
  summary: "作業項目の一覧（--done で終了の項目）",
  positionals: [],
  options: {
    done: {
      type: "boolean",
      description: "終了（完了と中止）の項目を、新しい順に出す",
    },
    status: {
      type: "string",
      short: "s",
      value: "状態",
      description: "この状態だけを出す（待機中、失敗、完了 など）",
      candidates: STATUS_CHOICES,
    },
    product: {
      type: "string",
      short: "p",
      value: "プロダクト",
      description: "このプロダクトの項目だけを出す（名前か ID）",
      candidates: "product",
    },
    limit: {
      type: "string",
      short: "L",
      value: "件数",
      numeric: true,
      description: `--done で読む件数（1 から ${MAX_LIMIT}、既定 ${DEFAULT_LIMIT}）`,
    },
    json: JSON_OPTION,
  },
  examples: [
    ["afkctl list", "終わっていない項目を、状態ごとに出す"],
    ["afkctl list --status 失敗", "失敗した項目だけを出す"],
    ["afkctl list --status 完了", "完了した項目を、新しい順に出す"],
    ["afkctl list --done --limit 10", "最近終わった 10 件を出す"],
  ],
  run,
};
