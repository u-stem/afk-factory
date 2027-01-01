import { type CommandSpec, type ParsedArgs, takeOne } from "@/cli/command";
import {
  fieldErrorsFailure,
  inputReceivedHint,
  itemNotFound,
  readNote,
} from "@/cli/commands/shared";
import { advise, type Context, printSuccess } from "@/cli/context";
import { failure } from "@/cli/errors";
import { toSafe } from "@/cli/lib/safe";
import { createItemResolver, nameOf } from "@/cli/resolve";
import {
  CONTINUE_CONFLICT_TEXTS,
  type ContinueConflict,
} from "@/shared/action-conflict-text";
import type { WorkItemDetail } from "@/shared/api-types";
import { COMMAND_NAME } from "@/shared/app-name";
import { STATUS_LABELS } from "@/shared/work-item-labels";

// 断られたときに、理由の下に添える1行。
function conflictHint(
  reason: ContinueConflict,
  { number, status }: Pick<WorkItemDetail, "number" | "status">,
): string {
  switch (reason) {
    case "input_request_changed":
      return `何も変えていません。${COMMAND_NAME} show ${number} で今の入力待ちの内容を読んでください。`;
    case "worktree_missing":
      return `やり直すには: ${COMMAND_NAME} retry ${number}`;
    case "not_continuable":
      return `今の状態: ${STATUS_LABELS[status]}`;
  }
}

async function run(args: ParsedArgs, context: Context): Promise<void> {
  const ref = takeOne(continueCommand, args.positionals);
  // 補足は、サーバーを呼ぶ前に読む。読めなければ、何も送らずに終える。
  const note = (await readNote(args, context)) ?? "";
  const item = await createItemResolver(context.api).resolve(ref);
  const detail = await context.api.getWorkItem(item.id);
  if (detail === undefined) throw itemNotFound();
  // 詳細が見せた止まりを送る。サーバーが、今の止まりと突き合わせる。
  const request = detail.inputRequest;
  if (request === null) {
    throw failure(
      CONTINUE_CONFLICT_TEXTS.not_continuable,
      `今の状態: ${STATUS_LABELS[detail.status]}`,
    );
  }
  if (request.state === "queued") {
    throw failure(
      CONTINUE_CONFLICT_TEXTS.not_continuable,
      inputReceivedHint(detail),
    );
  }
  const result = await context.api.continueWorkItem(item.id, request.id, note);
  switch (result.kind) {
    case "not_found":
      throw itemNotFound();
    case "invalid":
      throw fieldErrorsFailure(toSafe(result.errors));
    case "conflict":
      throw failure(
        CONTINUE_CONFLICT_TEXTS[result.reason],
        conflictHint(result.reason, detail),
      );
    case "ok":
      printSuccess(
        context,
        note.trim() === ""
          ? `${nameOf(item)}を補足なしで続けます。`
          : `${nameOf(item)}に補足を渡しました。`,
      );
      advise(
        context,
        // 始まる時期は言わない。枠が空いていても、更新や利用の上限などで始まらないことがあり、渡した後の詳細は読まないため。
        `始まるまでの様子を見るには: ${COMMAND_NAME} show ${item.number}`,
      );
  }
}

/** 入力待ちのタスクに、補足を渡して続けるコマンド。 */
export const continueCommand: CommandSpec = {
  name: "continue",
  group: "状態を変える",
  summary: "入力待ちのタスクに補足を渡して続ける",
  positionals: [{ name: "タスク", candidates: "awaiting-input-item" }],
  options: {
    note: {
      type: "string",
      value: "文",
      description: "エージェントに渡す補足。- で始まる文は = で指定する",
    },
    "note-file": {
      type: "string",
      value: "パス",
      description: "補足を読むファイル。- なら標準入力から読む",
      candidates: "file",
    },
  },
  examples: [
    [
      `${COMMAND_NAME} continue 16 --note "検証は npm run test:ci で実行する"`,
      "補足を渡して枠が空いたら続きを始める",
    ],
    [`${COMMAND_NAME} continue 16`, "補足なしで続ける"],
  ],
  run,
};
