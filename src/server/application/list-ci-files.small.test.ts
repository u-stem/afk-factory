import { describe, expect, test } from "bun:test";

import { createHeldCiChanges } from "@/server/application/held-ci-files";
import {
  CI_FILE_LARGE_BYTES,
  CI_FILE_LIST_LIMIT,
  createListCiFiles,
} from "@/server/application/list-ci-files";
import type {
  BlobRead,
  TreeDiffEntry,
} from "@/server/application/ports/git-workspace";
import type { Run } from "@/server/application/ports/run-repository";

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

function setUp(
  options: {
    readonly run?: Run | undefined;
    readonly entries?: readonly TreeDiffEntry[];
    readonly blobs?: Readonly<Record<string, BlobRead>>;
    readonly sizes?: Readonly<Record<string, number>>;
    readonly sizesMissing?: boolean;
  } = {},
) {
  const blobReads: [string, number, unknown][] = [];
  const sizeReads: (readonly string[])[] = [];
  const run = "run" in options ? options.run : HELD;
  const list = createListCiFiles({
    runs: { findById: () => run },
    heldCiChanges: createHeldCiChanges(
      {
        treeDiff: async () =>
          options.entries ?? [entry(".github/workflows/ci.yml")],
        listSymlinks: async () => [],
        mergeBase: async () => undefined,
        isAncestor: async () => true,
      },
      { targetShas: () => [] },
    ),
    git: {
      readBlob: async (_fullName, oid, maxBytes, how) => {
        blobReads.push([oid, maxBytes, how]);
        return options.blobs?.[oid] ?? { kind: "text", text: "on: push\n" };
      },
      blobSizes: async (_fullName, oids) => {
        sizeReads.push(oids);
        if (options.sizesMissing === true) return new Map();
        return new Map(oids.map((oid) => [oid, options.sizes?.[oid] ?? 10]));
      },
    },
  });
  return { list, blobReads, sizeReads };
}

