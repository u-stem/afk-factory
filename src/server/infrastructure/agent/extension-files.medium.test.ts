import {
  afterEach,
  beforeEach,
  describe,
  expect,
  mock,
  spyOn,
  test,
} from "bun:test";
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";

import type { GitWorkspace } from "@/server/application/ports/git-workspace";
import {
  type MergedExtensions,
  mergeExtensions,
  type StageExtensions,
} from "@/server/domain/extension";
import {
  createExtensionStore,
  FACTORY_STAGE,
  readRepositoryStage,
} from "@/server/infrastructure/agent/extension-files";
import { createGitWorkspace } from "@/server/infrastructure/git/git-workspace";

// テストの上限。git はすぐ終わるが、負荷の高い CI でも間に合う長さにする。
const TIMEOUT_MS = 10_000;

const FULL_NAME = "acme/blog";

let folder: string;
let home: string;
let origin: string;
let seed: string;
let runDir: string;
let git: GitWorkspace;

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "extension-files-"));
  home = join(folder, "home");
  origin = join(folder, "origin.git");
  seed = join(folder, "seed");
  runDir = join(folder, "run");
  mkdirSync(home);
  mkdirSync(seed);
  mkdirSync(runDir);
  gitOk(["init", "--quiet", "--bare", "--initial-branch=trunk", origin]);
  git = createGitWorkspace({
    reposDir: join(folder, "repos"),
    env: { PATH: process.env.PATH ?? "", HOME: home },
    timeoutMs: TIMEOUT_MS,
    cloneUrl: () => pathToFileURL(origin).href,
  });
});

afterEach(() => {
  mock.restore();
  rmSync(folder, { recursive: true, force: true });
});

// テストの側で動かす git の環境。利用者の git の設定を読まず、書かない。
function testGitEnv(): Record<string, string> {
  return {
    PATH: process.env.PATH ?? "",
    HOME: home,
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_AUTHOR_NAME: "Test",
    GIT_AUTHOR_EMAIL: "test@example.com",
    GIT_COMMITTER_NAME: "Test",
    GIT_COMMITTER_EMAIL: "test@example.com",
  };
}

// テストの準備のために git を動かし、標準出力を返す。失敗したら、テストを止める。
function gitOk(args: readonly string[]): string {
  const result = Bun.spawnSync(["git", ...args], {
    cwd: folder,
    env: testGitEnv(),
  });
  if (result.exitCode !== 0) {
    throw new Error(`git ${args.join(" ")}: ${result.stderr.toString()}`);
  }
  return result.stdout.toString();
}

// origin に、`files` を1つのコミットにして足し、複製を最新にしてから、その SHA を返す。
// `gitlinks` は、パスからサブモジュールのコミットへの対応で、同じコミットに入れる。
// サブモジュールの中身は、複製から `cat-file` で読めない。
async function commitToOrigin(
  files: Readonly<Record<string, string>>,
  gitlinks: Readonly<Record<string, string>> = {},
): Promise<string> {
  for (const [path, content] of Object.entries(files)) {
    const target = join(seed, path);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, content);
  }
  const at = [`--git-dir=${origin}`, `--work-tree=${seed}`];
  gitOk([...at, "add", "--all"]);
  for (const [path, commit] of Object.entries(gitlinks)) {
    gitOk([
      ...at,
      "update-index",
      "--add",
      "--cacheinfo",
      `160000,${commit},${path}`,
    ]);
  }
  gitOk([...at, "commit", "--quiet", "--message", "change"]);
  const sha = gitOk([...at, "rev-parse", "HEAD"]).trim();
  const synced = await git.sync(FULL_NAME);
  expect(synced.ok).toBe(true);
  return sha;
}

// 読めない部品を記録に残すときの console.warn を黙らせ、呼び出しを調べられるようにする。
function silenceWarnings() {
  return spyOn(console, "warn").mockImplementation(() => {});
}

function jsonText(value: unknown): string {
  return JSON.stringify(value);
}

