import { describe, expect, test } from "bun:test";

import {
  createStartBlocks,
  isStartWait,
} from "@/server/application/start-blocks";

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

const DENIED = {
  reason: "extension_denied",
  githubId: "X_kit",
} as const;
const UNAVAILABLE = {
  reason: "extension_unavailable",
  githubId: "X_kit",
} as const;
const BROKEN = {
  reason: "extension_invalid",
  githubId: "X_kit",
  issues: { items: [{ file: "mcp.json", problem: "not_json" }], omitted: 0 },
} as const;

describe("createStartBlocks", () => {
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
    ["a missing config mark", MISSING],
    ["an invalid config mark", INVALID],
    ["a config present mark", PRESENT],
    ["a setup in progress mark", IN_PROGRESS],
    ["an unavailable extension mark", UNAVAILABLE],
    ["an invalid extension mark", BROKEN],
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
    ["a repository mark", { reason: "no_push", repository: "acme/web" }],
    ["a config present mark", PRESENT],
    ["a setup in progress mark", IN_PROGRESS],
    ["an unavailable extension mark", UNAVAILABLE],
    ["an invalid extension mark", BROKEN],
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

  test.each([
    ["denied", DENIED],
    ["unavailable", UNAVAILABLE],
    ["invalid", BROKEN],
  ] as const)(
    "clears the extension marks of the repository (%s)",
    (_case, block) => {
      const blocks = createStartBlocks();
      blocks.set("item-1", block);

      blocks.clearExtension("X_kit");

      expect(blocks.list()).toEqual([]);
    },
  );

  test("keeps a denied extension mark when clearing the marks of work repositories", () => {
    const blocks = createStartBlocks();
    blocks.set("item-1", DENIED);

    blocks.clearAccess("acme/kit");
    blocks.clearConfig("acme/kit");

    expect(blocks.get("item-1")).toEqual(DENIED);
  });

  test("tells apart the ids of extension marks that differ only in case", () => {
    const blocks = createStartBlocks();
    blocks.set("item-1", UNAVAILABLE);

    blocks.clearExtension("x_KIT");

    expect(blocks.get("item-1")).toEqual(UNAVAILABLE);
  });

  test.each([
    [
      "another extension repository's mark",
      { reason: "extension_unavailable", githubId: "X_other" },
    ],
    ["a missing config mark", MISSING],
    ["a repository mark", { reason: "no_push", repository: "acme/kit" }],
  ] as const)(
    "keeps other marks when clearing extension marks (%s)",
    (_case, block) => {
      const blocks = createStartBlocks();
      blocks.set("item-1", block);

      blocks.clearExtension("X_kit");

      expect(blocks.get("item-1")).toEqual(block);
    },
  );

  test("replaces the extension marks of the repository, and keeps the wait", () => {
    const blocks = createStartBlocks();
    blocks.set("item-1", UNAVAILABLE);
    blocks.setWait("item-1", "ci_running");

    blocks.replaceExtension("X_kit", DENIED);

    expect([blocks.get("item-1"), blocks.reasonOf("item-1")]).toEqual([
      DENIED,
      "ci_running",
    ]);
  });

  test.each([
    [
      "another extension repository's mark",
      { reason: "extension_unavailable", githubId: "X_other" },
    ],
    ["a repository mark", { reason: "no_push", repository: "acme/kit" }],
  ] as const)(
    "keeps other marks when replacing extension marks (%s)",
    (_case, block) => {
      const blocks = createStartBlocks();
      blocks.set("item-1", block);

      blocks.replaceExtension("X_kit", DENIED);

      expect(blocks.get("item-1")).toEqual(block);
    },
  );

  test("puts no mark on an item without one when replacing extension marks", () => {
    const blocks = createStartBlocks();
    blocks.setWait("item-1", "ci_running");

    blocks.replaceExtension("X_kit", DENIED);

    expect(blocks.get("item-1")).toBeUndefined();
  });

  test("lists the reason of an invalid extension mark", () => {
    const blocks = createStartBlocks();
    blocks.set("item-1", BROKEN);

    expect(blocks.list()).toEqual([
      { workItemId: "item-1", reason: "extension_invalid" },
    ]);
  });

  describe("the marks of a wait for the runs in the way", () => {
    test.each(["repository_busy", "pull_request_busy"] as const)(
      "is listed with its own reason (%s)",
      (wait) => {
        const blocks = createStartBlocks();
        blocks.setWait("item-1", wait);

        expect(blocks.list()).toEqual([{ workItemId: "item-1", reason: wait }]);
      },
    );

    test("is replaced by the next wait", () => {
      const blocks = createStartBlocks();
      blocks.setWait("item-1", "repository_busy");
      blocks.setWait("item-1", "pull_request_busy");

      expect(blocks.reasonOf("item-1")).toBe("pull_request_busy");
    });
  });

  describe("the mark of the limit of reported investigations", () => {
    test("is listed with its own reason", () => {
      const blocks = createStartBlocks();
      blocks.setWait("item-1", "investigation_backlog");

      expect(blocks.list()).toEqual([
        { workItemId: "item-1", reason: "investigation_backlog" },
      ]);
    });

    test("is not a check mark", () => {
      const blocks = createStartBlocks();
      blocks.setWait("item-1", "investigation_backlog");

      expect(blocks.get("item-1")).toBeUndefined();
    });

    test("leaves the check mark as it was", () => {
      const blocks = createStartBlocks();
      blocks.set("item-1", BROKEN);

      blocks.setWait("item-1", "investigation_backlog");

      expect(blocks.get("item-1")).toEqual(BROKEN);
    });

    test("is shown before the check mark", () => {
      const blocks = createStartBlocks();
      blocks.set("item-1", BROKEN);

      blocks.setWait("item-1", "investigation_backlog");

      expect(blocks.reasonOf("item-1")).toBe("investigation_backlog");
    });

    test("shows the check mark again once it is cleared", () => {
      const blocks = createStartBlocks();
      blocks.set("item-1", BROKEN);
      blocks.setWait("item-1", "investigation_backlog");

      blocks.clearWait("item-1");

      expect(blocks.reasonOf("item-1")).toBe("extension_invalid");
    });

    test("leaves nothing in the list once it is cleared", () => {
      const blocks = createStartBlocks();
      blocks.setWait("item-1", "investigation_backlog");

      blocks.clearWait("item-1");

      expect(blocks.list()).toEqual([]);
    });

    test("keeps its place in the list when a check mark is set later", () => {
      const blocks = createStartBlocks();
      blocks.setWait("item-1", "investigation_backlog");
      blocks.set("item-2", MISSING);
      blocks.set("item-1", BROKEN);

      expect(blocks.list()).toEqual([
        { workItemId: "item-1", reason: "investigation_backlog" },
        { workItemId: "item-2", reason: "missing_config" },
      ]);
    });

    test("is removed together with the check mark by delete", () => {
      const blocks = createStartBlocks();
      blocks.set("item-1", BROKEN);
      blocks.setWait("item-1", "investigation_backlog");

      blocks.delete("item-1");

      expect(blocks.reasonOf("item-1")).toBeUndefined();
    });

    test("is not removed when a check mark is cleared by repository", () => {
      const blocks = createStartBlocks();
      blocks.set("item-1", BROKEN);
      blocks.setWait("item-1", "investigation_backlog");

      blocks.clearExtension("X_kit");

      expect(blocks.reasonOf("item-1")).toBe("investigation_backlog");
    });

    test("does nothing to clear what an item does not have", () => {
      const blocks = createStartBlocks();

      blocks.clearWait("item-1");

      expect(blocks.list()).toEqual([]);
    });

    test("tells no reason for an item with no mark", () => {
      expect(createStartBlocks().reasonOf("item-1")).toBeUndefined();
    });
  });

  describe("the mark of the wait for the CI of a review", () => {
    test("is listed with its own reason", () => {
      const blocks = createStartBlocks();
      blocks.setWait("item-1", "ci_running");

      expect(blocks.list()).toEqual([
        { workItemId: "item-1", reason: "ci_running" },
      ]);
    });

    test("replaces the mark of another kind of wait", () => {
      const blocks = createStartBlocks();
      blocks.setWait("item-1", "investigation_backlog");

      blocks.setWait("item-1", "ci_running");

      expect(blocks.reasonOf("item-1")).toBe("ci_running");
    });

    test("is not a check mark", () => {
      const blocks = createStartBlocks();
      blocks.setWait("item-1", "ci_running");

      expect(blocks.get("item-1")).toBeUndefined();
    });

    test("leaves nothing in the list once it is cleared", () => {
      const blocks = createStartBlocks();
      blocks.setWait("item-1", "ci_running");

      blocks.clearWait("item-1");

      expect(blocks.list()).toEqual([]);
    });
  });
});

describe("isStartWait", () => {
  test.each([
    "investigation_backlog",
    "predecessor_unmerged",
    "ci_running",
    "repository_busy",
    "pull_request_busy",
    "docker_busy",
  ] as const)("tells %s apart as a wait", (reason) => {
    expect(isStartWait(reason)).toBe(true);
  });

  test.each([
    "scheduled",
    "missing_config",
    "no_push",
    "no_product",
    "docker_not_ready",
    "docker_login_missing",
    "docker_github_login",
  ] as const)("does not take %s for a wait", (reason) => {
    expect(isStartWait(reason)).toBe(false);
  });
});