describe("createListCiFiles", () => {
  test("lists a changed workflow with the held commit as the head", async () => {
    const { list } = setUp();

    expect(await list("item-1", "run-1")).toEqual({
      ok: true,
      value: {
        head: HEAD,
        files: [
          {
            path: ".github/workflows/ci.yml",
            shownPath: ".github/workflows/ci.yml",
            hasHiddenCharacters: false,
            change: "modified",
            kind: "file",
            modeChange: null,
            added: 1,
            deleted: 1,
            binary: false,
            large: false,
            link: null,
            submodule: null,
          },
        ],
        omitted: 0,
      },
    });
  });

  test.each([
    ["added", "A", "added"],
    ["deleted", "D", "deleted"],
  ] as const)("names the change (%s)", async (_case, status, change) => {
    const { list } = setUp({
      entries: [
        entry(".github/workflows/ci.yml", {
          status,
          oldOid: status === "A" ? null : "1".repeat(40),
          newOid: status === "D" ? null : "2".repeat(40),
        }),
      ],
    });

    const result = await list("item-1", "run-1");

    expect(result.ok ? result.value.files[0]?.change : undefined).toBe(change);
  });

  test("reports a change of the mode", async () => {
    const { list } = setUp({
      entries: [
        entry("action.yml", { newMode: "100755", added: 0, deleted: 0 }),
      ],
    });

    const result = await list("item-1", "run-1");

    expect(result.ok ? result.value.files[0]?.modeChange : undefined).toEqual({
      before: "100644",
      after: "100755",
    });
  });

  test("reads the sizes of all the files in one call", async () => {
    const { list, sizeReads } = setUp({
      entries: [
        entry(".github/workflows/ci.yml"),
        entry(".github/workflows/deploy.yml", {
          oldOid: "3".repeat(40),
          newOid: "4".repeat(40),
        }),
      ],
    });

    await list("item-1", "run-1");

    expect(sizeReads).toEqual([
      ["1".repeat(40), "2".repeat(40), "3".repeat(40), "4".repeat(40)],
    ]);
  });

  test("reads no content of a file", async () => {
    const { list, blobReads } = setUp();

    await list("item-1", "run-1");

    expect(blobReads).toEqual([]);
  });

  test.each<
    [
      string,
      Partial<TreeDiffEntry>,
      Readonly<Record<string, number>>,
      { binary: boolean | null; large: boolean },
    ]
  >([
    ["text", {}, {}, { binary: false, large: false }],
    [
      "binary",
      { added: null, deleted: null },
      {},
      { binary: true, large: false },
    ],
    [
      "at the large size",
      {},
      { ["2".repeat(40)]: CI_FILE_LARGE_BYTES },
      { binary: false, large: false },
    ],
    [
      "large",
      { added: null, deleted: null },
      { ["2".repeat(40)]: CI_FILE_LARGE_BYTES + 1 },
      { binary: null, large: true },
    ],
  ])(
    "tells a binary or large file from the counts and the sizes (%s)",
    async (_case, overrides, sizes, expected) => {
      const { list } = setUp({
        entries: [entry(".github/workflows/ci.yml", overrides)],
        sizes,
      });

      const result = await list("item-1", "run-1");
      const file = result.ok ? result.value.files[0] : undefined;

      expect({ binary: file?.binary, large: file?.large }).toEqual(expected);
    },
  );

  test("fails when the size of a file is missing", async () => {
    const { list } = setUp({ sizesMissing: true });

    const error = await list("item-1", "run-1").then(
      () => undefined,
      (reason: unknown) => reason,
    );

    expect(error).toEqual(new Error(`no size of the blob ${"1".repeat(40)}`));
  });

  test("gives the targets of a changed symbolic link", async () => {
    const { list } = setUp({
      entries: [entry("src/link", { oldMode: "120000", newMode: "120000" })],
      blobs: {
        ["1".repeat(40)]: { kind: "text", text: "old-target" },
        ["2".repeat(40)]: { kind: "too_large" },
      },
    });

    const result = await list("item-1", "run-1");

    expect(result.ok ? result.value.files[0]?.link : undefined).toEqual({
      before: "old-target",
      after: null,
    });
  });

  test("marks the characters of a path that cannot be seen", async () => {
    const path = ".github/workflows/c\u200bi.yml";
    const { list } = setUp({ entries: [entry(path)] });

    const result = await list("item-1", "run-1");

    expect(result.ok ? result.value.files[0] : undefined).toMatchObject({
      path,
      shownPath: ".github/workflows/c<hidden U+200B>i.yml",
      hasHiddenCharacters: true,
    });
  });

  test("tells no hidden character for a deleted file", async () => {
    const { list } = setUp({
      entries: [
        entry(".github/workflows/c\u200bi.yml", { status: "D", newOid: null }),
      ],
    });

    const result = await list("item-1", "run-1");

    expect(result.ok ? result.value.files[0] : undefined).toMatchObject({
      shownPath: ".github/workflows/c<hidden U+200B>i.yml",
      hasHiddenCharacters: false,
    });
  });

  test.each([
    ["before", "1", false],
    ["after", "2", true],
  ])(
    "marks the characters of a link target that cannot be seen (%s)",
    async (side, digit, hasHiddenCharacters) => {
      const { list } = setUp({
        entries: [entry("src/link", { oldMode: "120000", newMode: "120000" })],
        blobs: { [digit.repeat(40)]: { kind: "text", text: "a\u200bb" } },
      });

      const result = await list("item-1", "run-1");

      expect(result.ok ? result.value.files[0] : undefined).toMatchObject({
        link: { [side]: "a<hidden U+200B>b" },
        hasHiddenCharacters,
      });
    },
  );

  test("asks for the byte order mark of a link target", async () => {
    const { list, blobReads } = setUp({
      entries: [entry("src/link", { oldMode: "120000", newMode: "120000" })],
    });

    await list("item-1", "run-1");

    expect(blobReads.map(([, , how]) => how)).toEqual([
      { keepBom: true },
      { keepBom: true },
    ]);
  });

  test("gives no target for the side of a link that was a file", async () => {
    const { list } = setUp({
      entries: [entry("src/link", { oldMode: "100644", newMode: "120000" })],
    });

    const result = await list("item-1", "run-1");

    expect(
      result.ok ? result.value.files[0]?.link?.before : undefined,
    ).toBeNull();
  });

  test("gives the commits of a changed submodule", async () => {
    const { list } = setUp({
      entries: [
        entry("vendor/action.yml", { oldMode: "160000", newMode: "160000" }),
      ],
    });

    const result = await list("item-1", "run-1");

    expect(result.ok ? result.value.files[0]?.submodule : undefined).toEqual({
      before: "1".repeat(40),
      after: "2".repeat(40),
    });
  });

  test.each([
    ["a file to a submodule", "100644"],
    ["a symbolic link to a submodule", "120000"],
  ])(
    "gives the commit only for the submodule side (%s)",
    async (_case, oldMode) => {
      const { list } = setUp({
        entries: [entry("vendor/action.yml", { oldMode, newMode: "160000" })],
      });

      const result = await list("item-1", "run-1");

      expect(result.ok ? result.value.files[0]?.submodule : undefined).toEqual({
        before: null,
        after: "2".repeat(40),
      });
    },
  );

  test("reads only the link side of a symbolic link that became a submodule", async () => {
    const { list, blobReads } = setUp({
      entries: [
        entry("vendor/action.yml", { oldMode: "120000", newMode: "160000" }),
      ],
    });

    await list("item-1", "run-1");

    expect(blobReads.map(([oid]) => oid)).toEqual(["1".repeat(40)]);
  });

  test("lists at most the first files and counts the rest", async () => {
    const { list } = setUp({
      entries: Array.from({ length: CI_FILE_LIST_LIMIT + 3 }, (_, index) =>
        entry(`.github/workflows/w${index}.yml`),
      ),
    });

    const result = await list("item-1", "run-1");

    expect(
      result.ok ? [result.value.files.length, result.value.omitted] : undefined,
    ).toEqual([CI_FILE_LIST_LIMIT, 3]);
  });

  test.each<[string, Run | undefined, "not_found" | "conflict"]>([
    ["no run", undefined, "not_found"],
    ["not held", { ...HELD, pauseReason: "user" }, "conflict"],
  ])("refuses a run that is not held (%s)", async (_case, run, reason) => {
    const { list } = setUp({ run });

    expect(await list("item-1", "run-1")).toEqual({ ok: false, reason });
  });
});
