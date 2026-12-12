import type { CommandSpec, ParsedArgs } from "@/cli/command";
import { readPeriod, SINCE_OPTION, UNTIL_OPTION } from "@/cli/commands/period";
import { JSON_OPTION } from "@/cli/commands/shared";
import { type Context, printJson, println } from "@/cli/context";
import { toSafe } from "@/cli/lib/safe";
import { renderRepeatedFailures } from "@/cli/render/repeated-failures";

async function run(args: ParsedArgs, context: Context): Promise<void> {
  const report = await context.api.getRepeatedFailures(readPeriod(args));
  if (context.json) return printJson(context, report);
  for (const line of renderRepeatedFailures(toSafe(report), context)) {
    println(context, line);
  }
}

export const failuresCommand: CommandSpec = {
  name: "failures",
  group: "ファクトリー",
  summary: "繰り返している失敗（リポジトリと、失敗の種類ごと）",
  positionals: [],
  options: {
    since: SINCE_OPTION,
    until: UNTIL_OPTION,
    json: JSON_OPTION,
  },
  examples: [
    ["afkctl failures", "同じ失敗が繰り返していないかを見る"],
    [
      "afkctl failures --since 2026-12-01 --until 2026-12-06",
      "期間を決めて見る。作業項目の ID は afkctl show に渡せる",
    ],
  ],
  run,
};
