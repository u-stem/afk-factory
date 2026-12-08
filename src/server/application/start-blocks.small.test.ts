import { describe, expect, test } from "bun:test";

import { createStartBlocks } from "@/server/application/start-blocks";

const MISSING = { reason: "missing_config", repository: "acme/web" } as const;
const PRESENT = { reason: "config_present", repository: "acme/web" } as const;
const IN_PROGRESS = {
  reason: "setup_in_progress",
  repository: "acme/web",
} as const;
const INVALID = {
  reason: "invalid_config",
  repository: "acme/web",
  issues: { items: [{ kind: "json" }], omitted: 0 },
} as const;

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
    ["a repository mark", { reason: "no_push", repository: "acme/web" }],
    ["a missing config mark", MISSING],
    ["an invalid config mark", INVALID],
  ] as const)("keeps other marks (%s)", (_case, block) => {
    const blocks = createStartBlocks();
    blocks.set("item-1", block);

    blocks.clearCiExposure("r1");

    expect(blocks.get("item-1")).toEqual(block);
  });

  test("clears the repository marks of the repository regardless of case", () => {
    const blocks = createStartBlocks();
    blocks.set("item-1", { reason: "no_push", repository: "acme/web" });
    blocks.set("item-2", { reason: "archived", repository: "Acme/Web" });

    blocks.clearAccess("ACME/web");

    expect(blocks.list()).toEqual([]);
  });

  test.each([
    [
      "another repository's mark",
      { reason: "no_push", repository: "acme/api" },
    ],
    ["a CI mark", { reason: "ci_exposure", repositoryId: "r1" }],
    ["a missing config mark", MISSING],
    ["an invalid config mark", INVALID],
    ["a config present mark", PRESENT],
    ["a setup in progress mark", IN_PROGRESS],
  ] as const)(
    "keeps other marks when clearing repository marks (%s)",
    (_case, block) => {
      const blocks = createStartBlocks();
      blocks.set("item-1", block);

      blocks.clearAccess("acme/web");

      expect(blocks.get("item-1")).toEqual(block);
    },
  );

  test.each([
    ["missing", MISSING],
    ["invalid", INVALID],
  ] as const)(
    "clears the config marks of the repository (%s)",
    (_case, block) => {
      const blocks = createStartBlocks();
      blocks.set("item-1", block);

      blocks.clearConfig("acme/web");

      expect(blocks.list()).toEqual([]);
    },
  );

  test("matches the repository of a config mark regardless of case", () => {
    const blocks = createStartBlocks();
    blocks.set("item-1", MISSING);

    blocks.clearConfig("Acme/Web");

    expect(blocks.list()).toEqual([]);
  });

  test.each([
    [
      "another repository's config mark",
      { reason: "missing_config", repository: "acme/api" },
    ],
    ["a CI mark", { reason: "ci_exposure", repositoryId: "r1" }],
    ["a repository mark", { reason: "no_push", repository: "acme/web" }],
    ["a config present mark", PRESENT],
    ["a setup in progress mark", IN_PROGRESS],
  ] as const)(
    "keeps other marks when clearing config marks (%s)",
    (_case, block) => {
      const blocks = createStartBlocks();
      blocks.set("item-1", block);

      blocks.clearConfig("acme/web");

      expect(blocks.get("item-1")).toEqual(block);
    },
  );

  test.each([
    ["missing", MISSING],
    [
      "invalid",
      {
        reason: "invalid_config",
        repository: "acme/web",
        issues: {
          items: [{ kind: "shape", path: "checks", problem: "empty" }],
          omitted: 0,
        },
      },
    ],
  ] as const)("lists the reason of a config mark (%s)", (_case, block) => {
    const blocks = createStartBlocks();
    blocks.set("item-1", block);

    expect(blocks.list()).toEqual([
      { workItemId: "item-1", reason: block.reason },
    ]);
  });
});
