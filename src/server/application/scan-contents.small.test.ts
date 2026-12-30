import { describe, expect, test } from "bun:test";

import type { TreeDiffEntry } from "@/server/application/ports/git-workspace";
import { scanContents } from "@/server/application/scan-contents";

const RANGE = { from: "a".repeat(40), to: "b".repeat(40) };

function entry(
  path: string,
  overrides: Partial<TreeDiffEntry> = {},
): TreeDiffEntry {
  return {
    status: "A",
    path,
    oldMode: "000000",
    newMode: "100644",
    oldOid: null,
    newOid: "c".repeat(40),
    added: 1,
    deleted: 0,
    ...overrides,
  };
}

function diffOf(path: string, line: string): string {
  return `diff --git a/${path} b/${path}\n--- /dev/null\n+++ b/${path}\n@@ -0,0 +1 @@\n+${line}\n`;
}

function setUp(diff: string | Error) {
  const reads: unknown[][] = [];
  const logged: string[] = [];
  const deps = {
    git: {
      textDiff: async (...args: [string, string, string]) => {
        reads.push(args);
        if (diff instanceof Error) throw diff;
        return diff;
      },
    },
    logError: (message: string) => {
      logged.push(message);
    },
  };
  const scan = (changes: readonly TreeDiffEntry[]) =>
    scanContents(deps, "acme/api", RANGE, { changes, counted: changes });
  // 行の数を添えた差分だけを、読めなかったとき。
  const scanUncounted = (changes: readonly TreeDiffEntry[]) =>
    scanContents(deps, "acme/api", RANGE, { changes, counted: undefined });
  return { scan, scanUncounted, reads, logged };
}

describe("scanContents", () => {
  test("returns the file that added a hidden character, from the diff of the range", async () => {
    const { scan, reads } = setUp(diffOf("src/a.ts", "a\u200b"));

    expect([await scan([entry("src/a.ts")]), reads]).toEqual([
      { hidden: ["src/a.ts"], unread: [] },
      [["acme/api", RANGE.from, RANGE.to]],
    ]);
  });

  test("returns a new file with a hidden character in its name", async () => {
    const { scan } = setUp("");

    expect((await scan([entry("src/a\u200b.ts")])).hidden).toEqual([
      "src/a\u200b.ts",
    ]);
  });

  test("leaves out a changed file that had the name before", async () => {
    const { scan } = setUp("");

    expect(
      (await scan([entry("src/a\u200b.ts", { status: "M" })])).hidden,
    ).toEqual([]);
  });

  test("returns a code file that git takes as binary as unread", async () => {
    const { scan } = setUp("");

    expect(
      await scan([
        entry("src/a.ts", { added: null, deleted: null }),
        entry("logo.png", { added: null, deleted: null }),
      ]),
    ).toEqual({ hidden: [], unread: ["src/a.ts"] });
  });

  test("leaves out a binary file whose mode alone changed", async () => {
    const { scan } = setUp("");
    const oid = "d".repeat(40);

    expect(
      await scan([
        entry("bin/tool", {
          status: "M",
          newMode: "100755",
          oldOid: oid,
          newOid: oid,
          added: null,
          deleted: null,
        }),
      ]),
    ).toEqual({ hidden: [], unread: [] });
  });

  test("returns a link whose target hides a character", async () => {
    const { scan } = setUp(diffOf("link.ts", "a\u200b.ts"));

    expect(await scan([entry("link.ts", { newMode: "120000" })])).toEqual({
      hidden: ["link.ts"],
      unread: [],
    });
  });

  test.each([
    ["a deleted file", { status: "D", newMode: "000000", newOid: null }],
    ["a symbolic link", { newMode: "120000" }],
  ] as const)("leaves out %s", async (_case, overrides) => {
    const { scan } = setUp("");

    expect(
      await scan([
        entry("src/a.ts", { added: null, deleted: null, ...overrides }),
      ]),
    ).toEqual({ hidden: [], unread: [] });
  });

  test("returns every code file as unread, and logs, when the diff cannot be read", async () => {
    const { scan, logged } = setUp(new Error("git failed"));

    expect([
      await scan([entry("src/a.ts"), entry("logo.png")]),
      logged,
    ]).toEqual([
      { hidden: [], unread: ["src/a.ts"] },
      ["Failed to read the diff of acme/api for the scan of its contents:"],
    ]);
  });

  test("returns every code file as unread when the counted diff is missing", async () => {
    const { scanUncounted } = setUp(diffOf("src/a.ts", "a\u200b"));

    expect(await scanUncounted([entry("src/a.ts")])).toEqual({
      hidden: ["src/a.ts"],
      unread: ["src/a.ts"],
    });
  });
});
