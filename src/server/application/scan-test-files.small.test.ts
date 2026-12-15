import { describe, expect, test } from "bun:test";

import type {
  BlobRead,
  GitWorkspace,
  TreeDiffEntry,
} from "@/server/application/ports/git-workspace";
import {
  MAX_SCANNED_TEST_FILES,
  SCANNED_TEST_FILE_MAX_BYTES,
  scanTestFiles,
  unreadWithoutDiff,
} from "@/server/application/scan-test-files";

const OLD_OID = "a".repeat(40);
const NEW_OID = "b".repeat(40);

function entry(
  path: string,
  status: TreeDiffEntry["status"] = "M",
  overrides: Partial<TreeDiffEntry> = {},
): TreeDiffEntry {
  return {
    status,
    path,
    oldMode: status === "A" ? "000000" : "100644",
    newMode: status === "D" ? "000000" : "100644",
    oldOid: status === "A" ? null : OLD_OID,
    newOid: status === "D" ? null : NEW_OID,
    added: 1,
    deleted: 0,
    ...overrides,
  };
}

function text(value: string): BlobRead {
  return { kind: "text", text: value };
}

const SKIP = 'test.skip("a", () => {});\n';
const PLAIN = 'test("a", () => {});\n';

/** blob の ID から読んだ結果への表で、`readBlob` を差し替える。表にない ID は、git の失敗にする。 */
function setUp(blobs: Readonly<Record<string, BlobRead>>) {
  const reads: { oid: string; maxBytes: number }[] = [];
  const logged: unknown[] = [];
  const git: Pick<GitWorkspace, "readBlob"> = {
    readBlob: async (_repository, oid, maxBytes) => {
      reads.push({ oid, maxBytes });
      const found = blobs[oid];
      if (found === undefined) throw new Error(`no such blob ${oid}`);
      return found;
    },
  };
  const deps = {
    git,
    logError: (message: string, error: unknown) => {
      logged.push([message, error]);
    },
  };
  return { deps, reads, logged };
}

describe("scanTestFiles", () => {
  test("returns the test file that gained a skip marker", async () => {
    const { deps } = setUp({
      [OLD_OID]: text(PLAIN),
      [NEW_OID]: text(SKIP),
    });

    expect(
      (await scanTestFiles(deps, "acme/api", [entry("src/a.test.ts")])).skipped,
    ).toEqual(["src/a.test.ts"]);
  });

  test("returns a new test file that has a skip marker", async () => {
    const { deps } = setUp({ [NEW_OID]: text(SKIP) });

    expect(
      (await scanTestFiles(deps, "acme/api", [entry("src/a.test.ts", "A")]))
        .skipped,
    ).toEqual(["src/a.test.ts"]);
  });

  test("returns nothing for a new test file without a marker", async () => {
    const { deps } = setUp({ [NEW_OID]: text(PLAIN) });

    expect(
      await scanTestFiles(deps, "acme/api", [entry("src/a.test.ts", "A")]),
    ).toEqual({ skipped: [], unread: [] });
  });

  test("returns nothing when the marker line was already there", async () => {
    const { deps } = setUp({
      [OLD_OID]: text(SKIP),
      [NEW_OID]: text(`${SKIP}${PLAIN}`),
    });

    expect(
      (await scanTestFiles(deps, "acme/api", [entry("src/a.test.ts")])).skipped,
    ).toEqual([]);
  });

  test("does not read the old blob when the new one has no marker", async () => {
    const { deps, reads } = setUp({ [NEW_OID]: text(PLAIN) });

    await scanTestFiles(deps, "acme/api", [entry("src/a.test.ts")]);

    expect(reads.map((read) => read.oid)).toEqual([NEW_OID]);
  });

  test("reads each blob with the size limit", async () => {
    const { deps, reads } = setUp({ [NEW_OID]: text("") });

    await scanTestFiles(deps, "acme/api", [entry("src/a.test.ts", "A")]);

    expect(reads).toEqual([
      { oid: NEW_OID, maxBytes: SCANNED_TEST_FILE_MAX_BYTES },
    ]);
  });

  test("skips the files that are not test files", async () => {
    const { deps, reads } = setUp({});

    await scanTestFiles(deps, "acme/api", [entry("src/a.ts", "A")]);

    expect(reads).toEqual([]);
  });

  test.each(["src/a.test.ts.snap", "src/__tests__/notes.md", "src/a.test.py"])(
    "does not read the test file that is not a script (%s)",
    async (path) => {
      const { deps, reads } = setUp({});

      await scanTestFiles(deps, "acme/api", [entry(path, "A")]);

      expect(reads).toEqual([]);
    },
  );

  test("skips a deleted test file", async () => {
    const { deps, reads } = setUp({});

    await scanTestFiles(deps, "acme/api", [entry("src/a.test.ts", "D")]);

    expect(reads).toEqual([]);
  });

  test("skips a test file that is not a regular file now", async () => {
    const { deps, reads } = setUp({});

    await scanTestFiles(deps, "acme/api", [
      entry("src/a.test.ts", "M", { newMode: "120000" }),
    ]);

    expect(reads).toEqual([]);
  });

  test("returns nothing when the diff could not be read", async () => {
    const { deps, reads } = setUp({});

    expect(await scanTestFiles(deps, "acme/api", undefined)).toEqual({
      skipped: [],
      unread: [],
    });
    expect(reads).toEqual([]);
  });

  test("skips a binary test file without marking it unread", async () => {
    const { deps } = setUp({ [NEW_OID]: { kind: "binary" } });

    expect(
      await scanTestFiles(deps, "acme/api", [entry("src/a.test.ts", "A")]),
    ).toEqual({ skipped: [], unread: [] });
  });
});

