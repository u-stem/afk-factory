import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { placeFakeCommand } from "@tools/test-support/fake-command.test-support";

import { createGhTokenReader } from "@/server/infrastructure/gh/gh-token";

const TIMEOUT_MS = 10_000;

let folder: string;

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "gh-token-"));
});

afterEach(() => {
  rmSync(folder, { recursive: true, force: true });
});

function read(body: string) {
  return createGhTokenReader({
    command: placeFakeCommand(join(folder, "gh"), body),
    env: { PATH: "/usr/bin:/bin", GH_HOST: "ghe.example.test" },
    timeoutMs: TIMEOUT_MS,
  })();
}

describe("createGhTokenReader", () => {
  test("reads the token of the login for GitHub", async () => {
    const token = await read(
      `echo "$@ $GH_HOST" > "${folder}/args"; echo made-up`,
    );

    expect([token, readFileSync(join(folder, "args"), "utf8")]).toEqual([
      "made-up",
      "auth token --hostname github.com github.com\n",
    ]);
  });

  test.each([
    ["gh is not logged in", "echo no >&2; exit 1"],
    ["gh prints nothing", "exit 0"],
  ])("reads none when %s", async (_when, body) => {
    expect(await read(body)).toBeUndefined();
  });

  test("reads none when gh is missing", async () => {
    expect(
      await createGhTokenReader({
        command: join(folder, "missing"),
        env: {},
        timeoutMs: TIMEOUT_MS,
      })(),
    ).toBeUndefined();
  });
});
