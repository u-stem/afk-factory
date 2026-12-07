import { type CommandSpec, type ParsedArgs, stringOption } from "@/cli/command";
import { JSON_OPTION } from "@/cli/commands/shared";
import { type Context, printJson, println } from "@/cli/context";
import { usageError } from "@/cli/errors";
import { excerpt } from "@/cli/lib/text";
import { renderMetrics } from "@/cli/render/metrics";

const DAY = /^\d{4}-\d{2}-\d{2}$/;

const DAY_HINT = "暦にある日付を YYYY-MM-DD の形で書いてください（日本時間）。";

// 日付の指定を確かめる。サーバーが断る日付は、サーバーを呼ぶ前に、使い方の誤りにする。
// 暦にない日付は、`Date.UTC` が繰り上げるので、書き戻して同じ日付かで見分ける。
function checkDay(
  option: string,
  text: string | undefined,
): string | undefined {
  if (text === undefined) return undefined;
  const valid =
    DAY.test(text) &&
    new Date(
      Date.UTC(
        Number(text.slice(0, 4)),
        Number(text.slice(5, 7)) - 1,
        Number(text.slice(8, 10)),
      ),
    )
      .toISOString()
      .slice(0, 10) === text;
  if (!valid) {
    throw usageError(`${option} を読めません: ${excerpt(text)}`, DAY_HINT);
  }
  return text;
}

async function run(args: ParsedArgs, context: Context): Promise<void> {
  const period = {
    since: checkDay("--since", stringOption(args, "since")),
    until: checkDay("--until", stringOption(args, "until")),
  };
  // 形が合う日付は、文字列のまま日の順に比べられる。
  if (
    period.since !== undefined &&
    period.until !== undefined &&
    period.since > period.until
  ) {
    throw usageError("--since は --until より後にできません。");
  }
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
