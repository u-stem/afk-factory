import { describe, expect, test } from "bun:test";

import {
  type CiFileKind,
  ciLinkTargets,
  entryKind,
  isCiFile,
  pushAllowedEntryOf,
  pushApproved,
  type PushHold,
  SUBMODULE_MODE,
  SYMLINK_MODE,
  type SymlinkEntry,
  type TreeChange,
} from "@/server/domain/ci-files";
import { ABSENT_MODE } from "@/server/domain/ci-files.test-support";

// 通常のファイルを変えた差分。mode は上書きできる。
function change(
  path: string,
  modes: Partial<Pick<TreeChange, "oldMode" | "newMode">> = {},
): TreeChange {
  return { status: "M", path, oldMode: "100644", newMode: "100644", ...modes };
}

const NO_LINKS: ReadonlySet<string> = new Set();

describe("isCiFile", () => {
  test.each([
    ["a workflow", ".github/workflows/ci.yml"],
    ["a file below the workflows", ".github/workflows/sub/ci.yml"],
    ["the workflows folder itself", ".github/workflows"],
    ["upper case", ".GitHub/Workflows/CI.yml"],
    ["an action at the root", "action.yml"],
    ["an action in a folder", "tools/deploy/action.yaml"],
    ["an upper case action", "tools/deploy/Action.YML"],
  ])("treats a CI path as a CI file (%s)", (_case, path) => {
    expect(isCiFile(change(path), NO_LINKS)).toBe(true);
  });

  test.each([
    ["a source file", "src/index.ts"],
    ["another GitHub file", ".github/CODEOWNERS"],
    ["a name that only ends like an action", "tools/myaction.yml"],
    ["workflows below another folder", "docs/.github/workflows/ci.yml"],
  ])("leaves other paths alone (%s)", (_case, path) => {
    expect(isCiFile(change(path), NO_LINKS)).toBe(false);
  });

  test.each([
    ["an added link", { oldMode: ABSENT_MODE, newMode: SYMLINK_MODE }],
    ["a deleted link", { oldMode: SYMLINK_MODE, newMode: ABSENT_MODE }],
    ["a file turned into a link", { oldMode: "100644", newMode: SYMLINK_MODE }],
  ])("treats a symbolic link anywhere as a CI file (%s)", (_case, modes) => {
    expect(isCiFile(change("src/link", modes), NO_LINKS)).toBe(true);
  });

  test("counts every path as a CI file while a CI link exists", () => {
    expect(isCiFile(change("src/a.ts"), new Set([""]))).toBe(true);
  });
});

describe("ciLinkTargets", () => {
  test.each<[string, SymlinkEntry]>([
    ["a workflow link", { path: ".github/workflows/a.yml" }],
    ["the workflows folder link", { path: ".github/workflows" }],
    ["the .github link", { path: ".github" }],
    ["the .GITHUB link", { path: ".GITHUB" }],
    ["an action link", { path: "tools/action.yml" }],
  ])("means every change for a CI link (%s)", (_case, link) => {
    expect([...ciLinkTargets([link])]).toEqual([""]);
  });

  test("means nothing for a link outside the CI paths", () => {
    expect([...ciLinkTargets([{ path: "src/link" }])]).toEqual([]);
  });

  test("means nothing without links", () => {
    expect([...ciLinkTargets([])]).toEqual([]);
  });
});

describe("entryKind", () => {
  test.each<[string, string, string, CiFileKind]>([
    ["a file", "100644", "100755", "file"],
    ["an added link", ABSENT_MODE, SYMLINK_MODE, "symlink"],
    ["a deleted link", SYMLINK_MODE, ABSENT_MODE, "symlink"],
    ["a file turned into a link", "100644", SYMLINK_MODE, "symlink"],
    ["a submodule", SUBMODULE_MODE, SUBMODULE_MODE, "submodule"],
    ["an added submodule", ABSENT_MODE, SUBMODULE_MODE, "submodule"],
  ])("names the kind of the entry (%s)", (_case, oldMode, newMode, kind) => {
    expect(entryKind(oldMode, newMode)).toBe(kind);
  });
});

describe("pushApproved", () => {
  const HELD_AT = new Date("2026-12-06T09:00:00.000Z");
  const ALLOWED_AT = new Date("2026-12-06T09:05:00.000Z");
  const APPROVED: PushHold = {
    heldSha: "a1",
    heldAt: HELD_AT,
    pushAllowedSha: "a1",
    pushAllowedAt: ALLOWED_AT,
  };

  test("lets the held commit through after the approval", () => {
    expect(pushApproved(APPROVED, "a1")).toBe(true);
  });

  test.each<[string, PushHold, string]>([
    ["another verified commit", APPROVED, "b2"],
    ["another allowed commit", { ...APPROVED, pushAllowedSha: "b2" }, "a1"],
    [
      "allowed before held",
      { ...APPROVED, pushAllowedAt: new Date("2026-12-06T08:59:00.000Z") },
      "a1",
    ],
    ["allowed at the same time", { ...APPROVED, pushAllowedAt: HELD_AT }, "a1"],
    [
      "nothing allowed",
      { ...APPROVED, pushAllowedSha: null, pushAllowedAt: null },
      "a1",
    ],
    [
      "nothing held",
      {
        heldSha: null,
        heldAt: null,
        pushAllowedSha: "a1",
        pushAllowedAt: ALLOWED_AT,
      },
      "a1",
    ],
  ])("does not let the commit through (%s)", (_case, hold, head) => {
    expect(pushApproved(hold, head)).toBe(false);
  });
});

describe("pushAllowedEntryOf", () => {
  const held = {
    heldSha: "a1",
    pushAllowedSha: "a1",
    pushAllowedEntry: "mcp",
  } as const;

  test("returns the entry that allowed the held commit", () => {
    expect(pushAllowedEntryOf(held)).toBe("mcp");
  });

  test.each([
    ["nothing allowed", { ...held, pushAllowedSha: null }],
    ["another commit allowed", { ...held, pushAllowedSha: "b2" }],
    ["nothing held", { ...held, heldSha: null, pushAllowedSha: null }],
    ["the entry not recorded", { ...held, pushAllowedEntry: null }],
  ])("returns null with %s", (_case, run) => {
    expect(pushAllowedEntryOf(run)).toBeNull();
  });
});
