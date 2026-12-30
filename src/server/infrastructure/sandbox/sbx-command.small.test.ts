import { describe, expect, test } from "bun:test";

import { VERSION_OVERRIDE_VARIABLE } from "@/server/infrastructure/git/version-override";
import {
  resolveSbxCommand,
  sandboxExecArgv,
  SBX_PATH_VARIABLE,
} from "@/server/infrastructure/sandbox/sbx-command";

describe("resolveSbxCommand", () => {
  test("finds the one of Homebrew", () => {
    const found = resolveSbxCommand({}, (path) => path.startsWith("/opt/"));

    expect(found).toBe("/opt/homebrew/bin/sbx");
  });

  test("is undefined when it is not installed", () => {
    expect(resolveSbxCommand({}, () => false)).toBeUndefined();
  });

  test("takes the given one first", () => {
    const env = { [SBX_PATH_VARIABLE]: "/fake/sbx" };

    expect(resolveSbxCommand(env, () => true)).toBe("/fake/sbx");
  });

  test("reads an empty path as not given", () => {
    const env = { [SBX_PATH_VARIABLE]: "" };

    expect(resolveSbxCommand(env, () => false)).toBeUndefined();
  });

  // 見本の画面に、利用者の VM を出さないため。
  test("does not look for the real one on a server with a fixed version", () => {
    const env = { [VERSION_OVERRIDE_VARIABLE]: "0.2.0" };

    expect(resolveSbxCommand(env, () => true)).toBeUndefined();
  });
});

describe("sandboxExecArgv", () => {
  test("wraps a command with its folder and its environment", () => {
    const argv = sandboxExecArgv(
      {
        command: "/bin/sbx",
        name: "afk-1",
        cwd: "/runs/1/worktree",
        envFromStdin: true,
      },
      ["/bin/sh", "-c", "bun test"],
    );

    expect(argv).toEqual([
      "/bin/sbx",
      "--no-input",
      "exec",
      "--no-progress",
      "--workdir",
      "/runs/1/worktree",
      "--env-file",
      "/dev/stdin",
      "afk-1",
      "/bin/sh",
      "-c",
      "bun test",
    ]);
  });

  test("adds nothing that was not asked for", () => {
    const argv = sandboxExecArgv(
      { command: "sbx", name: "afk-1", cwd: "/work" },
      ["true"],
    );

    expect(argv).toEqual([
      "sbx",
      "--no-input",
      "exec",
      "--no-progress",
      "--workdir",
      "/work",
      "afk-1",
      "true",
    ]);
  });

  test("runs a command as the administrator when asked", () => {
    const argv = sandboxExecArgv(
      { command: "sbx", name: "afk-1", cwd: "/work", asRoot: true },
      ["true"],
    );

    expect(argv.slice(-4)).toEqual(["--user", "root", "afk-1", "true"]);
  });
});
