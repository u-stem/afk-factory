import { describe, expect, test } from "bun:test";

import { fakeContext } from "@/server/application/run-work-item-context.test-support";
import { withParentBackground } from "@/server/application/split-child-request";
import { createFakeSplitChild } from "@/server/application/split-parent.test-support";

const { item, run } = fakeContext(new Date("2026-12-26T09:00:00.000Z"));
const CHILD = { ...item, description: "Do the part.\n" };

// `parentTitle` を省くと、親は消えている。
function read(
  options: {
    readonly parentTitle?: string;
    readonly state?: "none" | "unreadable";
  } = {},
) {
  const { parentTitle, state } = options;
  const { deps } = createFakeSplitChild({ run });
  return withParentBackground(
    {
      ...deps,
      splits: {
        ...deps.splits,
        ...(state === "none" ? { findParentOf: () => undefined } : {}),
        ...(state === "unreadable" ? { findByParent: () => undefined } : {}),
      },
      workItems: {
        findById: (id) =>
          id === "parent" && parentTitle !== undefined
            ? { ...item, id, title: parentTitle }
            : undefined,
      },
    },
    CHILD,
  ).description;
}

describe("withParentBackground", () => {
  test("adds the design of the parent, the order and the parent after the description", () => {
    expect(read({ parentTitle: "Search the posts" })).toBe(
      [
        "Do the part.",
        "",
        "## 親の設計",
        "",
        "- この設計は、親の全体のものである",
        "- このサブタスクで実装するのは、上の受け持つ受け入れ条件の分だけである",
        "- ほかのサブタスクが受け持つ分は、実装しない",
        "- 上の説明と食い違う所は、上の説明に従う",
        "",
        "Add a search box",
        "",
        "Filter the list.",
        "",
        "## 順番",
        "",
        "- 2件のうち2番目である",
        "- ほかのサブタスクのマージを待たずに着手する",
        "",
        "## 親",
        "",
        "- Search the posts",
        "",
      ].join("\n"),
    );
  });

  test("adds the design even when the parent is gone", () => {
    expect(read()).toContain("Filter the list.");
  });

  test.each(["none", "unreadable"] as const)(
    "leaves the description as it is when the parent is %s",
    (state) => {
      expect(read({ state })).toBe("Do the part.\n");
    },
  );
});
