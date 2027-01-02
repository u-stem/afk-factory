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

// 本物の codex には触れない。ログインのフォルダを指して `login status` で呼ばれたときだけ、`script` を動かす。
function setUp(script: string, timeoutMs = 10_000) {
  const command = join(folder, "codex");
  place(script);
  const logs: string[] = [];
  const login = createCodexLogin({
    command,
    loginDir: LOGIN_DIR,
    env: { PATH: "/usr/bin:/bin" },
    timeoutMs,
    log: (message) => logs.push(message),
    ...PLACES,
  });
  return { login, logs };
}

function place(script: string) {
  placeFakeCommand(
    join(folder, "codex"),
    `[ "$*" = "login status" ] && [ "$CODEX_HOME" = "${LOGIN_DIR}" ] || exit 9
${script}`,
  );
}

test.each([
  ["logged in", "exit 0", "logged_in"],
  ["logged out", "exit 1", "logged_out"],
] as const)(
  "answers that codex is %s, and writes nothing",
  async (_case, script, state) => {
    const { login, logs } = setUp(script);

    expect([await login.check(), logs]).toEqual([state, []]);
  },
);

test.each([
  ["ends in another way", "exit 2", 10_000, "codex ended with 2"],
  ["does not end", "sleep 60", 200, "codex did not end in time"],
])(
  "is unread and writes the cause when codex %s",
  async (_case, script, timeoutMs, cause) => {
    const { login, logs } = setUp(script, timeoutMs);

    expect([await login.check(), logs]).toEqual([
      "unread",
      [`Could not read the login of codex: ${cause}`],
    ]);
  },
);

// 着手の確かめは、15秒ごとに来る。
test("writes the same cause once, until the login can be read again", async () => {
  const { login, logs } = setUp("exit 2");
  await login.check();
  await login.check();
  const first = logs.length;
  place("exit 1");
  await login.check();
  place("exit 2");

  await login.check();

  expect([first, logs.length]).toEqual([1, 2]);
});

// 起動(`codexEnv`)は、mise が版ごとに入れるフォルダを PATH から外す。確かめだけが通ると、どのレビューも始められずに失敗する。
test("is missing when codex is only where a launch would not find it", async () => {
  const installs = join(folder, "mise/installs/codex/0.180.0/bin");
  mkdirSync(installs, { recursive: true });
  placeFakeCommand(join(installs, "codex"), "exit 0");
  const logs: string[] = [];
  const login = createCodexLogin({
    command: "codex",
    loginDir: LOGIN_DIR,
    env: { PATH: `${installs}:/usr/bin:/bin` },
    timeoutMs: 10_000,
    log: (message) => logs.push(message),
    ...PLACES,
  });

  expect([await login.check(), logs]).toEqual([
    "missing",
    ["Could not read the login of codex: codex was not found in PATH"],
  ]);
});

test("gives the command that logs in to the folder of the factory", () => {
  const login = createCodexLogin({
    command: "codex",
    loginDir: "/data/my codex",
    env: {},
    timeoutMs: 10_000,
    log: () => {},
    ...PLACES,
  });

  expect(login.loginCommand()).toBe("CODEX_HOME='/data/my codex' codex login");
});
