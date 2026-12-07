import { type CommandSpec, type ParsedArgs, takeOne } from "@/cli/command";
import { COMPLETE_COMMAND } from "@/cli/completion";
import { type Context, println } from "@/cli/context";
import { toSafe } from "@/cli/lib/safe";
import { toOneLine, truncate } from "@/cli/lib/text";

// 補完の1回の呼び出しで、サーバーを待つ時間の上限(ミリ秒)。シェルを、待たせ続けない。
const COMPLETION_TIMEOUT_MS = 400;

// 候補の説明に出すタイトルの幅。
const NOTE_WIDTH = 40;

// 作業項目の候補。番号と、タイトルを添える。
async function itemLines(context: Context): Promise<string[]> {
  const list = toSafe(await context.api.listWorkItems());
  return list.items.map(
    (item) => `${item.number}\t${truncate(toOneLine(item.title), NOTE_WIDTH)}`,
  );
}

// プロダクトの候補。名前と、リポジトリを添える。
async function productLines(context: Context): Promise<string[]> {
  const products = toSafe(await context.api.listProducts());
  return products.flatMap((product) => {
    const name = toOneLine(product.name);
    return name === ""
      ? []
      : [`${name}\t${toOneLine(product.repositories.join(" "))}`];
  });
}

async function run(args: ParsedArgs, context: Context): Promise<void> {
  const kind = takeOne(completeCommand, args.positionals);
  try {
    const lines =
      kind === "item"
        ? await itemLines(context)
        : kind === "product"
          ? await productLines(context)
          : [];
    for (const line of lines) println(context, line);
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
  summary: "補完の候補を、サーバーから引く（隠しコマンド）",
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
