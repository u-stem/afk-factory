import type { CommandSpec, ParsedArgs } from "@/cli/command";
import { JSON_OPTION } from "@/cli/commands/shared";
import { advise, type Context, printJson, println } from "@/cli/context";
import type { GithubIntake } from "@/shared/api-types";
import { formatDateTime } from "@/shared/date-format";

type Read = GithubIntake["issues"];

// 種類ごとの1行。読んでいるか、止めが解けるのを待つか、切れているか、最後に読んだ時刻と、読めなかったか。
function lineOf(name: string, read: Read, context: Context): string {
  if (!read.enabled) return `${name}  設定で切れているので、読みません`;
  const state = read.reading
    ? "読んでいます"
    : read.held
      ? "新しい作業を止めているので、止めが解けてから読みます"
      : "読み終えました";
  if (read.lastReadAt === null) return `${name}  ${state}`;
  const at = formatDateTime(
    new Date(read.lastReadAt),
    context.now,
    context.timeZone,
  );
  const failed = read.failed ? "（読めなかったリポジトリがあります）" : "";
  return `${name}  ${state}  最後に読んだのは ${at}${failed}`;
}

async function run(_args: ParsedArgs, context: Context): Promise<void> {
  const intake = await context.api.readGithubNow();
  if (context.json) return printJson(context, intake);
  println(context, lineOf("Issue", intake.issues, context));
  println(context, lineOf("PR", intake.pullRequests, context));
  if (!intake.issues.enabled && !intake.pullRequests.enabled) {
    advise(
      context,
      "Issue からの追加と PR のレビューは、設定の画面の「GitHub」のページで入れます。",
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
    ["afkctl intake", "ラベルを付けた直後に、作業項目として足させる"],
    ["afkctl intake --json", "頼んだ直後の様子を JSON で読む"],
  ],
  run,
};
