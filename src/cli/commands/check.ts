import { DEFAULT_TIMEOUTS } from "@/cli/client";
import {
  type CommandSpec,
  type ParsedArgs,
  stringOption,
  takeOne,
} from "@/cli/command";
import {
  chooseProduct,
  fieldErrorsFailure,
  ITEM_FIELD_OPTIONS,
  JSON_OPTION,
  kindOption,
  readDescription,
} from "@/cli/commands/shared";
import {
  advise,
  type Context,
  printJson,
  println,
  printSuccess,
} from "@/cli/context";
import { failure, ReportedFailure } from "@/cli/errors";
import { toSafe } from "@/cli/lib/safe";
import { withMark } from "@/cli/lib/style";
import { toOneLine } from "@/cli/lib/text";
import { COMMAND_NAME } from "@/shared/app-name";
import {
  READINESS_AGENT_NOTES,
  readinessItemText,
} from "@/shared/readiness-text";

// 答えを待つ時間。エージェントは、サーバーの時間の上限(`READINESS_LIMITS.timeoutMs`)で止まるので、起動と後始末の分を足した長さにする。
const CHECK_TIMEOUT_MS = 2 * 60_000;

async function run(args: ParsedArgs, context: Context): Promise<void> {
  const title = takeOne(checkCommand, args.positionals);
  const kind = kindOption(args);
  const description = await readDescription(args, context);
  const { product, implied } = await chooseProduct(args, context);

  // エージェントの答えを待つ間は、1行を回す。結果は、その行を消してから書く。
  // `--json` は、結果を標準出力に JSON だけで出すので、段階の行は付けない。
  const waiting = context.json
    ? undefined
    : context.screen.step("足りないものを確認しています");
  const result = await context.api
    .checkWorkItemReadiness({
      title,
      kind,
      description: description ?? "",
      productId: product?.id ?? null,
      repository: stringOption(args, "repo") ?? null,
    })
    .finally(() => waiting?.clear());
  if (result.kind === "invalid") {
    throw fieldErrorsFailure(toSafe(result.errors));
  }
  if (result.kind === "busy") {
    throw failure(
      "ほかの確認が実行中です。",
      "確認は1つずつ実行されます。終わるまで待ってもう一度試してください。",
    );
  }

  const readiness = toSafe(result.readiness);
  if (context.json) {
    // `--json` は、足りないものがあるときも書く。終了コードが 1 でも、スクリプトが中身を読めるようにする。
    printJson(context, result.readiness);
  } else {
    if (implied && product !== undefined) {
      // 頼んでいないのに選んだことは、結果ではなく、確かめるための知らせなので、標準エラーに書く。
      advise(
        context,
        `プロダクト: ${toOneLine(product.name)}（プロダクトが1つだけなので選びました）`,
      );
    }
    if (readiness.ready) {
      printSuccess(context, "足りないものはありません。");
    } else {
      println(
        context,
        readiness.items.length === 0
          ? "ファクトリーが決められる足りないものは見つかりませんでした。"
          : "足りないものがあります。",
      );
      const { style } = context;
      // 端末では、手が要ることを `!` で示す。端末でないときは、行頭の `- ` で項目を区切る。
      for (const item of readiness.items) {
        const text = toOneLine(readinessItemText(item));
        println(
          context,
          style.marked ? withMark(style, "attention", text) : `- ${text}`,
        );
      }
      const note = READINESS_AGENT_NOTES[readiness.agent];
      if (note !== null) {
        println(context, withMark(style, "attention", `${note}。`));
      }
    }
  }
  // 足りないものがあるときと、エージェントが判断を返さなかったときは、終了コード 1 にする。答えは書いたので、失敗の文は足さない。
  // 終了コード 0 は、足りないものがなく、エージェントが判断を返したときだけである。
  if (!readiness.ready) throw new ReportedFailure();
}

export const checkCommand: CommandSpec = {
  name: "check",
  group: "追加・編集",
  summary: "追加する前に足りないものを確認する",
  timeouts: { ...DEFAULT_TIMEOUTS, slow: CHECK_TIMEOUT_MS },
  positionals: [{ name: "タイトル", joined: true }],
  options: { ...ITEM_FIELD_OPTIONS, json: JSON_OPTION },
  examples: [
    [
      `${COMMAND_NAME} check ログインのエラーを直す --kind bug`,
      "追加する前に足りないものを確認する",
    ],
    [
      `${COMMAND_NAME} check 仕様を実装する --description-file spec.md`,
      "説明をファイルから読んで確認する",
    ],
    [
      `${COMMAND_NAME} check 在庫の表示を直す && ${COMMAND_NAME} add 在庫の表示を直す`,
      "足りないものがなければ追加する",
    ],
  ],
  run,
};
