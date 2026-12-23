import { describe, expect, test } from "bun:test";

import {
  bareRedirectTab,
  defaultTab,
  isListPath,
  isListViewPath,
  LIST_TABS,
  listPathOfItem,
  parseListPath,
  sectionsOfTab,
  showsSectionHeadings,
  staysOnList,
  tabCountOf,
  tabCounts,
  tabOfItem,
  tabPath,
} from "@/client/lib/list-tabs";
import type { WorkItemStatus } from "@/shared/api-types";

const STATUSES = [
  "awaiting_input",
  "failed",
  "in_review",
  "reported",
  "paused",
  "running",
  "merge_checking",
  "awaiting_children",
  "todo",
  "on_hold",
  "done",
  "canceled",
] as const satisfies readonly WorkItemStatus[];

describe("tabOfItem", () => {
  test.each([
    ["awaiting_input", "attention"],
    ["failed", "attention"],
    ["in_review", "attention"],
    ["reported", "attention"],
    ["paused", "attention"],
    ["running", "auto"],
    ["merge_checking", "auto"],
    ["awaiting_children", "auto"],
    ["todo", "auto"],
    ["on_hold", "held"],
    ["done", "done"],
    ["canceled", "done"],
  ] as const)("puts %s on the %s tab", (status, tab) => {
    expect(tabOfItem({ status })).toBe(tab);
  });

  test.each(["ci_failed", "ci_pending"] as const)(
    "puts an item that waits for the CI on the attention tab when the problem is %s",
    (postMergeProblem) => {
      expect(tabOfItem({ status: "merge_checking", postMergeProblem })).toBe(
        "attention",
      );
    },
  );

  test("keeps an item that only waits for the CI on the auto tab", () => {
    expect(
      tabOfItem({ status: "merge_checking", postMergeProblem: null }),
    ).toBe("auto");
  });

  test("covers every status with one of the four tabs", () => {
    expect(
      STATUSES.every((status) => LIST_TABS.includes(tabOfItem({ status }))),
    ).toBe(true);
  });

  test("puts a reported review that waits for the fix on the auto tab", () => {
    expect(
      tabOfItem({ status: "reported", findingFixWait: "fix_running" }),
    ).toBe("auto");
  });

  test("puts a pull request that waits for its review on the auto tab", () => {
    expect(
      tabOfItem({
        status: "in_review",
        reviewResultWait: { stage: "reviewing", reviewNumber: 125 },
      }),
    ).toBe("auto");
  });

  test("keeps a reported review that waits for nothing on the attention tab", () => {
    expect(tabOfItem({ status: "reported", findingFixWait: null })).toBe(
      "attention",
    );
  });
});

describe("sectionsOfTab", () => {
  test.each([
    [
      "attention",
      [
        "awaiting_input",
        "failed",
        "in_review",
        "paused",
        "merge_checking",
        "awaiting_children",
      ],
    ],
    [
      "auto",
      [
        "running",
        "review_waiting",
        "merge_checking",
        "awaiting_children",
        "todo",
        "scheduled",
      ],
    ],
    ["held", ["on_hold"]],
    ["done", []],
  ] as const)("lists the sections of the %s tab in order", (tab, sections) => {
    expect(sectionsOfTab(tab)).toEqual(sections);
  });

  test("puts each section on the tab that its items belong to, the waits for the CI and the children on both", () => {
    // 状態でない区切りの、項目の状態。
    const itemIn = (section: ReturnType<typeof sectionsOfTab>[number]) => {
      switch (section) {
        case "scheduled":
          return { status: "todo" } as const;
        case "review_waiting":
          return {
            status: "reported",
            findingFixWait: "fix_running",
          } as const;
        default:
          return { status: section };
      }
    };
    const placed = LIST_TABS.every((tab) =>
      sectionsOfTab(tab).every(
        (section) =>
          tabOfItem(itemIn(section)) === tab ||
          ((section === "merge_checking" || section === "awaiting_children") &&
            tab === "attention"),
      ),
    );
    expect(placed).toBe(true);
  });

  test("puts a parent on the attention tab only while a child failed, was canceled or is in the trash", () => {
    const progress = { done: 1, total: 3, stalled: false, trashed: false };

    expect([
      tabOfItem({ status: "awaiting_children", childrenProgress: progress }),
      tabOfItem({
        status: "awaiting_children",
        childrenProgress: { ...progress, stalled: true },
      }),
      tabOfItem({
        status: "awaiting_children",
        childrenProgress: { ...progress, trashed: true },
      }),
    ]).toEqual(["auto", "attention", "attention"]);
  });
});

