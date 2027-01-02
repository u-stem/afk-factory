import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { placeFakeCommand } from "@tools/test-support/fake-command.test-support";

import { createCodexLogin } from "@/server/infrastructure/agent/codex-login";

const LOGIN_DIR = "/data/codex";
const PLACES = { emptyGhConfig: "/data/gh-empty", runsDir: "/data/runs" };

let folder: string;

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "codex-login-"));
});

afterEach(() => {
  rmSync(folder, { recursive: true, force: true });
});

// 本物の codex には触れない。ログインのフォルダを指して呼ばれなければ、9 で終わる。
function check(exitCode: number): Promise<boolean> {
  const command = join(folder, "codex");
  placeFakeCommand(
    command,
    `[ "$*" = "login status" ] && [ "$CODEX_HOME" = "${LOGIN_DIR}" ] && exit ${exitCode}
exit 9`,
  );
  return createCodexLogin({
    command,
    loginDir: LOGIN_DIR,
    env: { PATH: "/usr/bin:/bin" },
    ...PLACES,
  }).check();
}

test("is true when codex is logged in", async () => {
  expect(await check(0)).toBe(true);
});

test("is false when codex is logged out", async () => {
  expect(await check(1)).toBe(false);
});

test("gives the command that logs in to the folder of the factory", () => {
  const login = createCodexLogin({
    command: "codex",
    loginDir: "/data/my codex",
    env: {},
    ...PLACES,
  });

  expect(login.loginCommand()).toBe("CODEX_HOME='/data/my codex' codex login");
});

test("is false when codex is missing", async () => {
  expect(
    await createCodexLogin({
      command: join(folder, "missing"),
      loginDir: LOGIN_DIR,
      env: {},
      ...PLACES,
    }).check(),
  ).toBe(false);
});

// 起動(`codexEnv`)は、mise が版ごとに入れるフォルダを PATH から外す。確かめだけが通ると、どのレビューも始められずに失敗する。
test("is false when codex is only where a launch would not find it", async () => {
  const installs = join(folder, "mise/installs/codex/0.180.0/bin");
  mkdirSync(installs, { recursive: true });
  placeFakeCommand(join(installs, "codex"), "exit 0");

  expect(
    await createCodexLogin({
      command: "codex",
      loginDir: LOGIN_DIR,
      env: { PATH: `${installs}:/usr/bin:/bin` },
      ...PLACES,
    }).check(),
  ).toBe(false);
});
