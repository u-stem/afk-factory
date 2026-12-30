import {
  type Choice,
  type CommandSpec,
  type ParsedArgs,
  stringOption,
} from "@/cli/command";
import { readPeriod, SINCE_OPTION, UNTIL_OPTION } from "@/cli/commands/period";
import { JSON_OPTION } from "@/cli/commands/shared";
import { type Context, printJson, println } from "@/cli/context";
import { usageError } from "@/cli/errors";
import { excerpt } from "@/cli/lib/text";
import { renderMetrics, renderMetricsSeries } from "@/cli/render/metrics";
import type { MetricsSeries } from "@/shared/api-types";
import { COMMAND_NAME } from "@/shared/app-name";

// `--by` に渡せる単位。API の `by` と同じ名前で、補完に出す。
const BY_CHOICES: readonly Choice[] = [
  { value: "day", note: "1日ごと" },
  { value: "week", note: "--since から数えた7日ごと" },
];

// `--by` の値を読む。API が受ける単位だけを通す。
function readBy(args: ParsedArgs): MetricsSeries["by"] | undefined {
  const text = stringOption(args, "by");
  if (text === undefined) return undefined;
  if (text === "day" || text === "week") return text;
  throw usageError(
    `--by を読めません: ${excerpt(text)}`,
    "day か week を指定してください。",
  );
}

// サーバーが断った区切りの問い合わせを、使い方の誤りにする。
// 始まりが終わりより後の誤りは、サーバーを呼ぶ前に見ているので、終わりの欄の誤りは、
// `--until` を省いたときの、始まりが今日より後であることを表す。
function seriesRefused(errors: readonly { readonly field: string }[]) {
  if (errors.some((error) => error.field === "until")) {
    return usageError(
      "--until を省いたときは、--since を今日より後にできません。",
    );
  }
  return usageError(
    "区切りの数が上限を超えています。",
    "--since を新しい日にするか、--by week にして、期間を短くしてください。",
  );
}

async function runSeries(
  args: ParsedArgs,
  context: Context,
  by: MetricsSeries["by"],
): Promise<void> {
  const { since, until } = readPeriod(args);
  if (since === undefined) {
    throw usageError("--by には --since が必要です。");
  }
  const result = await context.api.getMetricsSeries({ since, until, by });
  if (result.kind === "invalid") throw seriesRefused(result.errors);
  if (context.json) return printJson(context, result.series);
  for (const line of renderMetricsSeries(result.series, context)) {
    println(context, line);
  }
}

async function run(args: ParsedArgs, context: Context): Promise<void> {
  const by = readBy(args);
  if (by !== undefined) return runSeries(args, context, by);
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
    by: {
      type: "string",
      value: "単位",
      description: "区切りごとに並べる（day か week）。--since が必要",
      candidates: BY_CHOICES,
    },
    json: JSON_OPTION,
  },
  examples: [
    [`${COMMAND_NAME} metrics`, "すべての期間の数字を見る"],
    [
      `${COMMAND_NAME} metrics --since 2026-12-01 --until 2026-12-06`,
      "段階を追加する前後を、期間を分けて比べる",
    ],
    [
      `${COMMAND_NAME} metrics --since 2026-11-01 --by week`,
      "7日ごとの数字を並べて、推移を見る",
    ],
  ],
  run,
};
