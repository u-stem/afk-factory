import type { CommandSpec, ParsedArgs } from "@/cli/command";
import {
  CLOSE_PULL_REQUEST_OPTIONS,
  closeFailureOf,
  readClosingArguments,
} from "@/cli/commands/close-pull-request";
import { advise, type Context, printSuccess } from "@/cli/context";
import { type CliError, failure } from "@/cli/errors";
import { createItemResolver, nameOf } from "@/cli/resolve";
import {
  CLOSE_AND_RETRY_TEXTS,
  CLOSE_PULL_REQUEST_TEXTS,
  type CloseAndRetryConflict,
} from "@/shared/action-conflict-text";
import { COMMAND_NAME } from "@/shared/app-name";
import { STATUS_LABELS } from "@/shared/work-item-labels";

// 409 の断られ方を、失敗の文にする。PR を閉じた後に止まったときだけ、PR は閉じている。ほかの理由は、何も閉じる前に断られている。
function conflictFailure(
  reason: CloseAndRetryConflict,
  itemNumber: number,
  statusLabel: string,
): CliError {
  switch (reason) {
    case "closed_not_retryable":
      return failure(
        CLOSE_AND_RETRY_TEXTS.closed,
        `タスクは中止になっています。やり直すには: ${COMMAND_NAME} retry ${itemNumber}`,
      );
    case "closed_not_finished":
      return failure(
        CLOSE_PULL_REQUEST_TEXTS.closedNotFinished,
        CLOSE_PULL_REQUEST_TEXTS.closedNotFinishedNext,
      );
    case "pr_changed":
      return failure(
        CLOSE_PULL_REQUEST_TEXTS.prChanged,
        `何も閉じていません。${COMMAND_NAME} show ${itemNumber} で今の PR を確認してください。`,
      );
    case "factory_held":
      return failure(
        CLOSE_PULL_REQUEST_TEXTS.factoryHeld,
        CLOSE_PULL_REQUEST_TEXTS.factoryHeldNext,
      );
    case "refused":
      return failure(CLOSE_AND_RETRY_TEXTS.refused, `今の状態: ${statusLabel}`);
  }
}

async function run(args: ParsedArgs, context: Context): Promise<void> {
  const { ref, reason, prNumber } = readClosingArguments(
    closeAndRetryCommand,
    args,
  );
  const item = await createItemResolver(context.api).resolve(ref);
  const result = await context.api.closeAndRetry(item.id, reason, prNumber);
  switch (result.kind) {
    case "conflict":
      throw conflictFailure(
        result.reason,
        item.number,
        STATUS_LABELS[item.status],
      );
    case "ok":
      printSuccess(
        context,
        `${nameOf(item)}の PR を閉じ、やり直します。着手待ちに戻しました。`,
      );
      advise(context, "閉じた PR とブランチは GitHub に残ります。");
      return;
    default:
      throw closeFailureOf(result.kind);
  }
}

/** PR の確認待ちのタスクの PR を閉じて、最初からやり直すコマンド。 */
export const closeAndRetryCommand: CommandSpec = {
  name: "close-and-retry",
  group: "状態を変える",
  summary: "確認待ちの PR を閉じて最初からやり直す",
  positionals: [{ name: "タスク", candidates: "in-review-item" }],
  options: CLOSE_PULL_REQUEST_OPTIONS,
  examples: [
    [
      `${COMMAND_NAME} close-and-retry 16 --pr 42 --reason approach`,
      "PR を閉じて新しいブランチで作り直す",
    ],
  ],
  run,
};
