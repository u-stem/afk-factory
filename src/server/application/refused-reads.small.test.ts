import { describe, expect, test } from "bun:test";

import { createRefusedReads } from "@/server/application/refused-reads";

describe("createRefusedReads", () => {
  test("picks the first candidates while none was refused", () => {
    expect([...createRefusedReads().pick(["a", "b", "c"], 2)]).toEqual([
      "a",
      "b",
    ]);
  });

  test("picks a refused one only when room is left", () => {
    const reads = createRefusedReads();
    reads.record(["a"], new Set(["a"]));

    expect([
      [...reads.pick(["a", "b"], 1)],
      [...reads.pick(["a", "b"], 2)],
    ]).toEqual([["b"], ["b", "a"]]);
  });

  test("picks the refused ones in turn", () => {
    const reads = createRefusedReads();
    reads.record(["a", "b"], new Set(["a", "b"]));
    reads.record(["a"], new Set(["a"]));

    expect([...reads.pick(["a", "b"], 1)]).toEqual(["b"]);
  });

  test("forgets a refused one that could be read", () => {
    const reads = createRefusedReads();
    reads.record(["a"], new Set(["a"]));
    reads.record(["a"], new Set());

    expect([reads.has("a"), ...reads.pick(["a", "b"], 1)]).toEqual([
      false,
      "a",
    ]);
  });

  test("picks nothing when there is no room", () => {
    expect(createRefusedReads().pick(["a"], -1).size).toBe(0);
  });
});