describe("scanTestFiles for the files that it could not read", () => {
  test("marks a test file over the size limit as unread", async () => {
    const { deps } = setUp({ [NEW_OID]: { kind: "too_large" } });

    expect(
      (await scanTestFiles(deps, "acme/api", [entry("src/a.test.ts", "A")]))
        .unread,
    ).toEqual(["src/a.test.ts"]);
  });

  test("does not log a test file over the size limit, because it is not an error", async () => {
    const { deps, logged } = setUp({ [NEW_OID]: { kind: "too_large" } });

    await scanTestFiles(deps, "acme/api", [entry("src/a.test.ts", "A")]);

    expect(logged).toEqual([]);
  });

  test("marks a test file whose old blob is over the size limit as unread", async () => {
    const { deps } = setUp({
      [OLD_OID]: { kind: "too_large" },
      [NEW_OID]: text(SKIP),
    });

    expect(
      await scanTestFiles(deps, "acme/api", [entry("src/a.test.ts")]),
    ).toEqual({ skipped: [], unread: ["src/a.test.ts"] });
  });

  test("treats a binary old blob as an empty file", async () => {
    const { deps } = setUp({
      [OLD_OID]: { kind: "binary" },
      [NEW_OID]: text(SKIP),
    });

    expect(
      (await scanTestFiles(deps, "acme/api", [entry("src/a.test.ts")])).skipped,
    ).toEqual(["src/a.test.ts"]);
  });

  test("marks a file that git could not read as unread and reads the others", async () => {
    const other = "c".repeat(40);
    const { deps } = setUp({ [other]: text('test.todo("a");\n') });

    expect(
      await scanTestFiles(deps, "acme/api", [
        entry("src/a.test.ts", "A"),
        entry("src/b.test.ts", "A", { newOid: other }),
      ]),
    ).toEqual({ skipped: ["src/b.test.ts"], unread: ["src/a.test.ts"] });
  });

  test("logs a git failure with the real error", async () => {
    const { deps, logged } = setUp({});

    await scanTestFiles(deps, "acme/api", [entry("src/a.test.ts", "A")]);

    expect(logged).toEqual([
      [
        "Failed to read the test file src/a.test.ts in acme/api for the skip marker scan:",
        new Error(`no such blob ${NEW_OID}`),
      ],
    ]);
  });

  test("reads only the first files over the limit and marks the rest as unread", async () => {
    const entries = Array.from({ length: MAX_SCANNED_TEST_FILES + 2 }, (_, i) =>
      entry(`src/t${i}.test.ts`, "A"),
    );
    const { deps, reads } = setUp({ [NEW_OID]: text("") });

    const scan = await scanTestFiles(deps, "acme/api", entries);

    expect([reads.length, scan.unread]).toEqual([
      MAX_SCANNED_TEST_FILES,
      [
        `src/t${MAX_SCANNED_TEST_FILES}.test.ts`,
        `src/t${MAX_SCANNED_TEST_FILES + 1}.test.ts`,
      ],
    ]);
  });

  test("does not log the files over the limit, because it is not an error", async () => {
    const entries = Array.from({ length: MAX_SCANNED_TEST_FILES + 1 }, (_, i) =>
      entry(`src/t${i}.test.ts`, "A"),
    );
    const { deps, logged } = setUp({ [NEW_OID]: text("") });

    await scanTestFiles(deps, "acme/api", entries);

    expect(logged).toEqual([]);
  });
});

