import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { placeFakeCommand } from "@tools/test-support/fake-command.test-support";

import { placeGuard } from "./run-reads";

let folder: string;
let reached: string;
let command: string;

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "afk-contract-guard-"));
  reached = join(folder, "reached");
  const target = join(folder, "real-gh");
  placeFakeCommand(target, `: > '${reached}'\nprintf '{"ok":true}'`);
  command = placeGuard(folder, target).command;
});

afterEach(() => {
  rmSync(folder, { recursive: true, force: true });
});

async function run(args: readonly string[]) {
  const child = Bun.spawn([command, ...args], {
    stdout: "pipe",
    stderr: "ignore",
  });
  const [stdout, exitCode] = await Promise.all([
    new Response(child.stdout).text(),
    child.exited,
  ]);
  return { stdout, exitCode };
}

describe("the guard in front of gh", () => {
  test("does not run gh for a call that writes", async () => {
    await run(["pr", "close", "1", "-R", "acme/blog"]);

    expect(existsSync(reached)).toBe(false);
  });

  test("passes the answer of a read through", async () => {
    const answer = await run(["api", "repos/acme/blog"]);

    expect(answer).toEqual({ stdout: '{"ok":true}', exitCode: 0 });
  });
});
