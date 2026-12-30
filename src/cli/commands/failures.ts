import { type CommandSpec, type ParsedArgs, stringOption } from "@/cli/command";
import { readPeriod, SINCE_OPTION, UNTIL_OPTION } from "@/cli/commands/period";
import { fieldErrorsFailure, JSON_OPTION } from "@/cli/commands/shared";
import { type Context, printJson, println } from "@/cli/context";
import { usageError } from "@/cli/errors";
import { toSafe } from "@/cli/lib/safe";
import { excerpt } from "@/cli/lib/text";
import { renderRepeatedFailures } from "@/cli/render/repeated-failures";
import { COMMAND_NAME } from "@/shared/app-name";

async function run(args: ParsedArgs, context: Context): Promise<void> {
  const claudeCodeVersion = stringOption(args, "claude-code-version");
  const result = await context.api.getRepeatedFailures({
    ...readPeriod(args),
    claudeCodeVersion,
  });
  if (result.kind === "invalid") {
    // 版の形は、記録するときと同じ決まりを、サーバーだけが持つ。形が違う版は、サーバーが断る。
    // 送っていない版の誤りと、版以外の欄の誤りは、版の使い方の誤りにせず、ほかのコマンドと同じく入力の誤りにする。
    if (
      claudeCodeVersion !== undefined &&
      result.errors.some((error) => error.field === "claudeCodeVersion")
    ) {
      throw usageError(
        `--claude-code-version を読めません: ${excerpt(claudeCodeVersion)}`,
        "英数字と . + - だけを使い、40文字以内で書いてください（例: 2.1.348）。",
      );
    }
    throw fieldErrorsFailure(toSafe(result.errors));
  }
  const { report } = result;
  if (context.json) return printJson(context, report);
  for (const line of renderRepeatedFailures(
    toSafe(report),
    context,
    claudeCodeVersion,
  )) {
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
    "claude-code-version": {
      type: "string",
      value: "番号",
      description: "このバージョンの失敗だけ（例: 2.1.348）",
    },
    json: JSON_OPTION,
  },
  examples: [
    [`${COMMAND_NAME} failures`, "同じ失敗が繰り返していないかを見る"],
    [
      `${COMMAND_NAME} failures --since 2026-12-01 --until 2026-12-06`,
      `期間を決めて見る。タスクの ID は ${COMMAND_NAME} show に渡せる`,
    ],
    [
      `${COMMAND_NAME} failures --claude-code-version 2.1.348`,
      "そのバージョンを使った失敗だけを数え、バージョンが変わった後に増えたかを見る",
    ],
  ],
  run,
};
