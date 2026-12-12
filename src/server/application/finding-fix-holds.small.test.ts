import { describe, expect, test } from "bun:test";

import { createFindingFixHolds } from "@/server/application/finding-fix-holds";

const MAX_AGE_MS = 10 * 60 * 1000;

// 時刻を進められる時計と、それを使う記憶を作る。
function setUp() {
  const clock = { time: new Date("2026-12-12T09:00:00.000Z").getTime() };
  const holds = createFindingFixHolds({
    clock: { now: () => new Date(clock.time) },
    maxAgeMs: MAX_AGE_MS,
  });
  return { holds, advance: (ms: number) => (clock.time += ms) };
}

describe("createFindingFixHolds", () => {
  test("has not checked a request that it was not told about", () => {
    expect(setUp().holds.labelOf("request-1")).toBeUndefined();
  });

  test("returns what it was told", () => {
    const { holds } = setUp();
    holds.record("request-1", "present");

    expect(holds.labelOf("request-1")).toBe("present");
  });

  test("keeps the requests apart", () => {
    const { holds } = setUp();
    holds.record("request-1", "present");
    holds.record("request-2", "gone");

    expect([holds.labelOf("request-1"), holds.labelOf("request-2")]).toEqual([
      "present",
      "gone",
    ]);
  });

  test("takes the latest answer for a request", () => {
    const { holds } = setUp();
    holds.record("request-1", "gone");
    holds.record("request-1", "present");

    expect(holds.labelOf("request-1")).toBe("present");
  });

  test("forgets the requests that are not waiting any more", () => {
    const { holds } = setUp();
    holds.record("request-1", "present");
    holds.record("request-2", "gone");

    holds.retain(new Set(["request-2"]));

    expect([holds.labelOf("request-1"), holds.labelOf("request-2")]).toEqual([
      undefined,
      "gone",
    ]);
  });

  describe("when time passes", () => {
    test("still trusts a present answer at the end of its age", () => {
      const { holds, advance } = setUp();
      holds.record("request-1", "present");
      advance(MAX_AGE_MS);

      expect(holds.labelOf("request-1")).toBe("present");
    });

    test("no longer trusts a present answer that is older than its age", () => {
      const { holds, advance } = setUp();
      holds.record("request-1", "present");
      advance(MAX_AGE_MS + 1);

      expect(holds.labelOf("request-1")).toBeUndefined();
    });

    test("trusts a present answer again once it is written again", () => {
      const { holds, advance } = setUp();
      holds.record("request-1", "present");
      advance(MAX_AGE_MS + 1);
      holds.record("request-1", "present");

      expect(holds.labelOf("request-1")).toBe("present");
    });

    test("keeps a gone answer however old it is", () => {
      const { holds, advance } = setUp();
      holds.record("request-1", "gone");
      advance(MAX_AGE_MS * 100);

      expect(holds.labelOf("request-1")).toBe("gone");
    });
  });
});
