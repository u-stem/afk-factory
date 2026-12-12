import type { CommandSpec, ParsedArgs } from "@/cli/command";
import { readPeriod, SINCE_OPTION, UNTIL_OPTION } from "@/cli/commands/period";
import { JSON_OPTION } from "@/cli/commands/shared";
import { type Context, printJson, println } from "@/cli/context";
import { renderMetrics } from "@/cli/render/metrics";

async function run(args: ParsedArgs, context: Context): Promise<void> {
  const period = readPeriod(args);
  const metrics = await context.api.getMetrics(period);
  if (context.json) return printJson(context, metrics);
  for (const line of renderMetrics(metrics, period, context)) {
    println(context, line);
  }
}

export const metricsCommand: CommandSpec = {
  name: "metrics",
  group: "ファクトリー",
  summary: "期間ごとの数字（PR の件数、マージした割合など）",
  positionals: [],
  options: {
    since: SINCE_OPTION,
    until: UNTIL_OPTION,
    json: JSON_OPTION,
  },
  examples: [
    ["afkctl metrics", "すべての期間の数字を見る"],
    [
      "afkctl metrics --since 2026-12-01 --until 2026-12-06",
      "段階を足す前後を、期間を分けて比べる",
    ],
  ],
  run,
};
