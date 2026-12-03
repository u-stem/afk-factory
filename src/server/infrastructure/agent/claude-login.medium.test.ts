import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { createClaudeLogin } from "@/server/infrastructure/agent/claude-login";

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
  writeFileSync(path, `#!/bin/sh\n${body}\n`, { mode: 0o755 });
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

function login(command: string) {
  return createClaudeLogin({ command, loginDir: LOGIN_DIR }).login();
}

describe("createClaudeLogin", () => {
  test("reads the login and its expiry", async () => {
    const command = fakeClaude(
      statusOf({
        loggedIn: true,
        authMethod: "claude.ai",
        loginExpiresAt: "2026-12-31T00:00:00.000Z",
      }),
    );

    expect(await login(command)).toEqual({
      loggedIn: true,
      expiresAt: new Date("2026-12-31T00:00:00.000Z"),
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

  test("treats a claude that cannot start as logged out", async () => {
    expect(await login(join(folder, "missing"))).toEqual({
      loggedIn: false,
      expiresAt: null,
    });
  });
});
