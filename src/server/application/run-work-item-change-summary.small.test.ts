import { describe, expect, test } from "bun:test";

import type { TreeDiffEntry } from "@/server/application/ports/git-workspace";
import { withDeletedLines } from "@/server/application/run-work-item-change-summary";
import type { TreeChange } from "@/server/domain/ci-files";

function change(path: string): TreeChange {
  return { status: "M", path, oldMode: "100644", newMode: "100644" };
}

function counted(path: string, deleted: number | null): TreeDiffEntry {
  return {
    ...change(path),
    oldOid: null,
    newOid: null,
    added: 1,
    deleted,
  };
}

describe("withDeletedLines", () => {
  test("adds the deleted lines of the same path", () => {
    expect(
      withDeletedLines([change("a.test.ts")], [counted("a.test.ts", 3)]),
    ).toEqual([{ ...change("a.test.ts"), deleted: 3 }]);
  });

  test("keeps null for a file that git did not count", () => {
    expect(
      withDeletedLines([change("a.png")], [counted("a.png", null)]),
    ).toEqual([{ ...change("a.png"), deleted: null }]);
  });

  test("adds nothing to a path that the diff does not have", () => {
    expect(withDeletedLines([change("a.ts")], [])).toEqual([change("a.ts")]);
  });

  test("returns the changes as they are when the diff could not be read", () => {
    expect(withDeletedLines([change("a.ts")], undefined)).toEqual([
      change("a.ts"),
    ]);
  });
});
