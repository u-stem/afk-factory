import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";

import { placeFakeCommand } from "@tools/test-support/fake-command.test-support";

// 本物の `main.ts` を、同じ答えだけを返す偽の `gh` に向けて動かし、終わり方を確かめる。
// どの `gh` も、対象を選ぶ段で読めなくなる。選んだ後の見分けは、report.small.test.ts が確かめる。
// 偽の `gh` は PATH の先頭に置くので、GitHub には出ない。

const MAIN = join(import.meta.dir, "main.ts");
const TIMEOUT_MS = 60_000;

const OFFLINE = `echo 'error connecting to api.github.com' >&2
echo 'check your internet connection or https://githubstatus.com' >&2
exit 1`;
const WRONG_SHAPE = `echo '{"data":{"repository":{"pullRequests":{"nodes":"odd"}}}}'`;
const UNKNOWN_FIELD = `echo '{"errors":[{"message":"Field is gone","extensions":{"code":"undefinedField","typeName":"PullRequest","fieldName":"gone"}}]}'
echo 'gh: Field is gone' >&2
exit 1`;

let folder = "";

beforeAll(() => {
  folder = mkdtempSync(join(tmpdir(), "afk-contract-main-"));
});

afterAll(() => {
  rmSync(folder, { recursive: true, force: true });
});

async function run(
  gh: string | undefined,
  scheduled: boolean,
): Promise<{ exitCode: number; stdout: string; stderr: string }> {
  const bin = mkdtempSync(join(folder, "bin-"));
  const temporary = join(bin, "tmp");
  mkdirSync(temporary);
  if (gh !== undefined) placeFakeCommand(join(bin, "gh"), gh);
  const child = Bun.spawn([process.execPath, MAIN], {
    env: {
      ...process.env,
      PATH:
        gh === undefined ? bin : `${bin}${delimiter}${process.env.PATH ?? ""}`,
      TMPDIR: temporary,
      AFK_SCHEDULED_CHECK: scheduled ? "1" : "",
    },
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);
  return { exitCode, stdout, stderr };
}

describe("the end of a contract check", () => {
  test.concurrent(
    "is 75 without a word in a scheduled check, when GitHub cannot be reached",
    async () => {
      expect(await run(OFFLINE, true)).toEqual({
        exitCode: 75,
        stdout: "",
        stderr: "",
      });
    },
    TIMEOUT_MS,
  );

  test.concurrent(
    "is 75 with the reads that failed, when a person runs it",
    async () => {
      const { exitCode, stdout } = await run(OFFLINE, false);

      expect(exitCode).toBe(75);
      expect(stdout).toContain(
        "Could not choose what to read: could not list the open pull requests",
      );
      expect(stdout).toContain("FAILED  reader.listPullRequests: gh_network");
    },
    TIMEOUT_MS,
  );

  test.concurrent(
    "is 1 when the shape of an answer is wrong while the choice is made",
    async () => {
      const { exitCode, stdout } = await run(WRONG_SHAPE, true);

      expect(exitCode).toBe(1);
      expect(stdout).toContain("GitHub: reader.listPullRequests: schema: ");
    },
    TIMEOUT_MS,
  );

  test.concurrent(
    "is 1 when GitHub does not know a field while the choice is made",
    async () => {
      expect(await run(UNKNOWN_FIELD, true)).toEqual({
        exitCode: 1,
        stdout:
          "GitHub: reader.listPullRequests: undefinedField PullRequest gone\n",
        stderr: "",
      });
    },
    TIMEOUT_MS,
  );

  test.concurrent(
    "tells the field that GitHub does not know, when a person runs it",
    async () => {
      const { exitCode, stdout } = await run(UNKNOWN_FIELD, false);

      expect(exitCode).toBe(1);
      expect(stdout).toContain(
        "To repair:\nGitHub: reader.listPullRequests: undefinedField PullRequest gone\n",
      );
    },
    TIMEOUT_MS,
  );

  test.concurrent(
    "is 127 without gh",
    async () => {
      expect((await run(undefined, true)).exitCode).toBe(127);
    },
    TIMEOUT_MS,
  );
});
