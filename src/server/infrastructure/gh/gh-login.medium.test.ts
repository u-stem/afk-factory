import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { placeFakeCommand } from "@tools/test-support/fake-command.test-support";

import { createGhLogin } from "@/server/infrastructure/gh/gh-login";
import { createProcessRegistry } from "@/server/infrastructure/process/process-registry";

// テストの上限。すぐ終わる偽の gh が、負荷が高くても間に合う長さにする。
const TIMEOUT_MS = 10_000;

let folder: string;

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "gh-login-"));
});

afterEach(() => {
  rmSync(folder, { recursive: true, force: true });
});

// 一時フォルダに、本文を実行する偽の gh を置き、そのパスを返す。実物の gh とネットワークには出ない。
function fakeGh(body: string): string {
  const path = join(folder, "gh");
  placeFakeCommand(path, body);
  return path;
}

function check(
  command: string,
  env: Record<string, string> = {},
  timeoutMs = TIMEOUT_MS,
) {
  return createGhLogin({ command, env, timeoutMs }).check();
}

describe("createGhLogin", () => {
  test("reports a logged-in gh", async () => {
    const command = fakeGh("exit 0");

    expect(await check(command)).toBe(true);
  });

  test.each([
    ["not logged in", "exit 1"],
    ["an unexpected exit code", "exit 2"],
  ])("reports a gh that is not logged in (%s)", async (_case, body) => {
    const command = fakeGh(body);

    expect(await check(command)).toBe(false);
  });

  test("reports a missing gh as not logged in", async () => {
    expect(await check(join(folder, "no-such-gh"))).toBe(false);
  });

  test("reports a gh that does not finish in time as not logged in", async () => {
    const command = fakeGh("sleep 30");

    expect(await check(command, {}, 100)).toBe(false);
  });

  test("stops gh when the registry stops every process", async () => {
    // 諦めるまでの時間を長くし、止まるのが登録のおかげだと分かるようにする。
    const registry = createProcessRegistry();
    const login = createGhLogin({
      command: fakeGh("exec sleep 30"),
      env: {},
      timeoutMs: 60_000,
      registry,
    });

    const pending = login.check();
    registry.stopAll();

    expect(await pending).toBe(false);
  });

  describe("telling why the login could not be confirmed", () => {
    async function told(
      command: string,
      env: Record<string, string> = {},
      timeoutMs = TIMEOUT_MS,
    ) {
      const failures: string[] = [];
      await createGhLogin({
        command,
        env,
        timeoutMs,
        onUnread: (failure) => failures.push(failure),
      }).check();
      return failures;
    }

    test.each([
      ["nothing for a login that works", "exit 0", []],
      [
        "a login that is not there",
        "echo 'You are not logged into any GitHub hosts.' >&2; exit 1",
        ["gh_unauthenticated"],
      ],
      [
        "a timeout that gh reports",
        "echo '  X Timeout trying to log in to github.com account me (keyring)' >&2; exit 1",
        ["gh_timeout"],
      ],
      [
        "a network that is cut",
        "echo 'error connecting to api.github.com' >&2; exit 1",
        ["gh_network"],
      ],
      ["an exit code that is not known", "exit 2", ["gh_unexpected"]],
    ])("tells %s", async (_case, body, failures) => {
      expect(await told(fakeGh(body))).toEqual(failures);
    });

    test("tells a token of the environment that GitHub rejects", async () => {
      const command = fakeGh("echo 'HTTP 401: Bad credentials' >&2; exit 1");

      expect(await told(command, { GH_TOKEN: "token-for-test" })).toEqual([
        "gh_token_rejected",
      ]);
    });

    test("tells a missing gh", async () => {
      expect(await told(join(folder, "no-such-gh"))).toEqual(["gh_missing"]);
    });

    test("tells a gh that does not finish in time", async () => {
      expect(await told(fakeGh("sleep 30"), {}, 100)).toEqual(["gh_timeout"]);
    });
  });

  test("asks for the state of the active github.com account", async () => {
    const command = fakeGh(`echo "$*" > "${folder}/args"`);

    await check(command);

    expect(readFileSync(join(folder, "args"), "utf8").trim()).toBe(
      "auth status --hostname github.com --active",
    );
  });

  test("gives gh the login variables of the server", async () => {
    const command = fakeGh(`echo "$GH_CONFIG_DIR" > "${folder}/config"`);

    await check(command, { GH_CONFIG_DIR: "/home/me/gh-config" });

    expect(readFileSync(join(folder, "config"), "utf8").trim()).toBe(
      "/home/me/gh-config",
    );
  });

  test("does not give gh the other variables of the server", async () => {
    const command = fakeGh(`echo "$ANTHROPIC_API_KEY" > "${folder}/key"`);

    await check(command, { ANTHROPIC_API_KEY: "secret" });

    expect(readFileSync(join(folder, "key"), "utf8").trim()).toBe("");
  });

  test("runs gh in the temporary folder, outside any repository", async () => {
    const command = fakeGh(`pwd -P > "${folder}/cwd"`);

    await check(command);

    expect(readFileSync(join(folder, "cwd"), "utf8").trim()).toBe(
      realpathSync(tmpdir()),
    );
  });
});
