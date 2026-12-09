import {
  type CommandSpec,
  type ParsedArgs,
  stringOption,
  takeOne,
} from "@/cli/command";
import { itemNotFound } from "@/cli/commands/shared";
import { type Context, println } from "@/cli/context";
import { failure, usageError } from "@/cli/errors";
import { excerpt } from "@/cli/lib/text";
import { createItemResolver, nameOf } from "@/cli/resolve";
import { CONFIRM_CONFLICT_TEXTS } from "@/shared/action-conflict-text";
import { STATUS_LABELS } from "@/shared/work-item-labels";

// `--run` の値を、実行の回(何回目か)として読む。正の整数だけを受ける。
function parseAttempt(text: string): number {
  const number = Number(text);
  if (!/^\d+$/.test(text) || !Number.isSafeInteger(number) || number < 1) {
    throw usageError(
      `実行の回は、1 以上の整数にしてください: ${excerpt(text)}`,
      "回は、afkctl show <項目> の「実行」の表にあります。",
    );
  }
  return number;
}

async function run(args: ParsedArgs, context: Context): Promise<void> {
  const ref = takeOne(confirmCommand, args.positionals);
  const attemptText = stringOption(args, "run");
  if (attemptText === undefined) {
    throw usageError(
      "確かめた結果の回を渡してください。",
      `--run で渡します。結果と回は、afkctl show ${ref} にあります。`,
    );
  }
  const attempt = parseAttempt(attemptText);
  const item = await createItemResolver(context.api).resolve(ref);
  const runs = await context.api.listRuns(item.id);
  if (runs === undefined) throw itemNotFound();
  // 回から実行の ID を引く。ID は、サーバーが、最新の実行と突き合わせる。やり直した後の古い回は、ここで断られる。
  const seen = runs.find((candidate) => candidate.attempt === attempt);
  if (seen === undefined) {
    throw usageError(
      `${attempt} 回目の実行はありません。`,
      `回は、afkctl show ${ref} の「実行」の表にあります。`,
    );
  }
  const result = await context.api.confirm(item.id, seen.id);
  switch (result.kind) {
    case "not_found":
      throw itemNotFound();
    case "conflict":
      throw failure(
        CONFIRM_CONFLICT_TEXTS[result.reason],
        result.reason === "run_changed"
          ? `何も変えていません。afkctl show ${item.number} で、今の結果を読んでください。`
          : `今の状態: ${STATUS_LABELS[item.status]}`,
      );
    case "ok":
      println(context, `${nameOf(item)}を完了にしました。`);
  }
}

/** 結果確認待ちの調査を、人が結果を読んで完了にするコマンド。 */
export const confirmCommand: CommandSpec = {
  name: "confirm",
  group: "状態を変える",
  summary: "結果確認待ちの調査を、結果を読んで完了にする",
  positionals: [{ name: "項目", candidates: "item" }],
  options: {
    // 補完は出さない。回は、完了にすると決めた結果を、打つ人が確かめて書くためのもの。サーバーが埋めると、確かめにならない。
    run: {
      type: "string",
      value: "回",
      numeric: true,
      description: "確かめた結果の回（必須。afkctl show の「実行」の表）",
    },
  },
  examples: [
    ["afkctl confirm 16 --run 1", "1 回目の結果を読んだので、完了にする"],
  ],
  run,
};