describe("tabCounts", () => {
  test("counts the items of each tab", () => {
    const items = [
      { status: "failed", productId: null },
      { status: "in_review", productId: null },
      { status: "awaiting_input", productId: null },
      { status: "running", productId: null },
      { status: "todo", productId: null },
      { status: "todo", productId: null },
      { status: "on_hold", productId: null },
    ] as const;
    expect(tabCounts(items, undefined)).toEqual({
      attention: 3,
      auto: 3,
      held: 1,
    });
  });

  test("counts only the items of the product when one is given", () => {
    const items = [
      { status: "failed", productId: "a" },
      { status: "failed", productId: "b" },
      { status: "todo", productId: null },
    ] as const;
    expect(tabCounts(items, "a")).toEqual({ attention: 1, auto: 0, held: 0 });
  });

  test("counts a reported review that waits for the fix as automatic", () => {
    const items = [
      { status: "reported", productId: null, findingFixWait: "fix_running" },
      { status: "reported", productId: null, findingFixWait: null },
    ] as const;
    expect(tabCounts(items, undefined)).toEqual({
      attention: 1,
      auto: 1,
      held: 0,
    });
  });

  test("counts a pull request that waits for its review as automatic", () => {
    const items = [
      {
        status: "in_review",
        productId: null,
        reviewResultWait: { stage: "review_queued", reviewNumber: 125 },
      },
      { status: "in_review", productId: null, reviewResultWait: null },
    ] as const;
    expect(tabCounts(items, undefined)).toEqual({
      attention: 1,
      auto: 1,
      held: 0,
    });
  });

  test("leaves finished items out", () => {
    const items = [
      { status: "done", productId: null },
      { status: "canceled", productId: null },
    ] as const;
    expect(tabCounts(items, undefined)).toEqual({
      attention: 0,
      auto: 0,
      held: 0,
    });
  });
});

describe("defaultTab", () => {
  test("opens the attention tab when it has an item", () => {
    expect(defaultTab({ attention: 1, auto: 5, held: 2 })).toBe("attention");
  });

  test("opens the auto tab when the attention tab is empty", () => {
    expect(defaultTab({ attention: 0, auto: 0, held: 3 })).toBe("auto");
  });
});

describe("showsSectionHeadings", () => {
  test.each([
    [[], false],
    [["todo"], false],
    [["running", "todo"], true],
    [["running", "todo", "on_hold"], true],
    [["scheduled"], true],
    [["review_waiting"], false],
    [["running", "review_waiting"], true],
  ] as const)("with the sections %p is %p", (sections, expected) => {
    expect(showsSectionHeadings(sections)).toBe(expected);
  });
});

describe("tabCountOf", () => {
  test.each([
    ["attention", 3, 3],
    ["auto", 12, 12],
    ["held", 1, 1],
  ] as const)("shows the count of the %s tab", (tab, count, expected) => {
    expect(
      tabCountOf(tab, { attention: 0, auto: 0, held: 0, [tab]: count }),
    ).toBe(expected);
  });

  test.each(["attention", "auto", "held"] as const)(
    "shows 0 on the %s tab when it is empty",
    (tab) => {
      expect(tabCountOf(tab, { attention: 0, auto: 0, held: 0 })).toBe(0);
    },
  );

  test("shows no count on the done tab", () => {
    expect(tabCountOf("done", { attention: 4, auto: 4, held: 4 })).toBe(
      undefined,
    );
  });
});

describe("bareRedirectTab", () => {
  const ITEM = (status: WorkItemStatus) => ({ status, productId: null });

  test("opens the attention tab when the list loaded with an item to attend to", () => {
    expect(
      bareRedirectTab(
        { status: "success", loaderData: { items: [ITEM("failed")] } },
        undefined,
      ),
    ).toBe("attention");
  });

  test("opens the auto tab when the list loaded without one", () => {
    expect(
      bareRedirectTab(
        { status: "success", loaderData: { items: [ITEM("todo")] } },
        undefined,
      ),
    ).toBe("auto");
  });

  test("counts only the product's items inside a product", () => {
    const items = [{ status: "failed", productId: "a" }] as const;
    expect(
      bareRedirectTab({ status: "success", loaderData: { items } }, "b"),
    ).toBe("auto");
  });

  test("does not move when the list failed to load", () => {
    expect(bareRedirectTab({ status: "error" }, undefined)).toBeUndefined();
  });

  test("does not move when the list was not found", () => {
    expect(bareRedirectTab({ status: "notFound" }, undefined)).toBeUndefined();
  });

  test("does not move when a successful load has no data", () => {
    expect(bareRedirectTab({ status: "success" }, undefined)).toBeUndefined();
  });
});

