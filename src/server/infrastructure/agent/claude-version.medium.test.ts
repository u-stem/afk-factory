import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { placeFakeCommand } from "@tools/test-support/fake-command.test-support";

import { createClaudeVersion } from "@/server/infrastructure/agent/claude-version";

let folder: string;

beforeEach(() => {
  folder = realpathSync(mkdtempSync(join(tmpdir(), "claude-version-")));
});

afterEach(() => {
  rmSync(folder, { recursive: true, force: true });
});

// 一時フォルダに、本文を実行する偽の claude を置き、版を読む。本物の claude には触れない。
function read(body: string, timeoutMs?: number): Promise<string | null> {
  const command = join(folder, "claude");
  placeFakeCommand(command, body);
  return createClaudeVersion({
    command,
    loginDir: "/data/claude",
    emptyGhConfig: "/data/gh-empty",
    runsDir: "/data/runs",
    env: { PATH: "/usr/bin:/bin", HOME: "/home/me" },
    ...(timeoutMs === undefined ? {} : { timeoutMs }),
  }).read(folder);
}

describe("createClaudeVersion", () => {
  test("reads the version", async () => {
    expect(await read('echo "2.1.354 (Claude Code)"')).toBe("2.1.354");
  });

  test("asks only for the version", async () => {
    expect(await read('[ "$*" = "--version" ] && echo 2.1.354')).toBe(
      "2.1.354",
    );
  });

  test("asks in the folder of the launch, with the login folder of the factory", async () => {
    expect(
      await read(
        `[ "$PWD" = "${folder}" ] && [ "$CLAUDE_CONFIG_DIR" = /data/claude ] && echo 2.1.354`,
      ),
    ).toBe("2.1.354");
  });

  test("keeps mise from reading the folder of the launch", async () => {
    expect(
      await read(
        '[ "$MISE_IGNORED_CONFIG_PATHS" = /data/runs ] && echo 2.1.354',
      ),
    ).toBe("2.1.354");
  });

  test.each([
    ["the command fails", "echo 2.1.354; exit 1"],
    ["the output is empty", "true"],
    ["the output is not a version", "echo '<html>'"],
  ])("knows no version when %s", async (_case, body) => {
    expect(await read(body)).toBeNull();
  });

  test("knows no version when the command does not finish in time", async () => {
    // 眠りが終わっても、既定の時間切れ(10秒)でも、同じ null になる。
    // どちらでもこのテストが落ちるよう、眠りを長くし、テストの上限を、既定の時間切れより短く決める。
    expect(await read("exec sleep 60", 100)).toBeNull();
  }, 8000);

  test("knows no version when there is no such command", async () => {
    const version = createClaudeVersion({
      command: join(folder, "missing"),
      loginDir: "/data/claude",
      emptyGhConfig: "/data/gh-empty",
      runsDir: "/data/runs",
      env: {},
    });

    expect(await version.read(folder)).toBeNull();
  });
});
