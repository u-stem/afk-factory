import { describe, expect, test } from "bun:test";

import {
  agentPath,
  checkTools,
  findTool,
  refreshToolPaths,
} from "@/cli/service/tools";

// 実行できるファイルの集まりを、偽の `isExecutable` にする。ファイルには触れない。
function executables(...paths: readonly string[]) {
  const set = new Set(paths);
  return async (path: string) => set.has(path);
}

describe("agentPath", () => {
  test("removes the entries under mise installs", () => {
    expect(
      agentPath("/a/mise/installs/bun/1/bin:/usr/bin:/b/mise/installs/x"),
    ).toBe("/usr/bin");
  });

  test("keeps the shims", () => {
    expect(agentPath("/a/mise/shims:/usr/bin")).toBe("/a/mise/shims:/usr/bin");
  });
});

describe("refreshToolPaths", () => {
  const INSTALLS = "/a/mise/installs";

  test.each([
    [
      "replaces the folder of an older version in place",
      `/x:${INSTALLS}/gh/1/bin:/usr/bin`,
      [`${INSTALLS}/gh/2/bin`],
      `/x:${INSTALLS}/gh/2/bin:/usr/bin`,
    ],
    [
      "replaces a folder whose layout changed",
      `${INSTALLS}/gh/1/gh_1/bin:/usr/bin`,
      [`${INSTALLS}/gh/2/.mise-bins`],
      `${INSTALLS}/gh/2/.mise-bins:/usr/bin`,
    ],
    [
      "puts every folder of the tool where its first one was",
      `${INSTALLS}/x/1/bin:/usr/bin:${INSTALLS}/x/1/sbin`,
      [`${INSTALLS}/x/2/bin`, `${INSTALLS}/x/2/sbin`],
      `${INSTALLS}/x/2/bin:${INSTALLS}/x/2/sbin:/usr/bin`,
    ],
    [
      "keeps a tool that mise does not list",
      `${INSTALLS}/old/1:/usr/bin`,
      [`${INSTALLS}/gh/2/bin`],
      `${INSTALLS}/old/1:/usr/bin`,
    ],
    [
      "does not mix up tools whose names start alike",
      `${INSTALLS}/gh-dash/1:/usr/bin`,
      [`${INSTALLS}/gh/2/bin`],
      `${INSTALLS}/gh-dash/1:/usr/bin`,
    ],
    [
      "keeps the shims and the folders outside mise",
      "/a/mise/shims:/opt/gh/bin",
      [`${INSTALLS}/gh/2/bin`],
      "/a/mise/shims:/opt/gh/bin",
    ],
    [
      "keeps an entry that names no version",
      `${INSTALLS}/gh:/usr/bin`,
      [`${INSTALLS}/gh/2/bin`],
      `${INSTALLS}/gh:/usr/bin`,
    ],
    [
      "ignores a listed folder outside mise installs",
      `${INSTALLS}/gh/1/bin`,
      ["/opt/gh/bin"],
      `${INSTALLS}/gh/1/bin`,
    ],
  ])("%s", (_case, path, binPaths, expected) => {
    expect(refreshToolPaths(path, binPaths)).toBe(expected);
  });
});

describe("findTool", () => {
  test("finds a tool in the first entry that has it", async () => {
    expect(
      await findTool("git", "/a:/b:/c", executables("/b/git", "/c/git")),
    ).toBe("/b/git");
  });

  test("gives nothing when no entry has the tool", async () => {
    expect(await findTool("git", "/a:/b", executables())).toBeUndefined();
  });

  test("skips empty and relative entries", async () => {
    expect(
      await findTool("git", ":bin:/a", executables("bin/git", "git", "/a/git")),
    ).toBe("/a/git");
  });
});

describe("checkTools", () => {
  const ALL = executables(
    "/bin/claude",
    "/bin/gh",
    "/bin/git",
    "/bin/betterleaks",
    "/bin/caffeinate",
    "/bin/ps",
  );

  test("finds nothing to report when every tool is there", async () => {
    expect(await checkTools("/bin", ALL)).toEqual({
      missing: [],
      missingForAgents: [],
      warnings: [],
    });
  });

  test("lists the required tools that are missing", async () => {
    expect(
      await checkTools("/bin", executables("/bin/git", "/bin/betterleaks")),
    ).toMatchObject({ missing: ["claude", "gh"] });
  });

  test("warns about optional tools that are missing", async () => {
    expect(
      await checkTools(
        "/bin",
        executables("/bin/claude", "/bin/gh", "/bin/git"),
      ),
    ).toMatchObject({ warnings: ["betterleaks", "caffeinate", "ps"] });
  });

  test("lists the tools that agents cannot see", async () => {
    const path = "/x/mise/installs/claude/1/bin:/bin";

    expect(
      await checkTools(
        path,
        executables(
          "/x/mise/installs/claude/1/bin/claude",
          "/bin/gh",
          "/bin/git",
          "/bin/betterleaks",
          "/bin/caffeinate",
          "/bin/ps",
        ),
      ),
    ).toMatchObject({ missing: [], missingForAgents: ["claude"] });
  });

  test("does not list a tool as hidden when it is missing altogether", async () => {
    expect(
      await checkTools("/bin", executables("/bin/gh", "/bin/git")),
    ).toMatchObject({ missing: ["claude"], missingForAgents: [] });
  });
});
