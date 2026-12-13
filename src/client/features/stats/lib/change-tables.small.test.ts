import { describe, expect, test } from "bun:test";

import {
  type ChangeTable,
  changeTables,
} from "@/client/features/stats/lib/change-tables";
import {
  emptyMetrics,
  metrics,
  pullRequestGroup,
  reviewGroup,
} from "@/client/features/stats/lib/metrics.test-support";
import type { Metrics } from "@/shared/api-types";

// 見本の `byChange` の一部だけを替えた数字。
function withChanges(change: {
  readonly pullRequests?: Partial<Metrics["byChange"]["pullRequests"]>;
  readonly reviews?: Partial<Metrics["byChange"]["reviews"]>;
}): Metrics {
  const base = metrics().byChange;
  return metrics({
    byChange: {
      pullRequests: { ...base.pullRequests, ...change.pullRequests },
      reviews: { ...base.reviews, ...change.reviews },
    },
  });
}

function table(source: Metrics, id: ChangeTable["id"]): ChangeTable {
  const found = changeTables(source).find((item) => item.id === id);
  if (found === undefined) throw new Error(`No table: ${id}`);
  return found;
}

const SIZES_WITH_PULL_REQUESTS = {
  under_50: pullRequestGroup({
    pullRequestCount: 7,
    mergedCount: 6,
    mergedUntouched: { numerator: 4, denominator: 6 },
    revertedMerges: { numerator: 0, denominator: 6 },
    laterDefects: { numerator: 1, denominator: 3 },
  }),
  "50_to_199": pullRequestGroup(),
  "200_to_499": pullRequestGroup(),
  "500_or_more": pullRequestGroup(),
  unrecorded: pullRequestGroup({ pullRequestCount: 2, mergedCount: 2 }),
};

describe("changeTables", () => {
  test("lists the tables in the order of the pull request sizes, the flags and the review sizes", () => {
    expect(changeTables(metrics()).map((item) => item.id)).toEqual([
      "pullRequestSize",
      "pullRequestFlag",
      "reviewSize",
    ]);
  });

  test("titles the tables as afkctl does", () => {
    expect(changeTables(metrics()).map((item) => item.title)).toEqual([
      "変更の大きさ（PR）",
      "変更の印（PR）",
      "変更の大きさ（レビュー）",
    ]);
  });
});

describe("the label column", () => {
  test("is short in the size tables, whose names are short", () => {
    expect(
      changeTables(metrics())
        .filter((item) => item.id !== "pullRequestFlag")
        .map((item) => item.labelWidth),
    ).toEqual(["short", "short"]);
  });

  test("is long in the flag table, which can name a kind", () => {
    expect(table(metrics(), "pullRequestFlag").labelWidth).toBe("long");
  });
});

describe("the cells of a row", () => {
  test("are in the order of the columns, each with the id of its column", () => {
    expect(
      changeTables(metrics()).every((item) =>
        item.rows.every(
          (row) =>
            row.cells.map((cell) => cell.id).join() ===
            item.columns.map((column) => column.id).join(),
        ),
      ),
    ).toBe(true);
  });
});

describe("the widths of the columns", () => {
  test("are the same in the two tables of the pull requests, so the columns line up", () => {
    expect(
      table(metrics(), "pullRequestSize").columns.map((column) => column.width),
    ).toEqual(
      table(metrics(), "pullRequestFlag").columns.map((column) => column.width),
    );
  });
});

