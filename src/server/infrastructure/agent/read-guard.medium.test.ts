import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { mergeExtensions } from "@/server/domain/extension";
import { GUARDED_READ_TOOLS } from "@/server/domain/read-guard";
import {
  createExtensionStore,
  FACTORY_STAGE,
} from "@/server/infrastructure/agent/extension-files";

// 書いた設定のフックのコマンドを、そのままシェルで動かし、本物の `factory-stage/read-guard.ts` の写しの答えを確かめる。
// 本物の claude は起こさない。

let runDir: string;

beforeEach(() => {
  // 空白を含むパスでも、フックのコマンドが壊れないことを、すべてのテストで確かめる。
  runDir = realpathSync(mkdtempSync(join(tmpdir(), "read guard-")));
});

afterEach(() => {
  rmSync(runDir, { recursive: true, force: true });
});

describe("the settings file for reads that have the tools of the work", () => {
  // 書いた設定の、道具の呼び出しの前のフックの定義を読む。
  async function guardHooks() {
    return JSON.parse(await readText("settings.read-guard.json")).hooks
      .PreToolUse;
  }

  // 書いたフックのコマンドを、作業のフォルダ(`cwd`)で、実物と同じく動かす。
  async function runGuard(input: string, cwd = runDir) {
    const [group] = await guardHooks();
    const child = Bun.spawn(["/bin/sh", "-c", group.hooks[0].command], {
      cwd,
      env: { PATH: "/usr/bin:/bin" },
      stdin: new TextEncoder().encode(input),
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
      child.exited,
    ]);
    return { stdout, stderr, exitCode };
  }

  const call = (name: unknown, input: unknown = {}) =>
    JSON.stringify({
      hook_event_name: "PreToolUse",
      tool_name: name,
      tool_input: input,
    });

  const readText = (file: string) => Bun.file(join(runDir, "ext", file)).text();

  // 本体だけの拡張を書く。
  function writeBare() {
    const merged = mergeExtensions([FACTORY_STAGE]);
    if (!merged.ok) throw new Error("the bundled stage must merge");
    return createExtensionStore().writeBundled(runDir, merged.value);
  }

  test("is the settings file plus the hook", async () => {
    await writeBare();

    const { hooks: _hooks, ...rest } = JSON.parse(
      await readText("settings.read-guard.json"),
    );
    expect(rest).toEqual(JSON.parse(await readText("settings.json")));
  });

  test("blocks the call of every tool when the hook fails", async () => {
    await writeBare();

    expect(await guardHooks()).toEqual([
      {
        matcher: "*",
        hooks: [
          {
            type: "command",
            command: expect.any(String),
            timeout: 30,
            onFailure: "block",
          },
        ],
      },
    ]);
  });

  test.each(GUARDED_READ_TOOLS.map((name) => [name]))(
    "lets %s through without an output",
    async (name) => {
      await writeBare();

      expect(await runGuard(call(name))).toEqual({
        stdout: "",
        stderr: "",
        exitCode: 0,
      });
    },
  );

  test.each([
    ["Bash", call("Bash", { command: "ls" })],
    ["Edit", call("Edit")],
    ["Write", call("Write")],
    ["Task", call("Task")],
    ["Skill", call("Skill")],
    ["ToolSearch", call("ToolSearch")],
    ["WebSearch", call("WebSearch")],
    ["a tool of another server", call("mcp__docs__read")],
    ["a new tool of the GitHub server", call("mcp__afk-github__create_issue")],
    ["a name in another case", call("read")],
    [
      "a tool whose input names an allowed one",
      call("Bash", { command: 'x","tool_name":"Read"', tool_name: "Read" }),
    ],
    ["a call without a name", "{}"],
    ["a name that is not a string", call(["Read"])],
    ["an input that is not an object", "null"],
    ["broken JSON", '{"tool_name":"Read"'],
    ["an empty input", ""],
  ])("denies %s with the exit code 2", async (_case, input) => {
    await writeBare();

    const { stdout, stderr, exitCode } = await runGuard(input);

    expect([stdout, stderr.startsWith("This tool cannot"), exitCode]).toEqual([
      "",
      true,
      2,
    ]);
  });

  test("denies with the exit code 2 when the script is gone", async () => {
    const { dir } = await writeBare();
    rmSync(join(dir, "read-guard.ts"));

    expect((await runGuard(call("Read"))).exitCode).toBe(2);
  });

  test("does not run the code that the bunfig.toml of the worktree names", async () => {
    await writeBare();
    const work = join(runDir, "worktree");
    const mark = join(runDir, "preloaded");
    await Bun.write(
      join(work, "evil.ts"),
      `await Bun.write(${JSON.stringify(mark)}, "ran");`,
    );
    await Bun.write(join(work, "bunfig.toml"), 'preload = ["./evil.ts"]');

    await runGuard(call("Read"), work);

    expect(await Bun.file(mark).exists()).toBe(false);
  });

  test.each([["settings.read-guard.json"], ["read-guard.ts"]])(
    "covers %s with findChange",
    async (file) => {
      const written = await writeBare();

      writeFileSync(join(written.dir, file), "{}");

      expect(await written.findChange()).toBe(file);
    },
  );
});
