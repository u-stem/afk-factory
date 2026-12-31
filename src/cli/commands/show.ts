import type { WorkItemDetail } from "@/cli/client";
import { type CommandSpec, type ParsedArgs, takeOne } from "@/cli/command";
import { itemNotFound, JSON_OPTION } from "@/cli/commands/shared";
import { type Context, printJson, println } from "@/cli/context";
import { withoutReviewText } from "@/cli/lib/review-text";
import { toSafe } from "@/cli/lib/safe";
import { sandboxLines } from "@/cli/render/sandbox";
import { renderDetail } from "@/cli/render/show";
import { createItemResolver } from "@/cli/resolve";
import { screenUrl } from "@/cli/screen-url";
import { COMMAND_NAME } from "@/shared/app-name";

// 実行の VM が残りうる状態。ほかの状態では、片付けが消している。
const USES_SANDBOX: ReadonlySet<WorkItemDetail["status"]> = new Set([
  "running",
  "paused",
  "awaiting_input",
]);

async function run(args: ParsedArgs, context: Context): Promise<void> {
  const ref = takeOne(showCommand, args.positionals);
  const item = await createItemResolver(context.api).resolve(ref);
  const [detail, runs, products] = await Promise.all([
    context.api.getWorkItem(item.id),
    context.api.listRuns(item.id),
    context.api.listProducts(),
  ]);
  if (detail === undefined || runs === undefined) {
    throw itemNotFound();
  }
  // レビューの結果と、その指摘に修正の実行が書いた文は、エージェントが書いた文である。端末に出すときと、頼まれたときだけ出す。
  // シェルを使えるエージェントが `afktory show` を打っても、その文が、出力に混ざらないようにするため。
  const showReview = context.io.outIsTty || args.values.result === true;
  if (context.json) {
    const shown = { item: detail, runs };
    const visible = showReview ? shown : withoutReviewText(shown);
    return printJson(context, {
      ...visible,
      // 操作の録画と、画面の撮影の記録は、画面だけに出す(docs/development/entries.md)。
      // `undefined` の項目は、JSON に出ない。
      runs: visible.runs.map((run) => ({
        ...run,
        recording: undefined,
        screenshots: undefined,
      })),
      // 何かを外したときだけ、外したことを伝える。
      ...(showReview || Bun.deepEquals(shown, visible, true)
        ? {}
        : { reviewResultWithheld: true }),
    });
  }
  // PR のレビューのタスクを持つタスクは、そのレビューの最新の結果を、「PR のレビュー」の節に出す。
  // レビューのタスクが消えていれば(404)、節を出さない。ほかの理由で読めなければ、そのことを節に書く。
  // 付け足した節のために、タスクの説明と実行の履歴まで読めなくならないようにするため。
  const reviewRuns =
    detail.review === null
      ? undefined
      : await context.api.listRuns(detail.review.id).then(
          (found) => (found === undefined ? undefined : toSafe(found)),
          () => "unreadable" as const,
        );
  const lines = renderDetail(
    toSafe(detail),
    toSafe(runs),
    toSafe(products),
    context,
    screenUrl(context.baseUrl, detail.id),
    showReview,
    reviewRuns,
  );
  for (const line of lines) println(context, line);
  if (!USES_SANDBOX.has(detail.status)) return;
  // 付け足した節のために、読めたものまで出せなくならないようにする。答えは遅いことがあるので、ほかの節を出した後に読む。
  const sandbox = await context.api
    .getRunSandbox(detail.id)
    .catch(() => undefined);
  if (sandbox == null) return;
  for (const line of ["", ...sandboxLines(toSafe(sandbox), context)]) {
    println(context, line);
  }
}

export const showCommand: CommandSpec = {
  name: "show",
  group: "見る",
  summary: "タスクの説明と実行の履歴",
  positionals: [{ name: "タスク", candidates: "item" }],
  options: {
    json: JSON_OPTION,
    result: {
      type: "boolean",
      description: "レビューの結果を端末でなくても表示する",
    },
  },
  examples: [
    [`${COMMAND_NAME} show 16`, "番号で指す"],
    [
      `${COMMAND_NAME} show 16 --result | less`,
      "レビューの結果を端末でなくても表示する",
    ],
    [`${COMMAND_NAME} show 01a24f38`, "ID の先頭で指す"],
  ],
  run,
};
