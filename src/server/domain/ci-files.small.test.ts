import { describe, expect, test } from "bun:test";

import {
  ABSENT_MODE,
  type CiFileKind,
  ciLinkTargets,
  entryKind,
  isCiFile,
  pushApproved,
  type PushHold,
  SUBMODULE_MODE,
  SYMLINK_MODE,
  type SymlinkEntry,
  type TreeChange,
} from "@/server/domain/ci-files";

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

  test.each([
    ["the target file", "scripts/deploy.yml", "scripts/deploy.yml", true],
    [
      "the target in another case",
      "scripts/deploy.yml",
      "Scripts/Deploy.yml",
      true,
    ],
    ["a file below a target folder", "ci", "ci/build.sh", true],
    ["any file below the root", "", "src/index.ts", true],
    ["a longer name", "scripts/deploy.yml", "scripts/deploy.yml.bak", false],
    ["a folder with a longer name", "ci", "cic/build.sh", false],
  ])(
    "uses the targets of the CI links (%s)",
    (_case, target, path, expected) => {
      expect(isCiFile(change(path), new Set([target]))).toBe(expected);
    },
  );
});

describe("ciLinkTargets", () => {
  test.each([
    [
      "a workflow linked to a script",
      {
        path: ".github/workflows/deploy.yml",
        target: "../../scripts/deploy.yml",
      },
      ["scripts/deploy.yml"],
    ],
    [
      "the workflows folder linked to another folder",
      { path: ".github/workflows", target: "../ci" },
      ["ci"],
    ],
    [
      "an action linked inside its folder",
      { path: "tools/action.yml", target: "./real/action.yml" },
      ["tools/real/action.yml"],
    ],
    [
      "upper case",
      { path: ".github/workflows/A.yml", target: "../../Scripts/A.yml" },
      ["scripts/a.yml"],
    ],
    ["a link to the root", { path: ".github/workflows", target: ".." }, [""]],
    [
      "an absolute target",
      { path: ".github/workflows/x.yml", target: "/etc/hosts" },
      [""],
    ],
    [
      "a target outside the repository",
      { path: ".github/workflows/x.yml", target: "../../../outside" },
      [""],
    ],
    ["a link outside the CI paths", { path: "src/link", target: "other" }, []],
  ])("resolves the targets of the CI links (%s)", (_case, link, expected) => {
    expect([...ciLinkTargets([link])]).toEqual(expected);
  });

  test.each<[string, readonly SymlinkEntry[], string[]]>([
    [
      "the .github folder linked elsewhere",
      [{ path: ".github", target: "config/gh" }],
      ["config/gh"],
    ],
    [
      "the .github folder in upper case",
      [{ path: ".GitHub", target: "Config/GH" }],
      ["config/gh"],
    ],
    [
      "a chain of two links",
      [
        { path: ".github/workflows/a.yml", target: "../../x/b" },
        { path: "x/b", target: "c.yml" },
      ],
      ["x/b", "x/c.yml"],
    ],
    [
      "a link below a linked folder",
      [
        { path: ".github/workflows", target: "../ci" },
        { path: "ci/deep", target: "../out" },
      ],
      ["ci", "out"],
    ],
    [
      "a cycle",
      [
        { path: ".github/workflows/a.yml", target: "../../x" },
        { path: "x", target: "y" },
        { path: "y", target: "x" },
      ],
      ["x", "y"],
    ],
    [
      "a chain through an absolute target",
      [
        { path: ".github/workflows/a.yml", target: "../../x" },
        { path: "x", target: "/etc/hosts" },
      ],
      ["", "x"],
    ],
  ])("follows the links (%s)", (_case, links, expected) => {
    expect([...ciLinkTargets(links)].sort()).toEqual(expected);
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