describe("staysOnList", () => {
  test.each<[string, string | undefined, string, string, boolean]>([
    ["on a tab of the global list", "/auto", "/auto", "", true],
    ["moving between tabs of the global list", "/auto", "/held", "", true],
    [
      "on a tab of the product's list",
      "/products/a/auto",
      "/products/a/auto",
      "/products/a",
      true,
    ],
    ["leaving the global list for a detail", "/auto", "/items/x", "", false],
    ["pending to settings", "/auto", "/settings", "", false],
    ["on a detail", "/items/x", "/items/x", "", false],
    ["before the first load", undefined, "/auto", "", false],
    [
      "from a product's tab to the global list",
      "/products/a/auto",
      "/products/a/auto",
      "",
      false,
    ],
    [
      "from the global list to a product",
      "/auto",
      "/auto",
      "/products/a",
      false,
    ],
    [
      "from product a to product b",
      "/products/a/auto",
      "/products/a/auto",
      "/products/b",
      false,
    ],
    [
      "pending to another product's list",
      "/products/a/auto",
      "/products/b/auto",
      "/products/a",
      false,
    ],
  ])("is %s", (_case, resolved, target, base, expected) => {
    expect(staysOnList(resolved, target, base)).toBe(expected);
  });
});

describe("tabPath", () => {
  test.each([
    ["attention", "", "/attention"],
    ["auto", "", "/auto"],
    ["held", "", "/held"],
    ["done", "", "/done"],
    ["attention", "/products/p1", "/products/p1/attention"],
    ["done", "/products/p1", "/products/p1/done"],
  ] as const)("joins %s under %j", (tab, base, expected) => {
    expect(tabPath(tab, base)).toBe(expected);
  });
});

describe("listPathOfItem", () => {
  test.each([
    ["failed", "/attention"],
    ["in_review", "/attention"],
    ["reported", "/attention"],
    ["paused", "/attention"],
    ["running", "/auto"],
    ["todo", "/auto"],
    ["on_hold", "/held"],
    ["done", "/done"],
    ["canceled", "/done"],
  ] as const)("sends %s back to %s", (status, expected) => {
    expect(listPathOfItem({ status })).toBe(expected);
  });

  test("sends a review that waits for the fix back to the auto tab", () => {
    expect(
      listPathOfItem({ status: "reported", findingFixWait: "fix_queued" }),
    ).toBe("/auto");
  });

  test("sends a pull request that waits for its review back to the auto tab", () => {
    expect(
      listPathOfItem({
        status: "in_review",
        reviewResultWait: { stage: "reviewing", reviewNumber: 125 },
      }),
    ).toBe("/auto");
  });
});

describe("isListViewPath", () => {
  test.each([
    "/",
    "/attention",
    "/auto",
    "/held",
    "/done",
    "/attention/",
    "/done/",
  ])("matches the list at %s", (pathname) => {
    expect(isListViewPath(pathname, "")).toBe(true);
  });

  test.each([
    "/settings",
    "/products/p1",
    "/products/p1/attention",
    "/items/a",
    "/attention/extra",
  ])("does not match the list at %s", (pathname) => {
    expect(isListViewPath(pathname, "")).toBe(false);
  });

  test.each([
    "/products/p1",
    "/products/p1/",
    "/products/p1/attention",
    "/products/p1/auto",
    "/products/p1/held",
    "/products/p1/done",
  ])("matches the product list at %s", (pathname) => {
    expect(isListViewPath(pathname, "/products/p1")).toBe(true);
  });

  test.each(["/products/p1/settings", "/products/p2/attention", "/attention"])(
    "does not match the product list at %s",
    (pathname) => {
      expect(isListViewPath(pathname, "/products/p1")).toBe(false);
    },
  );
});

describe("parseListPath", () => {
  test.each([
    ["/attention", undefined, "attention"],
    ["/done/", undefined, "done"],
    ["/products/p1/held", "p1", "held"],
    ["/products/p1/auto/", "p1", "auto"],
  ] as const)("reads the list and tab of %s", (pathname, productId, tab) => {
    expect(parseListPath(pathname)).toEqual({ productId, tab });
  });

  test.each([
    "/",
    "/products/p1",
    "/products/p1/settings",
    "/settings",
    "/items/a",
  ])("reads nothing from %s", (pathname) => {
    expect(parseListPath(pathname)).toBeUndefined();
  });
});

describe("isListPath", () => {
  test.each([
    "/",
    "/auto",
    "/done/",
    "/products/p1",
    "/products/p1/",
    "/products/p1/held",
    "/products/p1/done",
  ])("matches %s", (pathname) => {
    expect(isListPath(pathname)).toBe(true);
  });

  test.each([
    "/settings",
    "/items/a",
    "/products",
    "/products/p1/settings",
    "/products/p1/other",
  ])("does not match %s", (pathname) => {
    expect(isListPath(pathname)).toBe(false);
  });
});
