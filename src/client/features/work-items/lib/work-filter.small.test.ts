import { describe, expect, test } from "bun:test";

import {
  choiceIn,
  defaultFilterOf,
  FILTER_CAUTIONS,
  FILTER_DAYS,
  FILTER_DOCUMENTS,
  FILTER_FLAGS,
  FILTER_KINDS,
  FILTER_SOURCES,
  FILTER_STATUSES,
  filterInUrl,
  finishedFilterOf,
  flagIn,
  isSameFilter,
  readCondition,
  readFilter,
  toggleChoice,
  withChoice,
  withCondition,
  withoutField,
  WORK_ONLY,
  type WorkFilter,
} from "@/client/features/work-items/lib/work-filter";
import {
  FILTER_CAUTIONS as SERVER_CAUTIONS,
  FILTER_DAY_FIELDS,
  FILTER_DOCUMENTS as SERVER_DOCUMENTS,
  FILTER_FLAG_FIELDS,
} from "@/server/domain/work-filter";
import {
  WORK_ITEM_KINDS,
  WORK_ITEM_SOURCES,
  WORK_ITEM_STATUSES,
} from "@/server/domain/work-item";

const PRODUCT = "01a2b0f0-b18c-73db-b95b-4a817adcf8c1";
const BUGS: WorkFilter = [{ field: "kind", values: ["bug"] }];

// サーバーの値が増えたのに、画面で選べないことがないようにする。
test.each([
  ["kinds", FILTER_KINDS, WORK_ITEM_KINDS],
  ["statuses", FILTER_STATUSES, WORK_ITEM_STATUSES],
  ["sources", FILTER_SOURCES, WORK_ITEM_SOURCES],
  ["cautions", FILTER_CAUTIONS, SERVER_CAUTIONS],
  ["documents", FILTER_DOCUMENTS, SERVER_DOCUMENTS],
  ["days", FILTER_DAYS, FILTER_DAY_FIELDS],
  ["flags", FILTER_FLAGS, FILTER_FLAG_FIELDS],
] as const)("offers the same %s as the server", (_name, client, server) => {
  expect(new Set<string>(client)).toEqual(new Set<string>(server));
});

test.each([
  ["open", []],
  ["history", WORK_ONLY],
] as const)("starts the screen %s with its own filter", (view, expected) => {
  expect(defaultFilterOf(view)).toEqual(expected);
});

test.each([
  ["open", [], undefined],
  ["open", WORK_ONLY, WORK_ONLY],
  ["history", [], []],
  ["history", WORK_ONLY, undefined],
  ["history", undefined, undefined],
] as const)("keeps in the address of %s only %o", (view, filter, expected) => {
  expect(filterInUrl(filter, view)).toEqual(expected);
});

describe("readCondition", () => {
  test.each([
    [{ field: "finished", within: 7 }],
    [{ field: "created", since: "2026-12-01", until: "2026-12-01" }],
    [{ field: "created", until: "2026-12-01" }],
    [{ field: "cost", min: 1, max: 1 }],
    [{ field: "cost", max: 5 }],
    [{ field: "product", values: [PRODUCT, null], not: true }],
    [{ field: "issue", is: false }],
  ])("reads %o", (condition) => {
    expect(readCondition(condition)).toEqual<unknown>(condition);
  });

  test.each([
    [{ field: "kind", values: [] }],
    [{ field: "kind", values: ["story"] }],
    [{ field: "finished" }],
    [{ field: "finished", within: 7, since: "2026-12-01" }],
    [{ field: "finished", since: "2026-12-02", until: "2026-12-01" }],
    [{ field: "cost" }],
    [{ field: "cost", min: 5, max: 1 }],
    [{ field: "title", text: "  " }],
  ])("refuses %o", (condition) => {
    expect(readCondition(condition)).toBeUndefined();
  });
});

describe("readFilter", () => {
  test("keeps the conditions that it can read", () => {
    expect(readFilter([...BUGS, { field: "color" }])).toEqual(BUGS);
  });

  test("keeps the last of two conditions with the same name", () => {
    expect(readFilter([...BUGS, { field: "kind", values: ["chore"] }])).toEqual(
      [{ field: "kind", values: ["chore"] }],
    );
  });

  test("answers nothing for what is not a list", () => {
    expect(readFilter("work")).toBeUndefined();
  });
});

