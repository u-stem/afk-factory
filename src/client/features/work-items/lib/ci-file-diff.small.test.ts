import { describe, expect, test } from "bun:test";

import type { CiFileEntry } from "@/client/features/work-items/api/work-items-api";
import {
  COLLAPSE_LINES,
  showsDiff,
  startsCollapsed,
} from "@/client/features/work-items/lib/ci-file-diff";

const FILE: CiFileEntry = {
  path: ".github/workflows/ci.yml",
  change: "modified",
  kind: "file",
  modeChange: null,
  added: 3,
  deleted: 1,
  binary: false,
  large: false,
  link: null,
  submodule: null,
};

describe("showsDiff", () => {
  test.each<[string, Partial<CiFileEntry>]>([
    ["a text file", {}],
    [
      "unknown counts",
      { added: null, deleted: null, binary: null, large: true },
    ],
    ["only added lines", { added: 2, deleted: 0 }],
  ])("shows the diff of a changed text file (%s)", (_case, overrides) => {
    expect(showsDiff({ ...FILE, ...overrides })).toBe(true);
  });

  test.each<[string, Partial<CiFileEntry>]>([
    ["a symbolic link", { kind: "symlink" }],
    ["a submodule", { kind: "submodule" }],
    ["binary", { binary: true }],
    [
      "only the mode",
      {
        added: 0,
        deleted: 0,
        modeChange: { before: "100644", after: "100755" },
      },
    ],
  ])("shows no diff for what a note tells (%s)", (_case, overrides) => {
    expect(showsDiff({ ...FILE, ...overrides })).toBe(false);
  });
});

describe("startsCollapsed", () => {
  test.each<[string, Partial<CiFileEntry>, boolean]>([
    ["small", {}, false],
    ["at the limit", { added: COLLAPSE_LINES, deleted: 0 }, false],
    ["over the limit", { added: COLLAPSE_LINES, deleted: 1 }, true],
    ["large", { large: true, added: null, deleted: null }, true],
    ["unknown counts", { added: null, deleted: null }, true],
  ])("collapses a large diff (%s)", (_case, overrides, collapsed) => {
    expect(startsCollapsed({ ...FILE, ...overrides })).toBe(collapsed);
  });
});
