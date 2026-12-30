import type { CommandSpec, ParsedArgs } from "@/cli/command";
import { JSON_OPTION } from "@/cli/commands/shared";
import { advise, type Context, printJson, println } from "@/cli/context";
import type { GithubIntake } from "@/shared/api-types";
import { COMMAND_NAME } from "@/shared/app-name";
import { formatDateTime } from "@/shared/date-format";
import { githubIntakeFailureLines } from "@/shared/github-intake-failure-text";

type Read = GithubIntake["issues"];

/** 読めなかったものを、何件まで1行ずつ出すか。超えた分は、件数だけを出す。 */
export const FAILURE_LIMIT = 5;

// 種類ごとの行。頼んだか、止めが解けるのを待つか、切れているかと、最後に読み終えた時刻。
// 答えは頼んだ直後のもので、読み終えたことは含まない。最後に読み終えた回で読めなかったものがあれば、続く行に並べる。
function linesOf(name: string, read: Read, context: Context): string[] {
  if (!read.enabled) return [`${name}  設定が無効なので、読みません`];
  const state = read.held
    ? "新しい作業を止めているので、止めが解けてから読みます"
    : "読み込みを依頼しました";
  if (read.lastReadAt === null) {
    return [`${name}  ${state}`];
  }
  const at = formatDateTime(
    new Date(read.lastReadAt),
    context.now,
    context.timeZone,
  );
  return [
    `${name}  ${state}  最後に読み終えたのは ${at}`,
    ...(read.failures.length === 0
      ? []
      : [
          `  その回で読めなかったものが${read.failures.length}件あります`,
          ...githubIntakeFailureLines(read.failures, FAILURE_LIMIT).map(
            (line) => `  - ${line}`,
          ),
        ]),
  ];
}

async function run(_args: ParsedArgs, context: Context): Promise<void> {
  const intake = await context.api.readGithubNow();
  if (context.json) return printJson(context, intake);
  for (const line of [
    ...linesOf("Issue", intake.issues, context),
    ...linesOf("PR", intake.pullRequests, context),
  ]) {
    println(context, line);
  }
  if (!intake.issues.enabled && !intake.pullRequests.enabled) {
    advise(
      context,
      "Issue からの追加は設定の「GitHub」で、PR のレビューは設定の「レビュー」で入れます。",
    );
  }
}

export const intakeCommand: CommandSpec = {
  name: "intake",
  group: "ファクトリー",
  summary: "ラベルを付けた Issue と PR を、次の間隔を待たずに読む",
  positionals: [],
  options: { json: JSON_OPTION },
  examples: [
    [`${COMMAND_NAME} intake`, "ラベルを付けた直後に、タスクとして追加させる"],
    [`${COMMAND_NAME} intake --json`, "依頼した直後の状況を JSON で読む"],
  ],
  run,
};
