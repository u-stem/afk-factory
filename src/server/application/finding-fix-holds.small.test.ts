import { describe, expect, test } from "bun:test";

import { createFindingFixHolds } from "@/server/application/finding-fix-holds";

describe("createFindingFixHolds", () => {
  test("has not checked a request that it was not told about", () => {
    expect(createFindingFixHolds().labelOf("request-1")).toBeUndefined();
  });

  test("returns what it was told", () => {
    const holds = createFindingFixHolds();
    holds.record("request-1", "present");

    expect(holds.labelOf("request-1")).toBe("present");
  });

  test("keeps the requests apart", () => {
    const holds = createFindingFixHolds();
    holds.record("request-1", "present");
    holds.record("request-2", "gone");

    expect([holds.labelOf("request-1"), holds.labelOf("request-2")]).toEqual([
      "present",
      "gone",
    ]);
  });

  test("takes the latest answer for a request", () => {
    const holds = createFindingFixHolds();
    holds.record("request-1", "gone");
    holds.record("request-1", "present");

    expect(holds.labelOf("request-1")).toBe("present");
  });

  test("forgets the requests that are not waiting any more", () => {
    const holds = createFindingFixHolds();
    holds.record("request-1", "present");
    holds.record("request-2", "gone");

    holds.retain(new Set(["request-2"]));

    expect([holds.labelOf("request-1"), holds.labelOf("request-2")]).toEqual([
      undefined,
      "gone",
    ]);
  });
});
