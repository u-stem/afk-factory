import { describe, expect, test } from "bun:test";

import type { CiFileEntry } from "@/client/features/work-items/api/work-items-api";
import {
  changeLabel,
  CI_FILES_STALE_MESSAGE,
  diffRegionLabel,
  fileNote,
  lineCounts,
  omittedText,
  pushConflictMessage,
} from "@/client/features/work-items/lib/ci-file-text";
import { APPROVAL_WORKTREE_MISSING_MESSAGE } from "@/shared/gate-review";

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

describe("changeLabel", () => {
  test.each([
    ["added", "追加"],
    ["modified", "変更"],
    ["deleted", "削除"],
  ] as const)("names the change (%s)", (change, label) => {
    expect(changeLabel(change)).toBe(label);
  });
});

describe("lineCounts", () => {
  test("shows the added and deleted lines with their signs", () => {
    expect(lineCounts(FILE)?.text).toBe("+3 −1");
  });

  test("reads the counts as words", () => {
    expect(lineCounts(FILE)?.label).toBe("3行を追加し、1行を削除しました");
  });

  test.each<[string, Partial<CiFileEntry>]>([
    ["no added", { added: null }],
    ["no deleted", { deleted: null }],
  ])("shows nothing without the counts (%s)", (_case, overrides) => {
    expect(lineCounts({ ...FILE, ...overrides })).toBeUndefined();
  });
});

describe("fileNote", () => {
  test.each<[string, Partial<CiFileEntry>, string | undefined]>([
    ["a text file", {}, undefined],
    ["binary", { binary: true }, "バイナリのファイルです"],
    [
      "a symbolic link",
      { kind: "symlink", link: { before: "../a.yml", after: null } },
      "シンボリックリンクです（../a.yml → なし）",
    ],
    [
      "a submodule",
      {
        kind: "submodule",
        submodule: { before: null, after: "1234567890abcdef" },
      },
      "サブモジュールです（なし → 1234567）",
    ],
    [
      "the executable bit",
      {
        modeChange: { before: "100644", after: "100755" },
        added: 0,
        deleted: 0,
      },
      "実行の権限が変わりました（100644 → 100755）",
    ],
    [
      "another mode",
      { modeChange: { before: "100644", after: "120000" } },
      "ファイルの種類が変わりました（100644 → 120000）",
    ],
  ])("tells what cannot be shown as a diff (%s)", (_case, overrides, note) => {
    expect(fileNote({ ...FILE, ...overrides })).toBe(note);
  });
});

describe("omittedText", () => {
  test("counts the files left out", () => {
    expect(omittedText(3)).toBe("ほかに3ファイルあります");
  });
});

describe("pushConflictMessage", () => {
  const SHOWN = "b".repeat(40);

  test("tells nothing once the run is no longer held", () => {
    expect(pushConflictMessage(SHOWN, undefined)).toBeUndefined();
  });

  test("asks to check again when the held commit has changed", () => {
    expect(pushConflictMessage(SHOWN, { head: "c".repeat(40) })).toBe(
      CI_FILES_STALE_MESSAGE,
    );
  });

  test("tells that the work folder is gone when the held commit is the same", () => {
    expect(pushConflictMessage(SHOWN, { head: SHOWN })).toBe(
      APPROVAL_WORKTREE_MISSING_MESSAGE,
    );
  });
});

describe("diffRegionLabel", () => {
  test("names the diff with the path", () => {
    expect(diffRegionLabel(".github/workflows/ci.yml")).toBe(
      ".github/workflows/ci.yml の差分",
    );
  });
});
