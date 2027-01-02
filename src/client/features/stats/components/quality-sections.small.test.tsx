import { describe, expect, test } from "bun:test";

import { renderToStaticMarkup } from "react-dom/server";

import { QualitySections } from "@/client/features/stats/components/quality-sections";
import {
  metrics,
  pullRequestGroup,
} from "@/client/features/stats/lib/metrics.test-support";
import type { Metrics } from "@/shared/api-types";

function render(
  source: Metrics = metrics(),
  auditTotal = 3,
  auditsEnabled = true,
): string {
  return renderToStaticMarkup(
    <QualitySections
      metrics={source}
      audits={{ total: auditTotal, clean: 0, found: auditTotal, unreadable: 0 }}
      auditsEnabled={auditsEnabled}
      split="size"
      onChooseSplit={() => {}}
      proposalsLink={<a href="/proposals">監査の提案を見る</a>}
    />,
  );
}

describe("QualitySections", () => {
  test("puts the four questions in order", () => {
    expect(
      [...render().matchAll(/<h2[^>]*>([^<]*)<\/h2>/g)].map((one) => one[1]),
    ).toEqual([
      "どんな変更で問題が出たか",
      "レビューが見つけたもの",
      "指摘のその後",
      "見逃し",
    ]);
  });

  test("leads from what was missed to the proposals of the audits", () => {
    expect(render()).toMatch(/見逃し<\/h2><a href="\/proposals">/);
  });

  test("splits the changes by their size at first", () => {
    expect(render()).toMatch(
      /role="radio" aria-checked="true"[^>]*>.*?変更の大きさ/,
    );
  });

  test("says how many merges the table of the changes leaves out", () => {
    const base = metrics().byChange;
    const source = metrics({
      byChange: {
        ...base,
        pullRequests: {
          ...base.pullRequests,
          bySize: {
            ...base.pullRequests.bySize,
            unrecorded: pullRequestGroup({ mergedCount: 4 }),
          },
        },
      },
    });

    expect(render(source).replaceAll(/<[^>]*>/g, "")).toContain(
      "変更の記録がない PR 4件は、この表に含みません。",
    );
  });

  test("says why there is no audit in the period", () => {
    expect(render(metrics(), 0, false).replaceAll(/<[^>]*>/g, "")).toContain(
      "マージした PR の監査が無効になっています。",
    );
  });

  test("makes room for the bar only in a row that has one", () => {
    // 指摘のあった監査が、10件中10件のときだけ、見逃しの行が棒を持つ。
    expect(
      [3, 10].map((total) => render(metrics(), total).match(/pb-6/g)?.length),
    ).toEqual([undefined, 1]);
  });

  test("says nothing under the tables when there is nothing to explain", () => {
    expect(render()).not.toContain("<p ");
  });
});
