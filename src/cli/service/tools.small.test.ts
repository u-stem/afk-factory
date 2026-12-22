import { describe, expect, test } from "bun:test";

import { agentPath, checkTools, findTool } from "@/cli/service/tools";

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
