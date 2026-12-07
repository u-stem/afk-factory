import { type CommandSpec, type ParsedArgs, takeOne } from "@/cli/command";
import { JSON_OPTION } from "@/cli/commands/shared";
import { type Context, printJson, println } from "@/cli/context";
import { failure } from "@/cli/errors";
import { toSafe } from "@/cli/lib/safe";
import { renderDetail } from "@/cli/render/show";
import { createItemResolver } from "@/cli/resolve";
import { screenUrl } from "@/cli/screen-url";

async function run(args: ParsedArgs, context: Context): Promise<void> {
  const ref = takeOne(showCommand, args.positionals);
  const item = await createItemResolver(context.api).resolve(ref);
  const [detail, runs, products] = await Promise.all([
    context.api.getWorkItem(item.id),
    context.api.listRuns(item.id),
    context.api.listProducts(),
  ]);
  if (detail === undefined || runs === undefined) {
    throw failure(
      "この項目は見つかりません。",
      "別の画面で削除されたかもしれません。",
    );
  }
  if (context.json) return printJson(context, { item: detail, runs });
  const lines = renderDetail(
    toSafe(detail),
    toSafe(runs),
    toSafe(products),
    context,
    screenUrl(context.baseUrl, detail.id),
  );
  for (const line of lines) {
    println(context, line);
  }
}

export const showCommand: CommandSpec = {
  name: "show",
  group: "見る",
  summary: "作業項目の説明と、実行の履歴",
  positionals: [{ name: "項目" }],
  options: { json: JSON_OPTION },
  examples: [
    ["afkctl show 16", "番号で指す"],
    ["afkctl show 01a24f38", "ID の先頭で指す"],
  ],
  run,
};
