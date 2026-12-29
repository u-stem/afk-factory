import { describe, expect, test } from "bun:test";

import type { WorkFilter } from "@/server/domain/work-filter";
import {
  FILTER_TEXT_MAX_LENGTH,
  FILTER_VALUES_MAX,
} from "@/server/presentation/request-limits";
import { workFilterText } from "@/server/presentation/schemas/work-filter";

const PRODUCT_ID = "01a2b0f0-b18c-73db-b95b-4a817adcf8c1";

function read(filter: unknown) {
  return workFilterText.safeParse(JSON.stringify(filter));
}

describe("workFilterText", () => {
  test("reads every condition as it was sent", () => {
    const filter: WorkFilter = [
      { field: "kind", values: ["bug", "chore"] },
      { field: "product", values: [PRODUCT_ID, null], not: true },
      { field: "status", values: ["todo"] },
      { field: "source", values: ["github_issue"] },
      { field: "caution", values: ["present", "none"] },
      { field: "documents", values: ["design"] },
      { field: "repository", values: ["acme/shop"] },
      { field: "finished", within: 7 },
      { field: "created", since: "2026-12-01", until: "2026-12-01" },
      { field: "title", text: "login" },
      { field: "cost", min: 1, max: 1 },
      { field: "failed", is: true },
    ];

    const parsed: WorkFilter = workFilterText.parse(JSON.stringify(filter));

    expect(parsed).toEqual(filter);
  });

  test("keeps everything when there is no filter", () => {
    expect(workFilterText.parse(undefined)).toEqual([]);
  });

  test.each([
    ["not a list", { field: "failed", is: true }],
    ["an unknown name", [{ field: "color", values: ["red"] }]],
    ["an unknown value", [{ field: "kind", values: ["epic"] }]],
    ["an unknown key", [{ field: "failed", is: true, not: true }]],
    ["no value", [{ field: "kind", values: [] }]],
    [
      "too many values",
      [
        {
          field: "repository",
          values: Array.from({ length: FILTER_VALUES_MAX + 1 }, () => "a/b"),
        },
      ],
    ],
    [
      "the same name twice",
      [
        { field: "failed", is: true },
        { field: "failed", is: false },
      ],
    ],
    ["blank words", [{ field: "title", text: "　 " }]],
    ["no day", [{ field: "finished" }]],
    ["no days", [{ field: "finished", within: 0 }]],
    [
      "both ways to give days",
      [{ field: "finished", within: 7, since: "2026-12-01" }],
    ],
    [
      "both ways to give days, with the last day",
      [{ field: "finished", within: 7, until: "2026-12-01" }],
    ],
    [
      "a day that is not in the calendar",
      [{ field: "created", since: "2026-02-30" }],
    ],
    [
      "days in the wrong order",
      [{ field: "created", since: "2026-12-02", until: "2026-12-01" }],
    ],
    ["no cost", [{ field: "cost" }]],
    ["a negative cost", [{ field: "cost", min: -1 }]],
    ["costs in the wrong order", [{ field: "cost", min: 2, max: 1 }]],
  ])("refuses %s", (_name, filter) => {
    expect(read(filter).success).toBe(false);
  });

  test("refuses what is not JSON", () => {
    expect(workFilterText.safeParse("[").success).toBe(false);
  });

  test("refuses a text that is too long for an address", () => {
    expect(
      workFilterText.safeParse(`[${" ".repeat(FILTER_TEXT_MAX_LENGTH)}]`)
        .success,
    ).toBe(false);
  });
});