describe("FACTORY_STAGE", () => {
  test("is the factory stage with no pinned commit", () => {
    expect([FACTORY_STAGE.stage, FACTORY_STAGE.sha]).toEqual(["factory", null]);
  });

  test("asks the agent to leave push and pull requests to the factory", () => {
    expect(FACTORY_STAGE.instructions).toContain("push、PR の作成");
  });

  test("asks for the co-author trailer on every commit", () => {
    expect(FACTORY_STAGE.instructions).toContain(
      "Co-Authored-By: Claude <noreply@anthropic.com>",
    );
  });

  test("denies git push and gh", () => {
    expect(FACTORY_STAGE.deny).toEqual(["Bash(git push:*)", "Bash(gh:*)"]);
  });

  test("has no skills, agents, MCP servers, allowed rules or reserved names", () => {
    expect([
      FACTORY_STAGE.skills,
      FACTORY_STAGE.agents,
      FACTORY_STAGE.mcpServers,
      FACTORY_STAGE.allow,
      FACTORY_STAGE.reserved,
    ]).toEqual([[], [], {}, [], []]);
  });
});

describe("readRepositoryStage", () => {
  test("reads nothing from an empty repository", async () => {
    const sha = await commitToOrigin({ "README.md": "hello" });

    expect(await readRepositoryStage(git, FULL_NAME, sha)).toEqual({
      stage: "repository",
      sha,
      instructions: null,
      skills: [],
      agents: [],
      mcpServers: {},
      allow: [],
      deny: [],
      reserved: [],
    });
  });

  test("reads the root CLAUDE.md as instructions", async () => {
    const sha = await commitToOrigin({ "CLAUDE.md": "be careful" });

    expect((await readRepositoryStage(git, FULL_NAME, sha)).instructions).toBe(
      "be careful",
    );
  });

  test("does not read a nested CLAUDE.md", async () => {
    const sha = await commitToOrigin({ "sub/CLAUDE.md": "nested" });

    expect(
      (await readRepositoryStage(git, FULL_NAME, sha)).instructions,
    ).toBeNull();
  });

  test("reads skills by folder name", async () => {
    const sha = await commitToOrigin({
      ".claude/skills/lint/SKILL.md": "lint",
      ".claude/skills/lint/scripts/run.sh": "echo",
      ".claude/skills/review/SKILL.md": "review",
    });

    expect((await readRepositoryStage(git, FULL_NAME, sha)).skills).toEqual([
      { name: "lint", source: ".claude/skills/lint" },
      { name: "review", source: ".claude/skills/review" },
    ]);
  });

  test("ignores a skill folder without SKILL.md", async () => {
    const sha = await commitToOrigin({
      ".claude/skills/draft/notes.md": "notes",
      ".claude/skills/loose.md": "loose",
    });

    expect((await readRepositoryStage(git, FULL_NAME, sha)).skills).toEqual([]);
  });

  test("reads agents by file name without the extension", async () => {
    const sha = await commitToOrigin({
      ".claude/agents/reviewer.md": "review",
      ".claude/agents/notes.txt": "not an agent",
      ".claude/agents/team/lead.md": "nested",
    });

    expect((await readRepositoryStage(git, FULL_NAME, sha)).agents).toEqual([
      { name: "reviewer", source: ".claude/agents/reviewer.md" },
    ]);
  });

  test("reads the servers of .mcp.json", async () => {
    const sha = await commitToOrigin({
      ".mcp.json": jsonText({
        mcpServers: { docs: { command: "docs-server" } },
      }),
    });

    expect((await readRepositoryStage(git, FULL_NAME, sha)).mcpServers).toEqual(
      { docs: { command: "docs-server" } },
    );
  });

  test("reads the permissions of .claude/settings.json", async () => {
    const sha = await commitToOrigin({
      ".claude/settings.json": jsonText({
        permissions: { allow: ["Bash(bun test:*)"], deny: ["Read(.env)"] },
      }),
    });

    const stage = await readRepositoryStage(git, FULL_NAME, sha);

    expect([stage.allow, stage.deny]).toEqual([
      ["Bash(bun test:*)"],
      ["Read(.env)"],
    ]);
  });

  test("does not read keys other than permissions from .claude/settings.json", async () => {
    const sha = await commitToOrigin({
      ".claude/settings.json": jsonText({
        hooks: { PreToolUse: [] },
        env: { ANTHROPIC_BASE_URL: "http://example.invalid" },
        model: "other",
      }),
    });

    const stage = await readRepositoryStage(git, FULL_NAME, sha);

    expect([stage.allow, stage.deny]).toEqual([[], []]);
  });

  test("treats an unreadable .mcp.json as having no MCP servers", async () => {
    silenceWarnings();
    const sha = await commitToOrigin({ ".mcp.json": "{ broken" });

    expect((await readRepositoryStage(git, FULL_NAME, sha)).mcpServers).toEqual(
      {},
    );
  });

  test("treats a .mcp.json with an unexpected shape as having no MCP servers", async () => {
    silenceWarnings();
    const sha = await commitToOrigin({
      ".mcp.json": jsonText({ mcpServers: ["docs"] }),
    });

    expect((await readRepositoryStage(git, FULL_NAME, sha)).mcpServers).toEqual(
      {},
    );
  });

  test("treats an unreadable .claude/settings.json as having no permissions", async () => {
    silenceWarnings();
    const sha = await commitToOrigin({ ".claude/settings.json": "not json" });

    const stage = await readRepositoryStage(git, FULL_NAME, sha);

    expect([stage.allow, stage.deny]).toEqual([[], []]);
  });

  test("keeps reading the other parts when one part is unreadable", async () => {
    silenceWarnings();
    const sha = await commitToOrigin({
      ".mcp.json": "{ broken",
      "CLAUDE.md": "still read",
    });

    expect((await readRepositoryStage(git, FULL_NAME, sha)).instructions).toBe(
      "still read",
    );
  });

  test("records an unreadable part in the warning log", async () => {
    const warn = silenceWarnings();
    const sha = await commitToOrigin({ ".mcp.json": "{ broken" });

    await readRepositoryStage(git, FULL_NAME, sha);

    expect(warn.mock.calls[0]?.[0]).toContain(
      `Ignoring unreadable .mcp.json in ${FULL_NAME} at ${sha}`,
    );
  });

  test("does not warn about a missing file", async () => {
    const warn = silenceWarnings();
    const sha = await commitToOrigin({ "README.md": "hello" });

    await readRepositoryStage(git, FULL_NAME, sha);

    expect(warn).not.toHaveBeenCalled();
  });
});

