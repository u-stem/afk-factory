import { describe, expect, test } from "bun:test";

import {
  CI_FILE_CONTENT_MAX_BYTES,
  createHeldCiChanges,
} from "@/server/application/held-ci-files";
import type {
  BlobRead,
  TreeDiffEntry,
} from "@/server/application/ports/git-workspace";
import type { Run } from "@/server/application/ports/run-repository";
import { createReadCiFile } from "@/server/application/read-ci-file";

const AT = new Date("2026-12-06T09:00:00.000Z");
const START = "a".repeat(40);
const HEAD = "b".repeat(40);

const HELD: Run = {
  extensionRepository: null,
  extensionSha: null,
  id: "run-1",
  workItemId: "item-1",
  attempt: 1,
  repository: "acme/web",
  branch: "feature/afk-1",
  startedAt: AT,
  startSha: START,
  phase: "publishing",
  fixCount: 0,
  result: "paused",
  failureKind: null,
  failureDetail: null,
  failedCheck: null,
  finishedAt: null,
  activeMs: 0,
  costUsd: 0,
  sessionId: null,
  prNumber: null,
  prUrl: null,
  extensions: null,
  pauseReason: "ci_files_changed",
  pausedAt: AT,
  resumeAt: null,
  resumeRequestedAt: null,
  pausedMs: 0,
  defaultBranch: "main",
  heldSha: HEAD,
  heldAt: AT,
  pushAllowedSha: null,
  pushAllowedAt: null,
  pushAllowedEntry: null,
  closeReason: null,
  closeEntry: null,
  humanCommitCount: null,
  originRunId: null,
  continuesRunId: null,
  baseSha: null,
  pushedSha: null,
  report: null,
  reportUnreadable: false,
  reviewReport: null,
  reviewReportUnreadable: false,
  changeSummary: null,
  autoReviewReasons: null,
  targetSha: null,
  conflictHeadSha: null,
  placeKind: null,
};

function entry(
  path: string,
  overrides: Partial<TreeDiffEntry> = {},
): TreeDiffEntry {
  return {
    status: "M",
    path,
    oldMode: "100644",
    newMode: "100644",
    oldOid: "1".repeat(40),
    newOid: "2".repeat(40),
    added: 1,
    deleted: 1,
    ...overrides,
  };
}

const WORKFLOW = ".github/workflows/ci.yml";
const OLD = "1".repeat(40);
const NEW = "2".repeat(40);

function setUp(
  options: {
    readonly entries?: readonly TreeDiffEntry[];
    readonly blobs?: Readonly<Record<string, BlobRead>>;
    readonly run?: Run | undefined;
  } = {},
) {
  const limits: number[] = [];
  const keeps: unknown[] = [];
  const run = "run" in options ? options.run : HELD;
  const read = createReadCiFile({
    runs: { findById: () => run },
    heldCiChanges: createHeldCiChanges(
      {
        treeDiff: async () => options.entries ?? [entry(WORKFLOW)],
        listSymlinks: async () => [],
        mergeBase: async () => undefined,
        isAncestor: async () => true,
      },
      { targetShas: () => [] },
    ),
    git: {
      readBlob: async (_fullName, oid, maxBytes, how) => {
        limits.push(maxBytes);
        keeps.push(how);
        return (
          options.blobs?.[oid] ?? {
            kind: "text",
            text: `text of ${oid.slice(0, 1)}`,
          }
        );
      },
    },
  });
  return { read, limits, keeps };
}

