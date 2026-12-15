import { describe, expect, test } from "bun:test";

import type {
  BlobRead,
  GitWorkspace,
  TreeDiffEntry,
} from "@/server/application/ports/git-workspace";
import {
  MAX_SCANNED_TEST_FILES,
  readSkippedTestPaths,
  SCANNED_TEST_FILE_MAX_BYTES,
} from "@/server/application/read-skipped-tests";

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

/** blob の ID から読んだ結果への表で、`readBlob` を差し替える。表にない ID は失敗にする。 */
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

describe("readSkippedTestPaths", () => {
  test("returns the test file that gained a skip marker", async () => {
    const { deps } = setUp({
      [OLD_OID]: text('test("a", () => {});\n'),
      [NEW_OID]: text('test.skip("a", () => {});\n'),
    });

    expect(
      await readSkippedTestPaths(deps, "acme/api", [entry("src/a.test.ts")]),
    ).toEqual(["src/a.test.ts"]);
  });

  test("returns a new test file that has a skip marker", async () => {
    const { deps } = setUp({
      [NEW_OID]: text('describe.only("a", () => {});\n'),
    });

    expect(
      await readSkippedTestPaths(deps, "acme/api", [
        entry("src/a.test.ts", "A"),
      ]),
    ).toEqual(["src/a.test.ts"]);
  });

  test("returns nothing for a new test file without a marker", async () => {
    const { deps } = setUp({ [NEW_OID]: text('test("a", () => {});\n') });

    expect(
      await readSkippedTestPaths(deps, "acme/api", [
        entry("src/a.test.ts", "A"),
      ]),
    ).toEqual([]);
  });

  test("returns nothing when the marker line was already there", async () => {
    const { deps } = setUp({
      [OLD_OID]: text('test.skip("a", () => {});\n'),
      [NEW_OID]: text('test.skip("a", () => {});\ntest("b", () => {});\n'),
    });

    expect(
      await readSkippedTestPaths(deps, "acme/api", [entry("src/a.test.ts")]),
    ).toEqual([]);
  });

  test("does not read the old blob when the new one has no marker", async () => {
    const { deps, reads } = setUp({
      [NEW_OID]: text('test("a", () => {});\n'),
    });

    await readSkippedTestPaths(deps, "acme/api", [entry("src/a.test.ts")]);

    expect(reads.map((read) => read.oid)).toEqual([NEW_OID]);
  });

  test("reads each blob with the size limit", async () => {
    const { deps, reads } = setUp({ [NEW_OID]: text("") });

    await readSkippedTestPaths(deps, "acme/api", [entry("src/a.test.ts", "A")]);

    expect(reads).toEqual([
      { oid: NEW_OID, maxBytes: SCANNED_TEST_FILE_MAX_BYTES },
    ]);
  });

  test("skips the files that are not test files", async () => {
    const { deps, reads } = setUp({});

    await readSkippedTestPaths(deps, "acme/api", [entry("src/a.ts", "A")]);

    expect(reads).toEqual([]);
  });

  test("skips a deleted test file", async () => {
    const { deps, reads } = setUp({});

    await readSkippedTestPaths(deps, "acme/api", [entry("src/a.test.ts", "D")]);

    expect(reads).toEqual([]);
  });

  test("skips a test file that is not a regular file now", async () => {
    const { deps, reads } = setUp({});

    await readSkippedTestPaths(deps, "acme/api", [
      entry("src/a.test.ts", "M", { newMode: "120000" }),
    ]);

    expect(reads).toEqual([]);
  });

  test("returns nothing when the diff could not be read", async () => {
    const { deps, reads } = setUp({});

    await readSkippedTestPaths(deps, "acme/api", undefined);

    expect(reads).toEqual([]);
  });

  test("skips a binary test file without logging", async () => {
    const { deps, logged } = setUp({ [NEW_OID]: { kind: "binary" } });

    await readSkippedTestPaths(deps, "acme/api", [entry("src/a.test.ts", "A")]);

    expect(logged).toEqual([]);
  });

  test("logs a test file over the size limit and goes on", async () => {
    const { deps, logged } = setUp({ [NEW_OID]: { kind: "too_large" } });

    await readSkippedTestPaths(deps, "acme/api", [entry("src/a.test.ts", "A")]);

    expect(logged).toEqual([
      [
        "Skipped the test file src/a.test.ts in acme/api: it is over the size limit for the skip marker scan",
        null,
      ],
    ]);
  });

  test("logs a test file whose old blob is over the size limit", async () => {
    const { deps, logged } = setUp({
      [OLD_OID]: { kind: "too_large" },
      [NEW_OID]: text('test.skip("a", () => {});\n'),
    });

    await readSkippedTestPaths(deps, "acme/api", [entry("src/a.test.ts")]);

    expect(logged).toHaveLength(1);
  });

  test("treats a binary old blob as an empty file", async () => {
    const { deps } = setUp({
      [OLD_OID]: { kind: "binary" },
      [NEW_OID]: text('test.skip("a", () => {});\n'),
    });

    expect(
      await readSkippedTestPaths(deps, "acme/api", [entry("src/a.test.ts")]),
    ).toEqual(["src/a.test.ts"]);
  });

  test("logs a file that could not be read and reads the others", async () => {
    const other = "c".repeat(40);
    const { deps, logged } = setUp({
      [other]: text('test.todo("a");\n'),
    });

    const paths = await readSkippedTestPaths(deps, "acme/api", [
      entry("src/a.test.ts", "A"),
      entry("src/b.test.ts", "A", { newOid: other }),
    ]);

    expect([paths, logged.length]).toEqual([["src/b.test.ts"], 1]);
  });

  test("reads only the first files over the limit of files and logs it", async () => {
    const entries = Array.from({ length: MAX_SCANNED_TEST_FILES + 1 }, (_, i) =>
      entry(`src/t${i}.test.ts`, "A"),
    );
    const { deps, reads, logged } = setUp({ [NEW_OID]: text("") });

    await readSkippedTestPaths(deps, "acme/api", entries);

    expect([reads.length, logged.length]).toEqual([MAX_SCANNED_TEST_FILES, 1]);
  });
});
