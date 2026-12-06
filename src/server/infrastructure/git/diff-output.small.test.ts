import { describe, expect, test } from "bun:test";

import {
  parseBatch,
  parseBatchCheck,
  parseNumstat,
  parseRaw,
  parseSymlinkRecords,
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
  test("keeps only the symbolic links with their objects", () => {
    expect(
      parseSymlinkRecords(
        `100644 blob ${OID}\tREADME.md\0${LINK_MODE} blob ${OID}\t.github/workflows/a b.yml\0`,
      ),
    ).toEqual([{ path: ".github/workflows/a b.yml", oid: OID }]);
  });
});

describe("parseBatchCheck", () => {
  test("reads the sizes by the object id", () => {
    expect([...parseBatchCheck(`${OID} blob 5\n`)]).toEqual([[OID, 5]]);
  });

  test("refuses a missing object", () => {
    expect(() => parseBatchCheck(`${OID} missing\n`)).toThrow();
  });
});

describe("parseBatch", () => {
  test("reads the contents by the byte size", () => {
    expect([...parseBatch(`${OID} blob 3\nあ\n`, [[OID, 3]])]).toEqual([
      [OID, "あ"],
    ]);
  });

  test("refuses a header that is not the requested object", () => {
    expect(() => parseBatch(`${ZERO} blob 1\na\n`, [[OID, 1]])).toThrow();
  });
});
