import type { CommandSpec, ParsedArgs } from "@/cli/command";
import { readPeriod, SINCE_OPTION, UNTIL_OPTION } from "@/cli/commands/period";
import { JSON_OPTION, readLimit } from "@/cli/commands/shared";
import { advise, type Context, printJson, println } from "@/cli/context";
import { toSafe } from "@/cli/lib/safe";
import {
  renderSettingChanges,
  settingChangesNotice,
} from "@/cli/render/setting-changes";

// 読む件数の既定と上限。サーバーの上限(`settingChangesQuery`)と同じである。
const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 1000;

async function run(args: ParsedArgs, context: Context): Promise<void> {
  const period = readPeriod(args);
  const limit = readLimit(args, { fallback: DEFAULT_LIMIT, max: MAX_LIMIT });
  const result = await context.api.listSettingChanges({ ...period, limit });
  if (context.json) return printJson(context, result);
  for (const line of renderSettingChanges(toSafe(result.items), context)) {
    println(context, line);
  }
  const notice = settingChangesNotice(result.hasMore, limit, MAX_LIMIT);
  if (notice !== undefined) advise(context, notice);
}

export const historyCommand: CommandSpec = {
  name: "history",
  group: "ファクトリー",
  summary: "設定の変更の履歴（いつ、どの入口が、何を、何から何へ）",
  positionals: [],
  options: {
    since: SINCE_OPTION,
    until: UNTIL_OPTION,
    limit: {
      type: "string",
      short: "L",
      value: "件数",
      numeric: true,
      description: `読む件数（1 から ${MAX_LIMIT}、既定 ${DEFAULT_LIMIT}）`,
    },
    json: JSON_OPTION,
  },
  examples: [
    ["afkctl history", "最近の設定の変更を、新しい順に見る"],
    [
      "afkctl history --since 2026-12-01 --until 2026-12-06",
      "期間を決めて見る。日付は日本時間",
    ],
    ["afkctl history -L 500 --json", "件数を増やして、JSON で読む"],
  ],
  run,
};
