import {
  type CommandSpec,
  type ParsedArgs,
  takeOne,
  takePositionals,
} from "@/cli/command";
import { applyAll, type Outcome } from "@/cli/commands/batch";
import {
  fieldErrorsFailure,
  itemNotFound,
  readContent,
} from "@/cli/commands/shared";
import { advise, type Context, printSuccess } from "@/cli/context";
import { failure, usageError } from "@/cli/errors";
import { toSafe } from "@/cli/lib/safe";
import { createItemResolver, nameOf, resolveItems } from "@/cli/resolve";
import {
  requestConflictText,
  resolutionConflictText,
} from "@/shared/action-conflict-text";
import { COMMAND_NAME } from "@/shared/app-name";
import { STATUS_LABELS } from "@/shared/work-item-labels";

// 取り下げられないときの文。
const WITHDRAW_REFUSED = "取り下げられる修正依頼がありません。";

async function runRequest(args: ParsedArgs, context: Context): Promise<void> {
  const ref = takeOne(requestChangesCommand, args.positionals);
  const content = await readContent(args, context);
  if (content === undefined) {
    throw usageError(
      "修正か質問の内容を渡してください。",
      "--content か --content-file で渡します。",
    );
  }
  const item = await createItemResolver(context.api).resolve(ref);
  const result = await context.api.requestChanges(item.id, content);
  switch (result.kind) {
    case "not_found":
      throw itemNotFound();
    case "invalid":
      throw fieldErrorsFailure(toSafe(result.errors));
    case "conflict":
      throw failure(
        requestConflictText(result.reason),
        `今の状態: ${STATUS_LABELS[item.status]}`,
      );
    case "ok":
      printSuccess(context, `${nameOf(item)}に修正を依頼しました。`);
      advise(
        context,
        // 始まる時期は言わない。枠が空いていても、更新や利用の上限などで始まらないことがあり、ここではそれを読まないため。
        `始まるまでの様子を見るには: ${COMMAND_NAME} show ${item.number}。取り下げるには: ${COMMAND_NAME} withdraw-change-request ${item.number}`,
      );
  }
}

/** PR の確認待ちのタスクに、修正を依頼するコマンド。 */
export const requestChangesCommand: CommandSpec = {
  name: "request-changes",
  group: "状態を変える",
  summary: "確認待ちの PR の修正や質問を依頼する",
  positionals: [{ name: "タスク", candidates: "in-review-item" }],
  options: {
    content: {
      type: "string",
      value: "文",
      description: "直してほしいことか質問。- で始まる文は = で指定する",
    },
    "content-file": {
      type: "string",
      value: "パス",
      description: "依頼を読むファイル。- なら標準入力から読む",
      candidates: "file",
    },
  },
  examples: [
    [
      `${COMMAND_NAME} request-changes 16 --content "ヘルパーの名前を findPosts に直す"`,
      "同じ PR への修正を依頼する",
    ],
    [
      `${COMMAND_NAME} request-changes 16 --content-file review.md`,
      "長い依頼をファイルから渡す",
    ],
  ],
  run: runRequest,
};

async function runWithdraw(args: ParsedArgs, context: Context): Promise<void> {
  const items = await resolveItems(
    createItemResolver(context.api),
    takePositionals(withdrawChangeRequestCommand, args.positionals),
  );
  const named = items.length > 1;
  await applyAll(context, items, async (item): Promise<Outcome> => {
    const label = nameOf(item);
    const result = await context.api.withdrawChangeRequest(item.id);
    if (result.kind === "not_found") {
      return { kind: "rejected", label, error: itemNotFound(named) };
    }
    if (result.kind === "conflict") {
      return {
        kind: "rejected",
        label,
        error: failure(
          WITHDRAW_REFUSED,
          "実行を始めた依頼は取り下げられません。",
        ),
      };
    }
    return { kind: "done", line: `${label}の修正依頼を取り下げました。` };
  });
}

/** 実行を始めていない修正依頼を、取り下げるコマンド。 */
export const withdrawChangeRequestCommand: CommandSpec = {
  name: "withdraw-change-request",
  group: "状態を変える",
  summary: "実行を始めていない修正依頼を取り下げる",
  positionals: [{ name: "タスク", many: true, candidates: "in-review-item" }],
  options: {},
  examples: [
    [
      `${COMMAND_NAME} withdraw-change-request 16`,
      "並んでいる依頼を取り下げる",
    ],
  ],
  run: runWithdraw,
};

async function runResolveConflict(
  args: ParsedArgs,
  context: Context,
): Promise<void> {
  const ref = takeOne(resolveConflictCommand, args.positionals);
  const item = await createItemResolver(context.api).resolve(ref);
  const result = await context.api.resolveConflict(item.id);
  switch (result.kind) {
    case "not_found":
      throw itemNotFound();
    case "conflict":
      throw failure(
        resolutionConflictText(result.reason),
        `今の状態: ${STATUS_LABELS[item.status]}`,
      );
    case "ok":
      printSuccess(context, `${nameOf(item)}の衝突の解消を依頼しました。`);
      advise(
        context,
        `始まると既定のブランチを取り込んで解消します。取り下げるには: ${COMMAND_NAME} withdraw-change-request ${item.number}`,
      );
  }
}

/** PR が既定のブランチと衝突しているタスクに、衝突の解消を頼むコマンド。 */
export const resolveConflictCommand: CommandSpec = {
  name: "resolve-conflict",
  group: "状態を変える",
  summary: "確認待ちの PR の衝突の解消を依頼する",
  positionals: [{ name: "タスク", candidates: "in-review-item" }],
  options: {},
  examples: [
    [
      `${COMMAND_NAME} resolve-conflict 16`,
      "既定のブランチを取り込んで衝突を解消し、PR に push するよう依頼する",
    ],
  ],
  run: runResolveConflict,
};
