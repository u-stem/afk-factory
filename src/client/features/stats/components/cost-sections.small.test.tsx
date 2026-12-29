import { describe, expect, test } from "bun:test";

import { renderToStaticMarkup } from "react-dom/server";

import { REST_FILL } from "@/client/features/stats/components/chart-fills";
import { CostSections } from "@/client/features/stats/components/cost-sections";
import {
  emptyMetrics,
  metrics,
  modelCallMetrics,
  prePrReviewMetrics,
} from "@/client/features/stats/lib/metrics.test-support";
import type { Metrics } from "@/shared/api-types";

function render(source: Metrics = metrics()): string {
  return renderToStaticMarkup(<CostSections metrics={source} />);
}

function textOf(source: Metrics): string {
  return render(source).replaceAll(/<[^>]*>/g, "");
}

describe("CostSections", () => {
  test("puts the three questions in order", () => {
    expect(
      [...render().matchAll(/<h2[^>]*>([^<]*)<\/h2>/g)].map((one) => one[1]),
    ).toEqual(["何に使ったか", "どのモデルに使ったか", "レビュー1回の費用"]);
  });

  test("puts the share after the amount, small", () => {
    expect(render()).toMatch(/\$12\.00<span class="[^"]*text-xs[^"]*">56%</);
  });

  test("tells where the reviews before the pull request went only when there were some", () => {
    const reviewed = metrics({
      prePrReviews: prePrReviewMetrics({
        outcomeCounts: { reviewed: 1, failed: 0, skipped: 0 },
      }),
    });
    const note = "PR 前のレビューを含みます。";
    expect([
      textOf(reviewed).includes(note),
      textOf(metrics()).includes(note),
    ]).toEqual([true, false]);
  });

  test("puts the count of the launches with records under the models", () => {
    const missing = metrics({
      modelCalls: modelCallMetrics({
        launches: 10,
        launchesWithRecords: 5,
        models: [
          { model: "claude-opus-4-8", requests: 1, failures: 0, costUsd: 1 },
        ],
      }),
    });
    expect(textOf(missing)).toContain("記録が届いた起動 5 / 10");
  });

  test("says why there is no model instead of an empty box", () => {
    expect(textOf(emptyMetrics())).toContain("この期間に、起動はありません。");
  });

  test("fills the bar of the calls without a model name with grey", () => {
    const unnamed = metrics({
      modelCalls: modelCallMetrics({
        models: [{ model: null, requests: 1, failures: 0, costUsd: 1 }],
      }),
    });
    expect(render(unnamed)).toContain(REST_FILL);
  });

  test("escapes a model name that looks like markup", () => {
    const odd = metrics({
      modelCalls: modelCallMetrics({
        models: [{ model: "<b>x</b>", requests: 1, failures: 0, costUsd: 1 }],
      }),
    });
    expect(render(odd)).toContain("&lt;b&gt;x&lt;/b&gt;");
  });
});
