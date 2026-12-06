import { describe, expect, test } from "bun:test";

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
  } = {},
) {
  const blobReads: [string, number][] = [];
  const run = "run" in options ? options.run : HELD;
  const list = createListCiFiles({
    runs: { findById: () => run },
    git: {
      treeDiff: async () =>
        options.entries ?? [entry(".github/workflows/ci.yml")],
      listSymlinks: async () => [],
      readBlob: async (_fullName, oid, maxBytes) => {
        blobReads.push([oid, maxBytes]);
        return options.blobs?.[oid] ?? { kind: "text", text: "on: push\n" };
      },
    },
  });
  return { list, blobReads };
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

  test("reads the files with the size limit of a large file", async () => {
    const { list, blobReads } = setUp();

    await list("item-1", "run-1");

    expect(blobReads.map(([, maxBytes]) => maxBytes)).toEqual([
      CI_FILE_LARGE_BYTES,
      CI_FILE_LARGE_BYTES,
    ]);
  });

  test.each<[string, BlobRead, { binary: boolean | null; large: boolean }]>([
    ["binary", { kind: "binary" }, { binary: true, large: false }],
    ["large", { kind: "too_large" }, { binary: null, large: true }],
  ])("tells a binary or large file (%s)", async (_case, read, expected) => {
    const { list } = setUp({ blobs: { ["2".repeat(40)]: read } });

    const result = await list("item-1", "run-1");
    const file = result.ok ? result.value.files[0] : undefined;

    expect({ binary: file?.binary, large: file?.large }).toEqual(expected);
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
