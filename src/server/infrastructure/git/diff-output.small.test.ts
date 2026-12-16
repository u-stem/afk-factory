import { describe, expect, test } from "bun:test";

import {
  batchCheckInput,
  parseBlobSizes,
  parseNumstat,
  parseRaw,
  parseSymlinkRecords,
  parseTreeFileEntry,
  type RawEntry,
  treeDiffEntries,
} from "@/server/infrastructure/git/diff-output";

const ZERO = "0".repeat(40);
const OID = "a".repeat(40);
// `\0` の直後に数字が続くと、8進数の escape に読まれるため、mode は別の定数にする。
const LINK_MODE = "120000";

describe("parseRaw", () => {
  const CASES: readonly (readonly [string, string, RawEntry])[] = [
    [
      "added",
      `:000000 100644 ${ZERO} ${OID} A\0new.yml\0`,
      {
        status: "A",
        path: "new.yml",
        oldMode: "000000",
        newMode: "100644",
        oldOid: ZERO,
        newOid: OID,
      },
    ],
    [
      "deleted",
      `:100644 000000 ${OID} ${ZERO} D\0old.yml\0`,
      {
        status: "D",
        path: "old.yml",
        oldMode: "100644",
        newMode: "000000",
        oldOid: OID,
        newOid: ZERO,
      },
    ],
    [
      "kind changed",
      `:100644 120000 ${OID} ${OID} T\0link\0`,
      {
        status: "M",
        path: "link",
        oldMode: "100644",
        newMode: "120000",
        oldOid: OID,
        newOid: OID,
      },
    ],
    [
      "a path with spaces",
      `:100644 100755 ${OID} ${OID} M\0a b.sh\0`,
      {
        status: "M",
        path: "a b.sh",
        oldMode: "100644",
        newMode: "100755",
        oldOid: OID,
        newOid: OID,
      },
    ],
  ];

  test.each(CASES)("reads an entry (%s)", (_case, stdout, expected) => {
    expect(parseRaw(stdout)).toEqual([expected]);
  });

  test("refuses a header of another shape", () => {
    expect(() => parseRaw(":100644\0a.yml\0")).toThrow();
  });
});

describe("parseRaw (malformed)", () => {
  test.each([
    ["no leading colon", `100644 100644 ${OID} ${OID} M\0a.yml\0`],
    ["a mode with a letter", `:10064x 100644 ${OID} ${OID} M\0a.yml\0`],
    ["a short object id", `:100644 100644 abc ${OID} M\0a.yml\0`],
    [
      "an upper-case object id",
      `:100644 100644 ${OID.toUpperCase()} ${OID} M\0a.yml\0`,
    ],
    ["an unknown status", `:100644 100644 ${OID} ${OID} Z\0a.yml\0`],
  ])("refuses a header (%s)", (_case, stdout) => {
    expect(() => parseRaw(stdout)).toThrow();
  });
});

describe("parseNumstat", () => {
  test("reads a binary file as unknown counts", () => {
    expect([...parseNumstat("-\t-\tlogo.bin\0")]).toEqual([
      ["logo.bin", { added: null, deleted: null }],
    ]);
  });

  test("refuses a count that is not a number", () => {
    expect(() => parseNumstat("x\t1\ta.yml\0")).toThrow();
  });

  test("reads the counts by the path, even with a tab in the path", () => {
    expect([...parseNumstat("3\t1\ta\tb.yml\0")]).toEqual([
      ["a\tb.yml", { added: 3, deleted: 1 }],
    ]);
  });
});

describe("treeDiffEntries", () => {
  const RAW = {
    status: "A" as const,
    path: "new.yml",
    oldMode: "000000",
    newMode: "100644",
    oldOid: ZERO,
    newOid: OID,
  };

  test("drops the object of the missing side", () => {
    expect(
      treeDiffEntries([RAW], new Map([["new.yml", { added: 2, deleted: 0 }]])),
    ).toEqual([
      {
        status: "A",
        path: "new.yml",
        oldMode: "000000",
        newMode: "100644",
        oldOid: null,
        newOid: OID,
        added: 2,
        deleted: 0,
      },
    ]);
  });

  test("leaves the counts unknown for a path git did not count", () => {
    expect(treeDiffEntries([RAW], new Map())[0]?.added).toBeNull();
  });
});

describe("parseSymlinkRecords", () => {
  test("keeps only the symbolic links", () => {
    expect(
      parseSymlinkRecords(
        `100644 blob ${OID}\tREADME.md\0${LINK_MODE} blob ${OID}\t.github/workflows/a b.yml\0`,
      ),
    ).toEqual([{ path: ".github/workflows/a b.yml" }]);
  });
});

describe("parseTreeFileEntry", () => {
  test("reads the object of a regular file", () => {
    expect(
      parseTreeFileEntry(`100644 blob ${OID}\t.npmrc\0`, ".npmrc"),
    ).toEqual({ oid: OID, regular: true });
  });

  test("reads an executable file as regular", () => {
    expect(
      parseTreeFileEntry(`100755 blob ${OID}\t.npmrc\0`, ".npmrc")?.regular,
    ).toBe(true);
  });

  test.each([
    ["a symbolic link", `${LINK_MODE} blob ${OID}`],
    ["a submodule", `160000 commit ${OID}`],
    ["a folder", `040000 tree ${OID}`],
  ])("does not call %s regular", (_case, header) => {
    expect(parseTreeFileEntry(`${header}\t.npmrc\0`, ".npmrc")?.regular).toBe(
      false,
    );
  });

  test("finds the exact path among the records", () => {
    expect(
      parseTreeFileEntry(
        `100644 blob ${"b".repeat(40)}\t.npmrc.bak\u0000100644 blob ${OID}\t.npmrc\0`,
        ".npmrc",
      )?.oid,
    ).toBe(OID);
  });

  test("finds a path that has a space", () => {
    expect(
      parseTreeFileEntry(`100644 blob ${OID}\ta b/.npmrc\0`, "a b/.npmrc")?.oid,
    ).toBe(OID);
  });

  test("returns undefined for an empty output", () => {
    expect(parseTreeFileEntry("", ".npmrc")).toBeUndefined();
  });

  test("returns undefined when no record has the path", () => {
    expect(
      parseTreeFileEntry(`100644 blob ${OID}\tother\0`, ".npmrc"),
    ).toBeUndefined();
  });
});

describe("batchCheckInput", () => {
  test("puts one object ID on each line", () => {
    expect(batchCheckInput([OID, "b".repeat(64)])).toBe(
      `${OID}\n${"b".repeat(64)}\n`,
    );
  });

  test.each([
    ["a short object id", "abc"],
    ["a name", "HEAD"],
    ["a new line", `${OID}\n${OID}`],
  ])("refuses an object ID (%s)", (_case, oid) => {
    expect(() => batchCheckInput([oid])).toThrow();
  });
});

describe("parseBlobSizes", () => {
  test("reads the size of each blob", () => {
    expect(
      parseBlobSizes(`${OID} blob 12\n${"b".repeat(40)} blob 0\n`),
    ).toEqual(
      new Map([
        [OID, 12],
        ["b".repeat(40), 0],
      ]),
    );
  });

  test.each([
    ["a missing object", `${OID} missing\n`],
    ["a commit", `${OID} commit 200\n`],
    ["a size with a letter", `${OID} blob 1x\n`],
  ])("refuses a line (%s)", (_case, stdout) => {
    expect(() => parseBlobSizes(stdout)).toThrow();
  });
});
