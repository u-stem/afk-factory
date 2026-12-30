import {
  type CommandSpec,
  flagOption,
  type ParsedArgs,
  takeOne,
} from "@/cli/command";
import { inputReceivedHint, itemNotFound } from "@/cli/commands/shared";
import { type Context, printSuccess } from "@/cli/context";
import { failure } from "@/cli/errors";
import { createItemResolver, nameOf } from "@/cli/resolve";
import {
  COMPLETE_NO_CHANGE_CONFLICT_TEXTS,
  type CompleteNoChangeConflict,
} from "@/shared/action-conflict-text";
import type { WorkItemStatus } from "@/shared/api-types";
import { COMMAND_NAME } from "@/shared/app-name";
import { STATUS_LABELS } from "@/shared/work-item-labels";

async function run(args: ParsedArgs, context: Context): Promise<void> {
  const ref = takeOne(completeNoChangeCommand, args.positionals);
  const item = await createItemResolver(context.api).resolve(ref);
  const detail = await context.api.getWorkItem(item.id);
  if (detail === undefined) throw itemNotFound();
  // 詳細が見せた止まりを送る。サーバーが、今の止まりと突き合わせる。
  const request = detail.inputRequest;
  if (request === null) {
    throw failure(
      COMPLETE_NO_CHANGE_CONFLICT_TEXTS.not_completable,
      `今の状態: ${STATUS_LABELS[detail.status]}`,
    );
  }
  if (request.state === "queued") {
    throw failure(
      COMPLETE_NO_CHANGE_CONFLICT_TEXTS.not_completable,
      inputReceivedHint(detail),
    );
  }
  // 元が Issue のタスクは、既定で元の Issue も閉じる。`--keep-issue` で閉じない。
  const closeIssue = detail.issue !== null && !flagOption(args, "keep-issue");
  const result = await context.api.completeNoChange(
    item.id,
    request.id,
    closeIssue,
  );
  switch (result.kind) {
    case "not_found":
      throw itemNotFound();
    case "conflict":
      throw failure(
        COMPLETE_NO_CHANGE_CONFLICT_TEXTS[result.reason],
        conflictHint(result.reason, item.number, detail.status),
      );
    case "ok":
      printSuccess(
        context,
        `${nameOf(item)}を変更不要で完了にしました。` +
          (closeIssue ? "元の Issue も閉じます。" : ""),
      );
  }
}

// 断られたときの、次にすることの案内。
function conflictHint(
  reason: CompleteNoChangeConflict,
  number: number,
  status: WorkItemStatus,
): string {
  switch (reason) {
    case "input_request_changed":
      return `何も変えていません。${COMMAND_NAME} show ${number} で今の入力待ちの内容を読んでください。`;
    case "work_changed":
      return `何も変えていません。続けるときは ${COMMAND_NAME} continue ${number}、破棄するときは ${COMMAND_NAME} cancel ${number} を実行してください。`;
    case "not_completable":
      return `今の状態: ${STATUS_LABELS[status]}`;
  }
}

/** 手つかずで止まった入力待ちのタスクを、変更不要で完了にするコマンド。 */
export const completeNoChangeCommand: CommandSpec = {
  name: "complete-no-change",
  group: "状態を変える",
  summary: "入力待ちのタスクを変更不要で完了にする",
  positionals: [{ name: "タスク", candidates: "awaiting-input-item" }],
  options: {
    "keep-issue": {
      type: "boolean",
      description: "元の Issue を閉じない（既定は元が Issue なら閉じる）",
    },
  },
  examples: [
    [
      `${COMMAND_NAME} complete-no-change 16`,
      "エージェントがすでに解消済みと結論して止まったタスクを完了にする",
    ],
    [
      `${COMMAND_NAME} complete-no-change 16 --keep-issue`,
      "元の Issue は開いたままにする",
    ],
  ],
  run,
};
