import { type CommandSpec, type ParsedArgs, takeOne } from "@/cli/command";
import { itemNotFound, JSON_OPTION } from "@/cli/commands/shared";
import { type Context, printJson, println } from "@/cli/context";
import { toSafe } from "@/cli/lib/safe";
import { renderDetail } from "@/cli/render/show";
import { createItemResolver } from "@/cli/resolve";
import { screenUrl } from "@/cli/screen-url";
import type { Run } from "@/shared/api-types";

// レビューの結果を、出す前に外す。PR 前のレビューの報告も、エージェントが書いた文なので、同じく外す。結果の語と費用は残す。
function withoutReviewReport(run: Run): Run {
  return {
    ...run,
    reviewReport: null,
    prePrReviews: run.prePrReviews.map((review) => ({
      ...review,
      report: null,
    })),
  };
}

function hasReviewReport(run: Run): boolean {
  return (
    run.reviewReport !== null ||
    run.prePrReviews.some((review) => review.report !== null)
  );
}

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
  // レビューの結果は、エージェントが書いた文を含む。端末に出すときと、頼まれたときだけ出す。
  // シェルを使えるエージェントが `afkctl show` を打っても、結果が、出力に混ざらないようにするため。
  const showReview = context.io.outIsTty || args.values.result === true;
  if (context.json) {
    return printJson(context, {
      item: detail,
      runs: showReview ? runs : runs.map(withoutReviewReport),
      ...(showReview || !runs.some(hasReviewReport)
        ? {}
        : { reviewResultWithheld: true }),
    });
  }
  const lines = renderDetail(
    toSafe(detail),
    toSafe(runs),
    toSafe(products),
    context,
    screenUrl(context.baseUrl, detail.id),
    showReview,
  );
  for (const line of lines) {
    println(context, line);
  }
}

export const showCommand: CommandSpec = {
  name: "show",
  group: "見る",
  summary: "作業項目の説明と実行の履歴",
  positionals: [{ name: "項目", candidates: "item" }],
  options: {
    json: JSON_OPTION,
    result: {
      type: "boolean",
      description: "レビューの結果を端末でなくても出す",
    },
  },
  examples: [
    ["afkctl show 16", "番号で指す"],
    ["afkctl show 16 --result | less", "レビューの結果を端末でなくても出す"],
    ["afkctl show 01a24f38", "ID の先頭で指す"],
  ],
  run,
};