describe("scanTestFiles for the moved test files", () => {
  const MOVED_OID = "d".repeat(40);
  const moved = (): TreeDiffEntry[] => [
    entry("src/old.test.ts", "D", { oldOid: MOVED_OID }),
    entry("src/new.test.ts", "A", { newOid: NEW_OID }),
  ];

  test("does not flag a move of a file that already had a skip marker", async () => {
    const { deps } = setUp({
      [MOVED_OID]: text(`${SKIP}${PLAIN}`),
      [NEW_OID]: text(`${SKIP}${PLAIN}`),
    });

    expect((await scanTestFiles(deps, "acme/api", moved())).skipped).toEqual(
      [],
    );
  });

  test("flags a move that also adds a skip marker", async () => {
    const { deps } = setUp({
      [MOVED_OID]: text(`${SKIP}${PLAIN}`),
      [NEW_OID]: text(`${SKIP}${SKIP}${PLAIN}`),
    });

    expect((await scanTestFiles(deps, "acme/api", moved())).skipped).toEqual([
      "src/new.test.ts",
    ]);
  });

  test("compares with the lines of all the deleted test files", async () => {
    const second = "e".repeat(40);
    const { deps } = setUp({
      [MOVED_OID]: text(PLAIN),
      [second]: text(SKIP),
      [NEW_OID]: text(SKIP),
    });

    const scan = await scanTestFiles(deps, "acme/api", [
      entry("src/a.test.ts", "D", { oldOid: MOVED_OID }),
      entry("src/b.test.ts", "D", { oldOid: second }),
      entry("src/new.test.ts", "A", { newOid: NEW_OID }),
    ]);

    expect(scan.skipped).toEqual([]);
  });

  test("does not read the deleted files when no new file has a marker", async () => {
    const { deps, reads } = setUp({ [NEW_OID]: text(PLAIN) });

    await scanTestFiles(deps, "acme/api", moved());

    expect(reads.map((read) => read.oid)).toEqual([NEW_OID]);
  });

  test("reads the deleted files once for all the new files", async () => {
    const { deps, reads } = setUp({
      [MOVED_OID]: text(SKIP),
      [NEW_OID]: text(SKIP),
    });

    await scanTestFiles(deps, "acme/api", [
      entry("src/old.test.ts", "D", { oldOid: MOVED_OID }),
      entry("src/a.test.ts", "A", { newOid: NEW_OID }),
      entry("src/b.test.ts", "A", { newOid: NEW_OID }),
    ]);

    expect(reads.filter((read) => read.oid === MOVED_OID)).toHaveLength(1);
  });

  test("reads a deleted file with the size limit", async () => {
    const { deps, reads } = setUp({
      [MOVED_OID]: text(SKIP),
      [NEW_OID]: text(SKIP),
    });

    await scanTestFiles(deps, "acme/api", moved());

    expect(reads.find((read) => read.oid === MOVED_OID)?.maxBytes).toBe(
      SCANNED_TEST_FILE_MAX_BYTES,
    );
  });

  test("goes on without a deleted file that is over the size limit", async () => {
    const { deps, logged } = setUp({
      [MOVED_OID]: { kind: "too_large" },
      [NEW_OID]: text(SKIP),
    });

    const scan = await scanTestFiles(deps, "acme/api", moved());

    expect([scan, logged]).toEqual([
      { skipped: ["src/new.test.ts"], unread: [] },
      [],
    ]);
  });

  test("goes on without a deleted file that git could not read, and logs it", async () => {
    const { deps, logged } = setUp({ [NEW_OID]: text(SKIP) });

    const scan = await scanTestFiles(deps, "acme/api", moved());

    expect([scan.skipped, logged.length]).toEqual([["src/new.test.ts"], 1]);
  });

  test("ignores a deleted file that is not a script test", async () => {
    const { deps, reads } = setUp({ [NEW_OID]: text(SKIP) });

    await scanTestFiles(deps, "acme/api", [
      entry("src/old.test.ts.snap", "D", { oldOid: MOVED_OID }),
      entry("src/new.test.ts", "A", { newOid: NEW_OID }),
    ]);

    expect(reads.map((read) => read.oid)).toEqual([NEW_OID]);
  });

  test("does not compare a changed file with the deleted files", async () => {
    const { deps } = setUp({
      [MOVED_OID]: text(SKIP),
      [OLD_OID]: text(PLAIN),
      [NEW_OID]: text(SKIP),
    });

    const scan = await scanTestFiles(deps, "acme/api", [
      entry("src/old.test.ts", "D", { oldOid: MOVED_OID }),
      entry("src/a.test.ts", "M"),
    ]);

    expect(scan.skipped).toEqual(["src/a.test.ts"]);
  });

  test("reads only the first deleted files over the limit", async () => {
    const deleted = Array.from({ length: MAX_SCANNED_TEST_FILES + 1 }, (_, i) =>
      entry(`src/d${i}.test.ts`, "D", { oldOid: MOVED_OID }),
    );
    const { deps, reads } = setUp({
      [MOVED_OID]: text(PLAIN),
      [NEW_OID]: text(SKIP),
    });

    await scanTestFiles(deps, "acme/api", [
      ...deleted,
      entry("src/new.test.ts", "A", { newOid: NEW_OID }),
    ]);

    expect(reads.filter((read) => read.oid === MOVED_OID)).toHaveLength(
      MAX_SCANNED_TEST_FILES,
    );
  });
});

describe("unreadWithoutDiff", () => {
  test("marks the added and changed script test files as unread", () => {
    expect(
      unreadWithoutDiff([
        entry("src/a.test.ts", "A"),
        entry("src/b.spec.js", "M"),
      ]),
    ).toEqual({ skipped: [], unread: ["src/a.test.ts", "src/b.spec.js"] });
  });

  test("leaves out the deleted, the non-script and the non-test files", () => {
    expect(
      unreadWithoutDiff([
        entry("src/a.test.ts", "D"),
        entry("src/a.test.ts.snap", "M"),
        entry("src/app.ts", "M"),
      ]),
    ).toEqual({ skipped: [], unread: [] });
  });

  test("leaves out a test file that is not a regular file", () => {
    expect(
      unreadWithoutDiff([entry("src/a.test.ts", "M", { newMode: "120000" })]),
    ).toEqual({ skipped: [], unread: [] });
  });
});