describe("createReadCiFile", () => {
  test("returns the file before and after", async () => {
    const { read } = setUp();

    expect(
      await read("item-1", "run-1", { path: WORKFLOW, head: HEAD }),
    ).toEqual({
      ok: true,
      value: {
        kind: "text",
        before: "text of 1",
        after: "text of 2",
        hasHiddenCharacters: false,
      },
    });
  });

  test.each([
    [
      "added",
      { status: "A", oldOid: null },
      { before: null, after: "text of 2" },
    ],
    [
      "deleted",
      { status: "D", newOid: null },
      { before: "text of 1", after: null },
    ],
  ] as const)(
    "leaves the missing side empty (%s)",
    async (_case, overrides, sides) => {
      const { read } = setUp({ entries: [entry(WORKFLOW, overrides)] });

      expect(
        await read("item-1", "run-1", { path: WORKFLOW, head: HEAD }),
      ).toEqual({
        ok: true,
        value: { kind: "text", ...sides, hasHiddenCharacters: false },
      });
    },
  );

  test.each([
    [
      "before",
      OLD,
      {
        before: "a<hidden U+200B>b",
        after: "text of 2",
        hasHiddenCharacters: false,
      },
    ],
    [
      "after",
      NEW,
      {
        before: "text of 1",
        after: "a<hidden U+200B>b",
        hasHiddenCharacters: true,
      },
    ],
  ])(
    "marks the characters that cannot be seen and tells whether the change leaves them (%s)",
    async (_case, oid, shown) => {
      const { read } = setUp({
        blobs: { [oid]: { kind: "text", text: "a\u200bb" } },
      });

      expect(
        await read("item-1", "run-1", { path: WORKFLOW, head: HEAD }),
      ).toEqual({ ok: true, value: { kind: "text", ...shown } });
    },
  );

  test("keeps long hidden runs apart when only their ends differ", async () => {
    const run = "\u{e0100}".repeat(4);
    const { read } = setUp({
      blobs: {
        [OLD]: { kind: "text", text: `${run}\u{e0101}` },
        [NEW]: { kind: "text", text: `${run}\u{e0102}` },
      },
    });

    const result = await read("item-1", "run-1", {
      path: WORKFLOW,
      head: HEAD,
    });

    const value = result.ok ? result.value : undefined;
    const sides = value?.kind === "text" ? [value.before, value.after] : [];
    expect(new Set(sides).size).toBe(2);
  });

  test("asks for the byte order mark", async () => {
    const { read, keeps } = setUp();

    await read("item-1", "run-1", { path: WORKFLOW, head: HEAD });

    expect(keeps).toEqual([{ keepBom: true }, { keepBom: true }]);
  });

  test("reads with the content limit", async () => {
    const { read, limits } = setUp();

    await read("item-1", "run-1", { path: WORKFLOW, head: HEAD });

    expect(limits).toEqual([
      CI_FILE_CONTENT_MAX_BYTES,
      CI_FILE_CONTENT_MAX_BYTES,
    ]);
  });

  test("tells a binary file without its content", async () => {
    const { read } = setUp({ blobs: { [NEW]: { kind: "binary" } } });

    expect(
      await read("item-1", "run-1", { path: WORKFLOW, head: HEAD }),
    ).toEqual({
      ok: true,
      value: { kind: "binary" },
    });
  });

  test("refuses a file over the limit", async () => {
    const { read } = setUp({ blobs: { [OLD]: { kind: "too_large" } } });

    expect(
      await read("item-1", "run-1", { path: WORKFLOW, head: HEAD }),
    ).toEqual({
      ok: false,
      reason: "too_large",
    });
  });

  test("refuses a head the run did not hold", async () => {
    const { read } = setUp();

    expect(
      await read("item-1", "run-1", { path: WORKFLOW, head: "c".repeat(40) }),
    ).toEqual({ ok: false, reason: "conflict" });
  });

  test.each<[string, readonly TreeDiffEntry[], string]>([
    ["a path outside the list", [entry(WORKFLOW)], "src/index.ts"],
    ["a symbolic link", [entry(WORKFLOW, { newMode: "120000" })], WORKFLOW],
  ])(
    "refuses a path that is not a listed file (%s)",
    async (_case, entries, path) => {
      const { read } = setUp({ entries });

      expect(await read("item-1", "run-1", { path, head: HEAD })).toEqual({
        ok: false,
        reason: "not_listed",
      });
    },
  );

  test("returns not found for an unknown run", async () => {
    const { read } = setUp({ run: undefined });

    expect(
      await read("item-1", "run-1", { path: WORKFLOW, head: HEAD }),
    ).toEqual({
      ok: false,
      reason: "not_found",
    });
  });
});
