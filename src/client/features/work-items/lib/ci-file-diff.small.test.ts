import { describe, expect, test } from "bun:test";

import type { CiFileEntry } from "@/client/features/work-items/api/work-items-api";
import {
  COLLAPSE_LINES,
  leavesHiddenCharacters,
  PRELOAD_FILES,
  preloadedFiles,
  showsDiff,
  startsCollapsed,
} from "@/client/features/work-items/lib/ci-file-diff";

const FILE: CiFileEntry = {
  path: ".github/workflows/ci.yml",
  shownPath: ".github/workflows/ci.yml",
  hasHiddenCharacters: false,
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

describe("leavesHiddenCharacters", () => {
  const text = { kind: "text", before: null, after: "a" } as const;

  test.each<
    [string, boolean, Parameters<typeof leavesHiddenCharacters>[1], boolean]
  >([
    ["in the path", true, undefined, true],
    ["in the content", false, { ...text, hasHiddenCharacters: true }, true],
    ["nowhere", false, { ...text, hasHiddenCharacters: false }, false],
    ["in a binary file", false, { kind: "binary" }, false],
    ["in a content not read yet", false, undefined, false],
  ])(
    "tells whether a character was marked (%s)",
    (_case, hasHiddenCharacters, content, expected) => {
      expect(leavesHiddenCharacters({ hasHiddenCharacters }, content)).toBe(
        expected,
      );
    },
  );
});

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

describe("preloadedFiles", () => {
  // パスだけが違う、小さなファイルを n 個作る。
  function smallFiles(n: number): CiFileEntry[] {
    return Array.from({ length: n }, (_, i) => ({
      ...FILE,
      path: `.github/workflows/${i}.yml`,
    }));
  }

  test("reads only the small files whose diff is shown open", () => {
    const files = [
      { ...FILE, path: "a.yml" },
      { ...FILE, path: "b.yml", kind: "symlink" as const },
      { ...FILE, path: "c.yml", added: COLLAPSE_LINES + 1 },
    ];

    expect(preloadedFiles(files).map((file) => file.path)).toEqual(["a.yml"]);
  });

  test("reads at most the first files", () => {
    const files = smallFiles(PRELOAD_FILES + 3);

    expect(preloadedFiles(files)).toEqual(files.slice(0, PRELOAD_FILES));
  });
});
