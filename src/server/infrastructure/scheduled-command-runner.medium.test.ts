import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { ConfinedPaths } from "@/server/domain/run-place";
import { pidOfTimedOut } from "@/server/infrastructure/process/pid-file.test-support";
import { createScheduledCommandRunner } from "@/server/infrastructure/scheduled-command-runner";

// テストの上限。負荷が高くても、すぐ終わるコマンドが間に合う長さにする。
const TIMEOUT_MS = 10_000;
// 期限で諦めることを確かめるテストの上限。
const SHORT_TIMEOUT_MS = 1000;

let folder: string;

beforeEach(() => {
  folder = realpathSync(mkdtempSync(join(tmpdir(), "scheduled-command-")));
});

afterEach(() => {
  rmSync(folder, { recursive: true, force: true });
});

function run(
  command: string,
  options: {
    passGhLogin?: boolean;
    timeoutMs?: number;
    cwd?: string;
    signal?: AbortSignal;
    confined?: ConfinedPaths;
    lentDir?: string;
  } = {},
) {
  return createScheduledCommandRunner({
    env: { PATH: process.env.PATH ?? "", GH_CONFIG_DIR: "/empty" },
    ghLogin: { GH_TOKEN: "token" },
    lendGhLogin: (use) => use(options.lentDir),
    confinement: {
      wrap: ({ worktree, runFolders }, argv) => [
        "/usr/bin/env",
        `CONFINED_TO=${[worktree, ...runFolders].join(":")}`,
        ...argv,
      ],
      env: ({ home }) => ({ HOME: home }),
    },
  }).run(options.cwd ?? folder, command, {
    timeoutMs: options.timeoutMs ?? TIMEOUT_MS,
    signal: options.signal ?? new AbortController().signal,
    passGhLogin: options.passGhLogin ?? false,
    confined: options.confined ?? null,
  });
}

// 番号のプロセスが、少しの間に消えるか。止める合図を送ってから、消えるまでに間がある。
async function isGone(pid: number): Promise<boolean> {
  for (let tries = 0; tries < 200; tries += 1) {
    try {
      process.kill(pid, 0);
    } catch {
      return true;
    }
    await Bun.sleep(10);
  }
  return false;
}

describe("createScheduledCommandRunner", () => {
  test("runs the command through the shell in the folder", async () => {
    expect(await run("pwd -P; echo why >&2; exit 3")).toEqual({
      kind: "exited",
      exitCode: 3,
      stdout: `${folder}\n`,
      stderr: "why\n",
    });
  });

  test.each([
    [false, "/empty|unset|1"],
    [true, "unset|token|1"],
  ])(
    "gives the login of gh only when it is told to (%p)",
    async (passGhLogin, expected) => {
      const command = `printf '%s|%s|%s' "\${GH_CONFIG_DIR-unset}" "\${GH_TOKEN-unset}" "$AFK_SCHEDULED_CHECK"`;

      expect(await run(command, { passGhLogin })).toMatchObject({
        stdout: expected,
      });
    },
  );

  test("keeps only the start and the end of a very long output", async () => {
    const command =
      "echo first; head -c 4000000 /dev/zero | tr '\\0' 'x'; echo; echo last";

    const result = await run(command);

    const stdout = result.kind === "exited" ? result.stdout : "";
    expect([
      stdout.startsWith("first\n"),
      stdout.endsWith("\nlast\n"),
      stdout.length < 3_000_000,
    ]).toEqual([true, true, true]);
  });

  describe("in the confinement", () => {
    const confined = {
      worktree: "/w",
      clone: "/c",
      home: "/h",
      outputs: "/data/out",
      runFolders: ["/r"],
    };
    const SHOW = `printf '%s|%s|%s|%s|%s' "$CONFINED_TO" "$HOME" "$GH_CONFIG_DIR" "\${GH_TOKEN-unset}" "$AFK_SCHEDULED_CHECK"`;

    test("runs the command wrapped, with the home of the run", async () => {
      expect(await run(SHOW, { confined })).toMatchObject({
        stdout: "/w:/r|/h|/empty|unset|1",
      });
    });

    // 環境変数で渡すと、ほかの囲いの中から、`ps` で読める。
    test("lends the login of gh in a folder that only this command may read", async () => {
      expect(
        await run(SHOW, { confined, passGhLogin: true, lentDir: "/lent" }),
      ).toMatchObject({ stdout: "/w:/r:/lent|/h|/lent|unset|1" });
    });

    test("does not run a command that should get a login that cannot be read", async () => {
      expect(await run("echo ran", { confined, passGhLogin: true })).toEqual({
        kind: "no_gh_login",
      });
    });
  });

  test("leaves no child behind when the time is up", async () => {
    const pid = await pidOfTimedOut(
      join(folder, "pid"),
      SHORT_TIMEOUT_MS,
      (timeoutMs) => run("sleep 30 & echo $! > pid; wait", { timeoutMs }),
    );

    expect(await isGone(pid)).toBe(true);
  });

  test("tells that the time is up", async () => {
    expect(await run("exec sleep 30", { timeoutMs: SHORT_TIMEOUT_MS })).toEqual(
      { kind: "timed_out" },
    );
  });

  test("leaves no child behind when the command ends before it", async () => {
    await run("sleep 30 >/dev/null 2>&1 & echo $! > pid");

    const pid = Number(readFileSync(join(folder, "pid"), "utf8"));
    expect(await isGone(pid)).toBe(true);
  });

  test("tells that a command could not start", async () => {
    expect(await run("true", { cwd: join(folder, "none") })).toEqual({
      kind: "not_started",
    });
  });
});
