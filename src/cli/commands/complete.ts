import { type CommandSpec, type ParsedArgs, takeOne } from "@/cli/command";
import { COMPLETE_COMMAND } from "@/cli/completion";
import { type Context, println } from "@/cli/context";
import { toSafe } from "@/cli/lib/safe";
import { toOneLine, truncate } from "@/cli/lib/text";
import type { WorkItemStatus } from "@/shared/api-types";

// 補完の1回の呼び出しで、サーバーを待つ時間の上限(ミリ秒)。シェルを、待たせ続けない。
const COMPLETION_TIMEOUT_MS = 400;

// 候補の説明に出すタイトルの幅。
const NOTE_WIDTH = 40;

// 中止したタスクを探すときに読む、終わったタスクの件数。補完を遅くしないよう、新しいものだけを読む。
const FINISHED_LIMIT = 100;

// タスクの候補の1行。番号と、タイトルを添える。
function itemLine(item: {
  readonly number: number;
  readonly title: string;
}): string {
  return `${item.number}\t${truncate(toOneLine(item.title), NOTE_WIDTH)}`;
}

// 終わっていないタスク。`statuses` を渡すと、そのどれかの状態のタスクだけにする。
async function unfinishedItems(
  context: Context,
  statuses?: readonly WorkItemStatus[],
) {
  const list = toSafe(await context.api.listWorkItems());
  return list.items.filter(
    (item) => statuses === undefined || statuses.includes(item.status),
  );
}

// 終わったタスクのうち、`status` のタスク。終わったタスクの新しいものから探す。
async function finishedItems(context: Context, status: "canceled" | "done") {
  const page = toSafe(
    await context.api.listFinishedWorkItems({
      limit: FINISHED_LIMIT,
      productId: undefined,
    }),
  );
  return page.items.filter((item) => item.status === status);
}

// プロダクトの候補。名前と、リポジトリを添える。
// 名前が、1行にすると変わる(タブ、改行、続く空白、前後の空白がある)プロダクトは出さない。
// 出した名前を、そのまま `--product` に書いても、元の名前に当たらないため。
async function productLines(context: Context): Promise<string[]> {
  const products = toSafe(await context.api.listProducts());
  return products.flatMap((product) => {
    const name = toOneLine(product.name);
    return name === "" || name !== product.name
      ? []
      : [`${name}\t${toOneLine(product.repositories.join(" "))}`];
  });
}

// やり直せるタスク。失敗したタスクと、入力待ちのタスクと、確認待ちの調査(`reported`)と、中止したタスク。片方を引けなくても、引けた方は出す。
// サブタスクに分けた親は、中止にしても、サーバーがやり直しを断る(`split_not_retryable`)ので、出さない。
async function retryableLines(context: Context): Promise<string[]> {
  const [failed, canceled] = await Promise.allSettled([
    unfinishedItems(context, ["failed", "awaiting_input", "reported"]),
    finishedItems(context, "canceled"),
  ]);
  return [failed, canceled].flatMap((result) =>
    result.status === "fulfilled"
      ? result.value.filter((item) => !item.splitParent).map(itemLine)
      : [],
  );
}

async function linesOf(kind: string, context: Context): Promise<string[]> {
  switch (kind) {
    case "item":
      return (await unfinishedItems(context)).map(itemLine);
    case "canceled-item":
      return (await finishedItems(context, "canceled")).map(itemLine);
    case "retryable-item":
      return retryableLines(context);
    case "in-review-item":
      return (await unfinishedItems(context, ["in_review"])).map(itemLine);
    case "awaiting-input-item":
      return (await unfinishedItems(context, ["awaiting_input"])).map(itemLine);
    case "done-item":
      return (await finishedItems(context, "done")).map(itemLine);
    case "product":
      return productLines(context);
    default:
      return [];
  }
}

async function run(args: ParsedArgs, context: Context): Promise<void> {
  const kind = takeOne(completeCommand, args.positionals);
  try {
    for (const line of await linesOf(kind, context)) println(context, line);
  } catch {
    // 補完は、サーバーが止まっていても、遅くても、何も言わずに、候補を出さないだけにする。
  }
}

/**
 * シェルの補完が、サーバーから候補を引くための、隠しコマンド。
 *
 * 利用者が打つものではないので、コマンドの一覧には入れない。出力は、1行に `値<タブ>説明`。
 * 値と説明は、サーバーが返した文字列なので、端末の制御に使える文字を除き、1行にして出す。
 * 失敗しても、何も出さずに、終了コード 0 で終える。
 */
export const completeCommand: CommandSpec = {
  name: COMPLETE_COMMAND,
  group: "そのほか",
  summary: "補完の候補をサーバーから引く（隠しコマンド）",
  timeouts: {
    read: COMPLETION_TIMEOUT_MS,
    write: COMPLETION_TIMEOUT_MS,
    slow: COMPLETION_TIMEOUT_MS,
  },
  positionals: [{ name: "種類" }],
  options: {},
  examples: [],
  run,
};
