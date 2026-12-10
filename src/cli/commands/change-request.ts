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
import { advise, type Context, println } from "@/cli/context";
import { failure, usageError } from "@/cli/errors";
import { toSafe } from "@/cli/lib/safe";
import { createItemResolver, nameOf, resolveItems } from "@/cli/resolve";
import type { ConflictReason } from "@/server/presentation/conflict-reasons";
import { resolutionConflictText } from "@/shared/action-conflict-text";
import { STATUS_LABELS } from "@/shared/work-item-labels";

// 今の状態では修正依頼を受けられないときの文。サーバーが返す理由の名前から選ぶ。
// ここにない理由(古いサーバーなど)は、`REQUEST_REFUSED` にする。
const REQUEST_REFUSED = "この項目は今、修正を依頼できません。";
const REQUEST_CONFLICTS: Readonly<Partial<Record<ConflictReason, string>>> = {
  not_change_requestable: REQUEST_REFUSED,
  setup_not_change_requestable: "初期設定の項目には、修正を依頼できません。",
  change_request_full:
    "並んでいる依頼は、中身の上限に達しています。実行が始まった後に、もう一度依頼してください。",
};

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
        REQUEST_CONFLICTS[result.reason] ?? REQUEST_REFUSED,
        `今の状態: ${STATUS_LABELS[item.status]}`,
      );
    case "ok":
      println(context, `${nameOf(item)}に修正を依頼しました。`);
      advise(
        context,
        `実行の枠が空くと、修正を始めます。取り下げるには: afkctl withdraw-change-request ${item.number}`,
      );
  }
}

/** PR の確認待ちの項目に、修正を依頼するコマンド。 */
export const requestChangesCommand: CommandSpec = {
  name: "request-changes",
  group: "状態を変える",
  summary: "確認待ちの PR の修正や、質問を依頼する",
  positionals: [{ name: "項目", candidates: "in-review-item" }],
  options: {
    content: {
      type: "string",
      value: "文",
      description: "直してほしいことか、質問。- で始まる文は = でつなぐ",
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
      'afkctl request-changes 16 --content "ヘルパーの名前を findPosts に直す"',
      "枠が空いたら、同じ PR に直しを足す",
    ],
    [
      "afkctl request-changes 16 --content-file review.md",
      "長い依頼を、ファイルから渡す",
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
          "実行を始めた依頼は、取り下げられません。",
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
  summary: "実行を始めていない修正依頼を、取り下げる",
  positionals: [{ name: "項目", many: true, candidates: "in-review-item" }],
  options: {},
  examples: [
    ["afkctl withdraw-change-request 16", "並んでいる依頼を、取り下げる"],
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
      println(context, `${nameOf(item)}の、衝突の解消を頼みました。`);
      advise(
        context,
        `実行の枠が空くと、既定のブランチを取り込んで解消します。取り下げるには: afkctl withdraw-change-request ${item.number}`,
      );
  }
}

/** PR が既定のブランチと衝突している項目に、衝突の解消を頼むコマンド。 */
export const resolveConflictCommand: CommandSpec = {
  name: "resolve-conflict",
  group: "状態を変える",
  summary: "確認待ちの PR の、既定のブランチとの衝突の解消を頼む",
  positionals: [{ name: "項目", candidates: "in-review-item" }],
  options: {},
  examples: [
    [
      "afkctl resolve-conflict 16",
      "枠が空いたら、既定のブランチを取り込んで衝突を解消し、PR に push する",
    ],
  ],
  run: runResolveConflict,
};