describe("withCondition", () => {
  test("replaces the condition of the same name in its place", () => {
    const filter: WorkFilter = [...BUGS, { field: "issue", is: true }];
    expect(withCondition(filter, { field: "kind", values: ["chore"] })).toEqual(
      [
        { field: "kind", values: ["chore"] },
        { field: "issue", is: true },
      ],
    );
  });

  test("adds a condition after the others", () => {
    expect(
      withCondition(WORK_ONLY, { field: "kind", values: ["bug"] }),
    ).toEqual([...WORK_ONLY, ...BUGS]);
  });

  // 残すと、選んだものが1つも出ない。
  test.each([
    [{ field: "kind", values: ["review"] }],
    [{ field: "source", values: ["audit"] }],
    [{ field: "source", values: ["cli", "github_pull_request"] }],
  ] as const)("lets the reviews and audits in for %o", (condition) => {
    expect(withCondition(WORK_ONLY, condition)).toEqual([condition]);
  });

  test.each([
    [{ field: "kind", values: ["review"], not: true }],
    [{ field: "source", values: ["audit"], not: true }],
  ] as const)("still leaves them out for %o", (condition) => {
    expect(withCondition(WORK_ONLY, condition)).toEqual([
      ...WORK_ONLY,
      condition,
    ]);
  });
});

test("removes a condition by its name", () => {
  expect(withoutField([...WORK_ONLY, ...BUGS], "routine")).toEqual(BUGS);
});

describe("choices", () => {
  test("reads the values that are chosen", () => {
    expect(
      choiceIn([{ field: "kind", values: ["bug"], not: true }], "kind"),
    ).toEqual({ values: ["bug"], not: true });
  });

  test("reads nothing without the condition", () => {
    expect(choiceIn(WORK_ONLY, "kind")).toEqual({ values: [], not: false });
  });

  test("adds a value to the ones that are chosen", () => {
    expect(toggleChoice(BUGS, "kind", ["chore"])).toEqual([
      { field: "kind", values: ["bug", "chore"] },
    ]);
  });

  test("removes the condition with its last value", () => {
    expect(toggleChoice(BUGS, "kind", ["bug"])).toEqual([]);
  });

  test("completes an option that is chosen in part", () => {
    expect(
      toggleChoice([{ field: "status", values: ["in_review"] }], "status", [
        "in_review",
        "reported",
      ]),
    ).toEqual([{ field: "status", values: ["in_review", "reported"] }]);
  });

  test("turns the choice around", () => {
    expect(withChoice(BUGS, "kind", ["bug"], true)).toEqual([
      { field: "kind", values: ["bug"], not: true },
    ]);
  });
});

test.each([
  [WORK_ONLY, "routine", false],
  [WORK_ONLY, "issue", undefined],
] as const)("reads the yes or no of %o", (filter, field, expected) => {
  expect(flagIn(filter, field)).toBe(expected);
});

describe("isSameFilter", () => {
  test("does not look at the order", () => {
    expect(
      isSameFilter(
        [...WORK_ONLY, { field: "kind", values: ["bug", "chore"] }],
        [{ values: ["chore", "bug"], field: "kind" }, ...WORK_ONLY],
      ),
    ).toBe(true);
  });

  test("tells a choice from the one turned around", () => {
    expect(
      isSameFilter(BUGS, [{ field: "kind", values: ["bug"], not: true }]),
    ).toBe(false);
  });
});

describe("finishedFilterOf", () => {
  test("leaves out the reviews and audits", () => {
    expect(finishedFilterOf(BUGS)).toEqual([...WORK_ONLY, ...BUGS]);
  });

  test.each([
    [{ field: "routine", is: true }],
    [{ field: "kind", values: ["review"] }],
  ] as const)("keeps what was chosen in %o", (condition) => {
    expect(finishedFilterOf([condition])).toEqual([condition]);
  });
});
