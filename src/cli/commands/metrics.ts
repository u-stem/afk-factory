import { type CommandSpec, type ParsedArgs, stringOption } from "@/cli/command";
import { JSON_OPTION } from "@/cli/commands/shared";
import { type Context, printJson, println } from "@/cli/context";
import { usageError } from "@/cli/errors";
import { renderMetrics } from "@/cli/render/metrics";

async function run(args: ParsedArgs, context: Context): Promise<void> {
  const period = {
    since: stringOption(args, "since"),
    until: stringOption(args, "until"),
  };
  const result = await context.api.getMetrics(period);
  if (result.kind === "invalid") {
    throw usageError(
      "--since と --until を読めません。",
      "暦にある日付を YYYY-MM-DD の形で書き、--since は --until より後にしないでください。",
    );
  }
  if (context.json) return printJson(context, result.metrics);
  for (const line of renderMetrics(result.metrics, period, context)) {
    println(context, line);
  }
}

export const metricsCommand: CommandSpec = {
  name: "metrics",
  group: "ファクトリー",
  summary: "期間ごとの数字（PR の件数、マージした割合など）",
  positionals: [],
  options: {
    since: {
      type: "string",
      value: "日付",
      description: "この日から数える（日本時間、YYYY-MM-DD）。省くと最初から",
    },
    until: {
      type: "string",
      value: "日付",
      description: "この日の終わりまで数える（日本時間）。省くと今まで",
    },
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
