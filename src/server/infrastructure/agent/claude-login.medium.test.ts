import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { placeFakeCommand } from "@tools/test-support/fake-command.test-support";

import { createClaudeLogin } from "@/server/infrastructure/agent/claude-login";
import type { ProcessRegistry } from "@/server/infrastructure/process/process-registry";

const LOGIN_DIR = "/data/claude";

let folder: string;

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "claude-login-"));
});

afterEach(() => {
  rmSync(folder, { recursive: true, force: true });
});

// 一時フォルダに、本文を実行する偽の claude を置き、そのパスを返す。本物の claude には触れない。
function fakeClaude(body: string): string {
  const path = join(folder, "claude");
  placeFakeCommand(path, body);
  return path;
}

// `auth status --json` を、ファクトリーのログインのフォルダで呼ばれたときだけ `json` を出す偽の claude の本文。
// 呼び方が違えば、何も出さずに失敗する。
function statusOf(json: unknown): string {
  return [
    `if [ "$*" = "auth status --json" ] && [ "$CLAUDE_CONFIG_DIR" = "${LOGIN_DIR}" ]; then`,
    `  printf '%s\\n' '${JSON.stringify(json)}'`,
    "  exit 0",
    "fi",
    "exit 9",
  ].join("\n");
}

function login(command: string, timeoutMs?: number) {
  return createClaudeLogin({
    command,
    loginDir: LOGIN_DIR,
    env: { PATH: "/usr/bin:/bin", HOME: "/home/me", GH_TOKEN: "secret" },
    clock: { now: () => new Date("2026-12-03T09:00:00.000Z") },
  }).login(timeoutMs);
}

// 偽の claude のシェルが自分で足す変数。login が渡したものではないので、比べない。
const SHELL_VARIABLES = new Set(["PWD", "SHLVL", "_"]);

function writtenEnv(): Record<string, string> {
  return Object.fromEntries(
    readFileSync(join(folder, "env"), "utf8")
      .trimEnd()
      .split("\n")
      .map((line) => {
        const equals = line.indexOf("=");
        return [line.slice(0, equals), line.slice(equals + 1)];
      })
      .filter(([name]) => !SHELL_VARIABLES.has(name ?? "")),
  );
}

describe("createClaudeLogin", () => {
  test.each([
    ["UTC", "2026-12-31T00:00:00.000Z"],
    ["an offset", "2026-12-31T09:00:00+09:00"],
  ])("reads the login and its expiry (%s)", async (_case, loginExpiresAt) => {
    const command = fakeClaude(
      statusOf({ loggedIn: true, authMethod: "claude.ai", loginExpiresAt }),
    );

    expect(await login(command)).toEqual({
      loggedIn: true,
      expiresAt: new Date("2026-12-31T00:00:00.000Z"),
    });
  });

  test("gives claude only the allowed environment", async () => {
    const command = fakeClaude(
      `/usr/bin/env > "${folder}/env"\n${statusOf({ loggedIn: true })}`,
    );

    await login(command);

    expect(writtenEnv()).toEqual({
      PATH: "/usr/bin:/bin",
      HOME: "/home/me",
      CLAUDE_CONFIG_DIR: LOGIN_DIR,
    });
  });

  test.each([
    ["no expiry", { loggedIn: true, loginExpiresAt: null }],
    ["a broken expiry", { loggedIn: true, loginExpiresAt: "soon" }],
  ])("leaves the expiry unknown (%s)", async (_case, json) => {
    const command = fakeClaude(statusOf(json));

    expect(await login(command)).toEqual({ loggedIn: true, expiresAt: null });
  });

  test("reads a logged out status", async () => {
    // 未ログインのときは、JSON を出して 1 で終わる。
    const command = fakeClaude(
      `printf '%s\\n' '{"loggedIn":false,"loginExpiresAt":null}'\nexit 1`,
    );

    expect(await login(command)).toEqual({ loggedIn: false, expiresAt: null });
  });

  test.each([
    ["not JSON", "echo 'Not logged in'"],
    ["no loggedIn", `printf '%s\\n' '{"authMethod":"none"}'`],
  ])("treats an unreadable status as logged out (%s)", async (_case, body) => {
    const command = fakeClaude(body);

    expect(await login(command)).toEqual({ loggedIn: false, expiresAt: null });
  });

  test("reads nothing from a claude that cannot start", async () => {
    expect(await login(join(folder, "missing"))).toBeUndefined();
  });

  test("reads nothing from a claude that does not answer within the given time", async () => {
    const command = fakeClaude("sleep 30");

    expect(await login(command, 100)).toBeUndefined();
    // 渡した時間を使わなければ、既定の時間切れ(10秒)で同じ結果になる。それより短く決めて、落ちるようにする。
  }, 8000);

  test("reads the login of a claude that answers within the given time", async () => {
    const command = fakeClaude(statusOf({ loggedIn: true }));

    expect(await login(command, 5000)).toEqual({
      loggedIn: true,
      expiresAt: null,
    });
  });

  test("registers the claude that it runs, so that the update can see it", async () => {
    const tracked = { count: 0 };
    const registry: ProcessRegistry = {
      track: () => {
        tracked.count += 1;
        return () => {};
      },
      trackWait: () => () => {},
      activeCount: () => 0,
      stopAll: () => {},
    };

    await createClaudeLogin({
      command: fakeClaude(statusOf({ loggedIn: true })),
      loginDir: LOGIN_DIR,
      env: { PATH: "/usr/bin:/bin" },
      clock: { now: () => new Date("2026-12-03T09:00:00.000Z") },
      registry,
    }).login(5000);

    expect(tracked.count).toBe(1);
  });
});
