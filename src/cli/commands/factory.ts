import { type CommandSpec, type ParsedArgs, takeOne } from "@/cli/command";
import { JSON_OPTION } from "@/cli/commands/shared";
import {
  advise,
  type Context,
  printJson,
  println,
  printSuccess,
} from "@/cli/context";
import { usageError } from "@/cli/errors";
import { toSafe } from "@/cli/lib/safe";
import { renderStatus } from "@/cli/render/factory";
import { productsNotice, renderProducts } from "@/cli/render/products";
import { COMMAND_NAME } from "@/shared/app-name";

export const productsCommand: CommandSpec = {
  name: "products",
  group: "見る",
  summary: "プロダクトの一覧（名前、リポジトリ、ID）",
  positionals: [],
  options: { json: JSON_OPTION },
  examples: [
    [`${COMMAND_NAME} products`, "add の --product に渡せる名前を調べる"],
  ],
  async run(_args: ParsedArgs, context: Context) {
    const products = await context.api.listProducts();
    if (context.json) return printJson(context, { items: products });
    const safe = toSafe(products);
    for (const line of renderProducts(safe, context)) {
      println(context, line);
    }
    const notice = productsNotice(safe);
    if (notice !== undefined) advise(context, notice);
  },
};

export const statusCommand: CommandSpec = {
  name: "status",
  group: "ファクトリー",
  summary: "ファクトリーの状態（自動進行、ログイン、要対応）",
  positionals: [],
  options: { json: JSON_OPTION },
  examples: [
    [`${COMMAND_NAME} status`, "席に戻ったときに何が止まっているかを見る"],
  ],
  async run(_args: ParsedArgs, context: Context) {
    const factory = await context.api.getFactory();
    if (context.json) return printJson(context, factory);
    for (const line of renderStatus(toSafe(factory), context)) {
      println(context, line);
    }
  },
};

export const autoCommand: CommandSpec = {
  name: "auto",
  group: "ファクトリー",
  summary: "自動進行を始める（on）か、止める（off）",
  positionals: [
    {
      name: "on|off",
      candidates: [
        { value: "on", note: "自動進行を始める" },
        { value: "off", note: "自動進行を止める" },
      ],
    },
  ],
  options: {},
  examples: [
    [`${COMMAND_NAME} auto on`, "着手待ちのタスクを上から順に始めさせる"],
    [
      `${COMMAND_NAME} auto off`,
      "新しい着手を止める。進行中のタスクは進み続ける",
    ],
  ],
  async run(args: ParsedArgs, context: Context) {
    const text = takeOne(autoCommand, args.positionals);
    if (text !== "on" && text !== "off") {
      throw usageError(`on か off を指定してください: ${text}`);
    }
    await context.api.setAutoRun(text === "on");
    printSuccess(
      context,
      text === "on" ? "自動進行を始めました。" : "自動進行を止めました。",
    );
  },
};