describe("the pull request size table", () => {
  test("names the columns", () => {
    expect(
      table(metrics(), "pullRequestSize").columns.map((column) => column.label),
    ).toEqual([
      "PR",
      "マージ",
      "人の手を入れずにマージ",
      "revert",
      "後からの不具合",
    ]);
  });

  test("keeps every size in order, the unrecorded last, even when empty", () => {
    expect(
      table(emptyMetrics(), "pullRequestSize").rows.map((row) => row.label),
    ).toEqual(["50行未満", "50〜199行", "200〜499行", "500行以上", "記録なし"]);
  });

  test("writes the counts and the ratios of a row by the ratio rule of the screen", () => {
    const source = withChanges({
      pullRequests: {
        bySize: SIZES_WITH_PULL_REQUESTS,
      },
    });
    expect(
      table(source, "pullRequestSize").rows[0]?.cells.map((cell) => cell.text),
    ).toEqual(["7", "6", "67%（4 / 6）", "0%（0 / 6）", "1 / 3"]);
  });

  test("writes a dash for a ratio without a denominator", () => {
    const source = withChanges({
      pullRequests: { bySize: SIZES_WITH_PULL_REQUESTS },
    });
    expect(
      table(source, "pullRequestSize").rows[4]?.cells.map((cell) => cell.text),
    ).toEqual(["2", "2", "—", "—", "—"]);
  });

  test("marks only the unrecorded row", () => {
    expect(
      table(metrics(), "pullRequestSize").rows.map((row) => row.unrecorded),
    ).toEqual([false, false, false, false, true]);
  });
});

describe("the pull request flag table", () => {
  test("names the groups by the flag, with no kind rows when no kind has a pull request", () => {
    expect(
      table(metrics(), "pullRequestFlag").rows.map((row) => row.label),
    ).toEqual(["印あり", "印なし", "記録なし"]);
  });

  test("puts the kinds that have a pull request under the flagged row", () => {
    const base = metrics().byChange.pullRequests;
    const source = withChanges({
      pullRequests: {
        byFlagKind: {
          ...base.byFlagKind,
          dependencies: pullRequestGroup({ pullRequestCount: 3 }),
          ci_files: pullRequestGroup({ pullRequestCount: 1 }),
        },
      },
    });
    expect(
      table(source, "pullRequestFlag").rows.map((row) => row.label),
    ).toEqual(["印あり", "印: 依存", "印: CI", "印なし", "記録なし"]);
  });

  test("skips the kinds without a pull request", () => {
    expect(
      table(metrics(), "pullRequestFlag").rows.some((row) =>
        row.label.startsWith("印: "),
      ),
    ).toBe(false);
  });

  test("gives a kind row the numbers of the kind", () => {
    const base = metrics().byChange.pullRequests;
    const source = withChanges({
      pullRequests: {
        byFlagKind: {
          ...base.byFlagKind,
          migrations: pullRequestGroup({
            pullRequestCount: 5,
            mergedCount: 4,
          }),
        },
      },
    });
    expect(
      table(source, "pullRequestFlag")
        .rows[1]?.cells.slice(0, 2)
        .map((cell) => cell.text),
    ).toEqual(["5", "4"]);
  });

  test("marks only the unrecorded row", () => {
    expect(
      table(metrics(), "pullRequestFlag").rows.map((row) => row.unrecorded),
    ).toEqual([false, false, true]);
  });
});

describe("the review size table", () => {
  test("names the columns", () => {
    expect(
      table(metrics(), "reviewSize").columns.map((column) => column.label),
    ).toEqual([
      "回数",
      "1回あたりの費用",
      "1回あたりの指摘",
      "MUST のあるレビュー",
    ]);
  });

  test("keeps every size in order, the unrecorded last", () => {
    expect(table(metrics(), "reviewSize").rows.map((row) => row.label)).toEqual(
      ["50行未満", "50〜199行", "200〜499行", "500行以上", "記録なし"],
    );
  });

  test("writes the count, the cost, the findings per review and the ratio of the reviews with a must", () => {
    const source = withChanges({
      reviews: {
        bySize: {
          ...metrics().byChange.reviews.bySize,
          "200_to_499": reviewGroup({
            count: 12,
            costUsdPerReview: 1.234,
            findingTotal: 9,
            findingReviewCount: 6,
            withMust: { numerator: 3, denominator: 6 },
          }),
        },
      },
    });
    expect(
      table(source, "reviewSize").rows[2]?.cells.map((cell) => cell.text),
    ).toEqual(["12", "$1.23", "1.5", "50%（3 / 6）"]);
  });

  test("writes a dash for the findings per review when no review can tell", () => {
    expect(
      table(metrics(), "reviewSize").rows[0]?.cells.map((cell) => cell.text),
    ).toEqual(["0", "—", "—", "—"]);
  });
});
