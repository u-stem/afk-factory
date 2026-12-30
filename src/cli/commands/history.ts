import type { CommandSpec, ParsedArgs } from "@/cli/command";
import { readPeriod, SINCE_OPTION, UNTIL_OPTION } from "@/cli/commands/period";
import { JSON_OPTION, readLimit } from "@/cli/commands/shared";
import { advise, type Context, printJson, println } from "@/cli/context";
import { toSafe } from "@/cli/lib/safe";
import {
  renderSettingChanges,
  settingChangesNotice,
} from "@/cli/render/setting-changes";
import { COMMAND_NAME } from "@/shared/app-name";
import { LIST_DEFAULT_LIMIT, LIST_MAX_LIMIT } from "@/shared/server-limits";

async function run(args: ParsedArgs, context: Context): Promise<void> {
  const period = readPeriod(args);
  const limit = readLimit(args, {
    fallback: LIST_DEFAULT_LIMIT,
    max: LIST_MAX_LIMIT,
  });
  const result = await context.api.listSettingChanges({ ...period, limit });
  if (context.json) return printJson(context, result);
  for (const line of renderSettingChanges(toSafe(result.items), context)) {
    println(context, line);
  }
  const notice = settingChangesNotice(result.hasMore, limit, LIST_MAX_LIMIT);
  if (notice !== undefined) advise(context, notice);
}

export const historyCommand: CommandSpec = {
  name: "history",
  group: "ファクトリー",
  summary: "設定の変更の履歴（いつ、どの入口から、何を）",
  positionals: [],
  options: {
    since: SINCE_OPTION,
    until: UNTIL_OPTION,
    limit: {
      type: "string",
      short: "L",
      value: "件数",
      numeric: true,
      description: `読む件数（1 から ${LIST_MAX_LIMIT}、既定 ${LIST_DEFAULT_LIMIT}）`,
    },
    json: JSON_OPTION,
  },
  examples: [
    [`${COMMAND_NAME} history`, "最近の設定の変更を、新しい順に見る"],
    [
      `${COMMAND_NAME} history --since 2026-12-01 --until 2026-12-06`,
      "期間を決めて見る。日付は日本時間",
    ],
    [`${COMMAND_NAME} history -L 500 --json`, "件数を増やして、JSON で読む"],
  ],
  run,
};
