import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { placeFakeCommand } from "./fake-command.test-support";

let folder: string;

beforeEach(() => {
  // 空白を含むパスでも、本文を見つけられることを、どのテストでも確かめる。
  folder = mkdtempSync(join(tmpdir(), "fake command-"));
});

afterEach(() => {
  rmSync(folder, { recursive: true, force: true });
});

function run(command: string, args: readonly string[] = []) {
  const result = Bun.spawnSync([command, ...args]);
  return { stdout: result.stdout.toString(), exitCode: result.exitCode };
}

describe("placeFakeCommand", () => {
  test("passes the arguments and the exit code through", () => {
    const command = placeFakeCommand(
      join(folder, "gh"),
      `printf '[%s]' "$@"; exit 3`,
    );

    expect(run(command, ["a b", "", "*"])).toEqual({
      stdout: "[a b][][*]",
      exitCode: 3,
    });
  });

  test("finds the body when the command is found through PATH", () => {
    placeFakeCommand(join(folder, "gh"), "echo found");

    const result = Bun.spawnSync(["/bin/sh", "-c", "gh"], {
      env: { PATH: folder },
    });

    expect(result.stdout.toString()).toBe("found\n");
  });

  test("shows the placed path as the name of the command", () => {
    const command = placeFakeCommand(join(folder, "gh"), `printf %s "$0"`);

    expect(run(command).stdout).toBe(command);
  });

  test("keeps two commands in one folder apart", () => {
    const gh = placeFakeCommand(join(folder, "gh"), "echo gh");
    const git = placeFakeCommand(join(folder, "git"), "echo git");

    expect([run(gh).stdout, run(git).stdout]).toEqual(["gh\n", "git\n"]);
  });

  test("replaces the body of a command that was already placed", () => {
    placeFakeCommand(join(folder, "gh"), "echo old");
    const command = placeFakeCommand(join(folder, "gh"), "echo new");

    expect(run(command).stdout).toBe("new\n");
  });
});
