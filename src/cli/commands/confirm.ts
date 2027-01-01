import { type CommandSpec, type ParsedArgs, takeOne } from "@/cli/command";
import {
  itemNotFound,
  resolveSeenRun,
  RUN_OPTION,
} from "@/cli/commands/shared";
import { type Context, printSuccess } from "@/cli/context";
import { failure } from "@/cli/errors";
import { nameOf } from "@/cli/resolve";
import { CONFIRM_CONFLICT_TEXTS } from "@/shared/action-conflict-text";
import { COMMAND_NAME } from "@/shared/app-name";
import { STATUS_LABELS } from "@/shared/work-item-labels";

async function run(args: ParsedArgs, context: Context): Promise<void> {
  const ref = takeOne(confirmCommand, args.positionals);
  const { item, runId } = await resolveSeenRun(args, context, ref);
  const result = await context.api.confirm(item.id, runId);
  switch (result.kind) {
    case "not_found":
      throw itemNotFound();
    case "conflict":
      throw failure(
        CONFIRM_CONFLICT_TEXTS[result.reason],
        result.reason === "run_changed"
          ? `何も変えていません。${COMMAND_NAME} show ${item.number} で今の結果を読んでください。`
          : `今の状態: ${STATUS_LABELS[item.status]}`,
      );
    case "ok":
      printSuccess(context, `${nameOf(item)}を完了にしました。`);
  }
}

/** 確認待ちの調査とレビューと、マージ後の CI の問題を、人が確かめて完了にするコマンド。 */
export const confirmCommand: CommandSpec = {
  name: "confirm",
  group: "状態を変える",
  summary: "調査、レビュー、マージ後の CI の問題を完了にする",
  positionals: [{ name: "タスク", candidates: "item" }],
  options: {
    run: RUN_OPTION,
  },
  examples: [
    [`${COMMAND_NAME} confirm 16 --run 1`, "1回目の結果を読んだので完了にする"],
  ],
  run,
};
