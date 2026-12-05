import { describe, expect, test } from "bun:test";

import { createStartBlocks } from "@/server/application/start-blocks";

describe("createStartBlocks", () => {
  test("clears the CI marks of the repository", () => {
    const blocks = createStartBlocks();
    blocks.set("item-1", { reason: "ci_exposure", repositoryId: "r1" });
    blocks.set("item-2", { reason: "ci_exposure", repositoryId: "r1" });

    blocks.clearCiExposure("r1");

    expect(blocks.list()).toEqual([]);
  });

  test.each([
    [
      "another repository's CI mark",
      { reason: "ci_exposure", repositoryId: "r2" },
    ],
    ["a CI mark without a row", { reason: "ci_exposure", repositoryId: null }],
    ["a repository mark", { reason: "no_push" }],
    ["a config mark", { reason: "missing_config", sha: "a".repeat(40) }],
  ] as const)("keeps other marks (%s)", (_case, block) => {
    const blocks = createStartBlocks();
    blocks.set("item-1", block);

    blocks.clearCiExposure("r1");

    expect(blocks.get("item-1")).toEqual(block);
  });
});