// 段1と、`files` を置いた段3を重ねる。
async function mergedWith(
  files: Readonly<Record<string, string>>,
  gitlinks: Readonly<Record<string, string>> = {},
): Promise<{ merged: MergedExtensions; sha: string }> {
  const sha = await commitToOrigin(files, gitlinks);
  const repository = await readRepositoryStage(git, FULL_NAME, sha);
  const merged = mergeExtensions([FACTORY_STAGE, repository]);
  if (!merged.ok) throw new Error("the stages should merge");
  return { merged: merged.value, sha };
}

function writeExtensions(merged: MergedExtensions, sha: string) {
  return createExtensionStore().write(runDir, merged, {
    git,
    fullName: FULL_NAME,
    sha,
  });
}

// 失敗する Promise の、エラーの文を返す。
function failureMessage(promise: Promise<unknown>): Promise<string> {
  return promise.then(
    () => "",
    (error: unknown) => (error instanceof Error ? error.message : ""),
  );
}

function readText(...path: string[]): Promise<string> {
  return Bun.file(join(runDir, "ext", ...path)).text();
}

describe("createExtensionStore", () => {
  test("returns the folder it wrote to", async () => {
    const { merged, sha } = await mergedWith({ "README.md": "hello" });

    expect((await writeExtensions(merged, sha)).dir).toBe(join(runDir, "ext"));
  });

  test("writes the merged instructions", async () => {
    const { merged, sha } = await mergedWith({ "CLAUDE.md": "repo rules" });

    await writeExtensions(merged, sha);

    expect(await readText("instructions.md")).toBe(merged.instructions);
  });

  test("writes the settings with the permissions and the attribution", async () => {
    const { merged, sha } = await mergedWith({
      ".claude/settings.json": jsonText({
        permissions: { allow: ["Bash(bun test:*)"] },
      }),
    });

    await writeExtensions(merged, sha);

    expect(JSON.parse(await readText("settings.json"))).toEqual({
      permissions: {
        allow: ["Bash(bun test:*)"],
        deny: ["Bash(git push:*)", "Bash(gh:*)"],
      },
      attribution: {
        commit: "Co-Authored-By: Claude <noreply@anthropic.com>",
        pr: "",
      },
    });
  });

  test("writes the MCP servers", async () => {
    const { merged, sha } = await mergedWith({
      ".mcp.json": jsonText({
        mcpServers: { docs: { command: "docs-server" } },
      }),
    });

    await writeExtensions(merged, sha);

    expect(JSON.parse(await readText("mcp.json"))).toEqual({
      mcpServers: { docs: { command: "docs-server" } },
    });
  });

  test("writes an MCP config even when there are no servers", async () => {
    const { merged, sha } = await mergedWith({ "README.md": "hello" });

    await writeExtensions(merged, sha);

    expect(JSON.parse(await readText("mcp.json"))).toEqual({ mcpServers: {} });
  });

  test("writes the plugin manifest", async () => {
    const { merged, sha } = await mergedWith({ "README.md": "hello" });

    await writeExtensions(merged, sha);

    expect(
      JSON.parse(await readText("plugin", ".claude-plugin", "plugin.json")),
    ).toEqual({ name: "afk" });
  });

  test("copies every file of a skill, nested ones too", async () => {
    const { merged, sha } = await mergedWith({
      ".claude/skills/lint/SKILL.md": "lint skill",
      ".claude/skills/lint/scripts/run.sh": "echo lint",
    });

    await writeExtensions(merged, sha);

    expect([
      await readText("plugin", "skills", "lint", "SKILL.md"),
      await readText("plugin", "skills", "lint", "scripts", "run.sh"),
    ]).toEqual(["lint skill", "echo lint"]);
  });

  test("copies an agent into the plugin", async () => {
    const { merged, sha } = await mergedWith({
      ".claude/agents/reviewer.md": "review agent",
    });

    await writeExtensions(merged, sha);

    expect(await readText("plugin", "agents", "reviewer.md")).toBe(
      "review agent",
    );
  });

  test("skips a submodule entry that has no readable content", async () => {
    const { merged, sha } = await mergedWith(
      { ".claude/skills/lint/SKILL.md": "lint skill" },
      { ".claude/skills/lint/vendored": "1".repeat(40) },
    );

    await writeExtensions(merged, sha);

    expect(
      readdirSync(join(runDir, "ext", "plugin", "skills", "lint")),
    ).toEqual(["SKILL.md"]);
  });

  test("expects what it wrote, with bare names for the plugin parts", async () => {
    const { merged, sha } = await mergedWith({
      ".claude/skills/lint/SKILL.md": "lint skill",
      ".claude/agents/reviewer.md": "review agent",
      ".mcp.json": jsonText({ mcpServers: { docs: {} } }),
    });

    expect((await writeExtensions(merged, sha)).expected).toEqual({
      tools: [
        "Task",
        "Bash",
        "Edit",
        "Read",
        "Write",
        "Skill",
        "ToolSearch",
        "WebSearch",
      ],
      mcpServers: ["docs"],
      pluginName: "afk",
      skills: ["lint"],
      agents: ["reviewer"],
      permissionMode: "bypassPermissions",
    });
  });

  test("refuses a skill that does not come from the repository", async () => {
    const stage: StageExtensions = {
      ...FACTORY_STAGE,
      skills: [{ name: "bundled", source: "bundled/skill" }],
    };
    const merged = mergeExtensions([stage]);
    if (!merged.ok) throw new Error("the stage should merge");

    expect(
      await failureMessage(writeExtensions(merged.value, "0".repeat(40))),
    ).toContain("Cannot read skill bundled from the factory stage");
  });

  test("refuses an agent that does not come from the repository", async () => {
    const stage: StageExtensions = {
      ...FACTORY_STAGE,
      agents: [{ name: "bundled", source: "bundled/agent.md" }],
    };
    const merged = mergeExtensions([stage]);
    if (!merged.ok) throw new Error("the stage should merge");

    expect(
      await failureMessage(writeExtensions(merged.value, "0".repeat(40))),
    ).toContain("Cannot read agent bundled from the factory stage");
  });
});
