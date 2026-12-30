import type { CommandSpec, ParsedArgs } from "@/cli/command";
import { JSON_OPTION } from "@/cli/commands/shared";
import { advise, type Context, printJson, println } from "@/cli/context";
import { withoutOmissionText } from "@/cli/lib/review-text";
import { toSafe } from "@/cli/lib/safe";
import { renderLeftoverIssues } from "@/cli/render/issue-leftover";
import { COMMAND_NAME } from "@/shared/app-name";

async function run(_args: ParsedArgs, context: Context): Promise<void> {
  const items = await context.api.listLeftoverIssues();
  if (context.json) {
    // 入れなかった部分の文は、エージェントが書いた文である。`afktory show` と同じく、端末でない出力からは外し、外したことを伝える。
    const visible = context.io.outIsTty
      ? items
      : items.map((item) => ({
          ...item,
          issueLeftover: withoutOmissionText(item.issueLeftover),
        }));
    return printJson(context, {
      items: visible,
      ...(Bun.deepEquals(items, visible, true)
        ? {}
        : { reviewResultWithheld: true }),
    });
  }
  for (const line of renderLeftoverIssues(toSafe(items), context)) {
    println(context, line);
  }
  if (items.length > 0) {
    advise(
      context,
      `入れなかった部分と理由、閉じるか残すかを選ぶコマンドは、${COMMAND_NAME} show <番号> で読めます。`,
    );
  }
}

export const leftoverIssuesCommand: CommandSpec = {
  name: "leftover-issues",
  group: "見る",
  summary: "PR をマージした後も残っている、元の Issue",
  positionals: [],
  options: { json: JSON_OPTION },
  examples: [
    [
      `${COMMAND_NAME} leftover-issues`,
      "残っている元の Issue を、マージの新しい順に見る",
    ],
    [`${COMMAND_NAME} leftover-issues --json`, "JSON で読む"],
  ],
  run,
};
