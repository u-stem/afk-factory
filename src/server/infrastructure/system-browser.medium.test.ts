import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { placeFakeCommand } from "@tools/test-support/fake-command.test-support";

import { createSystemBrowser } from "@/server/infrastructure/system-browser";

// 本物の `open` は動かさない。偽のコマンドだけを渡す。

const URL_TO_OPEN = "http://127.0.0.1:23500/#sign-in=abc";

let folder = "";

beforeAll(async () => {
  folder = await mkdtemp(join(tmpdir(), "afk-system-browser-"));
  placeFakeCommand(
    join(folder, "open"),
    `printf '%s|%s' "$#" "$1" > '${folder}/args'`,
  );
  placeFakeCommand(join(folder, "broken"), "exit 1");
  placeFakeCommand(join(folder, "stuck"), "exec sleep 30");
});

afterAll(async () => {
  await rm(folder, { recursive: true, force: true });
});

describe("createSystemBrowser", () => {
  test("passes the URL to the command as one argument", async () => {
    await createSystemBrowser(join(folder, "open")).open(URL_TO_OPEN);

    expect(await readFile(join(folder, "args"), "utf8")).toBe(
      `1|${URL_TO_OPEN}`,
    );
  });

  test("says that it opened", async () => {
    const outcome = await createSystemBrowser(join(folder, "open")).open(
      URL_TO_OPEN,
    );

    expect(outcome).toBe("opened");
  });

  test.each([
    ["the command fails", "broken"],
    ["the command is missing", "nothing"],
    ["the command does not end in time", "stuck"],
  ])("says that it failed when %s", async (_case, name) => {
    const browser = createSystemBrowser(join(folder, name), { timeoutMs: 200 });

    expect(await browser.open(URL_TO_OPEN)).toBe("failed");
  });

  test("says that it cannot open without a command", async () => {
    expect(await createSystemBrowser(undefined).open(URL_TO_OPEN)).toBe(
      "unsupported",
    );
  });
});
