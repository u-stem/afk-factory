import { describe, expect, test } from "bun:test";

import type { GitWorkspace } from "@/server/application/ports/git-workspace";
import { RunStopped } from "@/server/application/run-control";
import {
  BASE,
  fakeContext,
  HEAD,
  NO_GIT,
} from "@/server/application/run-work-item-context.test-support";
import {
  collectAuditedNameUses,
  collectNameUses,
} from "@/server/application/run-work-item-name-uses";

const NOW = new Date("2026-12-24T00:00:00Z");
const DIFF =
  "--- a/src/a.ts\n+++ b/src/a.ts\n@@ -1 +1 @@\n-const isReady = 0;\n+const isReady = 1;\n";

function setUp(
  git: Partial<GitWorkspace>,
  stopped = false,
  auditedMerge?: string,
) {
  const logged: string[] = [];
  const context = fakeContext(NOW, {
    stop: {
      ...fakeContext(NOW).stop,
      check: () => {
        if (stopped) throw new RunStopped();
      },
    },
    deps: {
      git: { ...NO_GIT, ...git },
      mergedAudits: { findAuditedMergeCommit: () => auditedMerge },
      logError: (message, error) => {
        logged.push(`${message} ${String(error)}`);
      },
    },
  });
  return {
    logged,
    collect: () => collectNameUses(context, { from: BASE, to: HEAD }),
    collectAudited: () => collectAuditedNameUses(context),
  };
}

describe("collectNameUses", () => {
  test("searches the names of the range in the last commit of it", async () => {
    const searched: unknown[] = [];
    const { collect } = setUp({
      textDiff: async (_repository, from, to) => {
        searched.push([from, to]);
        return DIFF;
      },
      nameUses: async (_repository, commit, names) => {
        searched.push([commit, names]);
        return [];
      },
    });

    await collect();

    expect(searched).toEqual([
      [BASE, HEAD],
      [HEAD, ["isReady"]],
    ]);
  });

  test("gives the uses outside the change", async () => {
    const { collect } = setUp({
      textDiff: async () => DIFF,
      nameUses: async () => [
        { name: "isReady", path: "src/a.ts", line: 1 },
        { name: "isReady", path: "src/b.ts", line: 7 },
      ],
    });

    expect((await collect())?.names).toEqual([
      { name: "isReady", places: [{ path: "src/b.ts", line: 7 }], more: 0 },
    ]);
  });

  const failing = async () => {
    throw new Error("git failed");
  };

  test("gives nothing when git fails", async () => {
    expect(await setUp({ textDiff: failing }).collect()).toBeNull();
  });

  test("logs why git failed", async () => {
    const { collect, logged } = setUp({ textDiff: failing });

    await collect();

    expect(logged).toEqual([
      "Failed to collect the uses of the changed names for run run-1: Error: git failed",
    ]);
  });

  test("lets a stop through without logging it", async () => {
    const { collect, logged } = setUp({ textDiff: failing }, true);

    const error = await collect().catch((thrown: unknown) => thrown);

    expect([error instanceof RunStopped, logged]).toEqual([true, []]);
  });
});

describe("collectAuditedNameUses", () => {
  test("collects between the first parent of the merge and the merge", async () => {
    const read: unknown[] = [];
    const { collectAudited } = setUp(
      {
        firstParent: async (_repository, commit) => {
          read.push(["parent of", commit]);
          return BASE;
        },
        textDiff: async (_repository, from, to) => {
          read.push([from, to]);
          return DIFF;
        },
        nameUses: async (_repository, commit) => [
          { name: "isReady", path: `src/${commit}.ts`, line: 7 },
        ],
      },
      false,
      HEAD,
    );

    const uses = await collectAudited();

    expect([read, uses?.names[0]?.places]).toEqual([
      [
        ["parent of", HEAD],
        [BASE, HEAD],
      ],
      [{ path: `src/${HEAD}.ts`, line: 7 }],
    ]);
  });

  test("reads nothing for an investigation that is not an audit", async () => {
    const { collectAudited, logged } = setUp({});

    expect([await collectAudited(), logged]).toEqual([null, []]);
  });

  test("gives nothing for a merge without a parent", async () => {
    const { collectAudited, logged } = setUp(
      { firstParent: async () => null },
      false,
      HEAD,
    );

    expect([await collectAudited(), logged]).toEqual([null, []]);
  });
});
