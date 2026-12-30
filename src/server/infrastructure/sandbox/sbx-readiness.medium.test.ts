import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { createSbxReadiness } from "@/server/infrastructure/sandbox/sbx-readiness";

let folder: string;
beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "sbx-readiness-"));
});
afterEach(() => {
  rmSync(folder, { recursive: true, force: true });
});

const CLAUDE = `echo '{"secrets":[{"scope":"global","type":"service","name":"anthropic","secret":"****"}]}'`;

/** `ls` と `secret ls` に、渡した `sh` で答える、偽の sbx で確かめる。 */
async function readWith(answers: {
  readonly ls?: string;
  readonly secrets?: string;
}) {
  const command = join(folder, "sbx");
  writeFileSync(
    command,
    `#!/bin/sh
case "$2" in
  ls) ${answers.ls ?? "echo '[]'"} ;;
  secret) ${answers.secrets ?? CLAUDE} ;;
esac
`,
  );
  chmodSync(command, 0o755);
  return createSbxReadiness({
    command,
    env: { PATH: "/usr/bin:/bin" },
  }).read();
}

describe("createSbxReadiness", () => {
  test("finds nothing missing when both logins are there", async () => {
    expect(await readWith({})).toBeNull();
  });

  test("misses the tool when it is not installed", async () => {
    const readiness = createSbxReadiness({
      command: join(folder, "sbx"),
      env: {},
    });

    expect(await readiness.read()).toBe("docker_not_ready");
  });

  test("misses the tool on a server that uses no VM", async () => {
    expect(await createSbxReadiness(undefined).read()).toBe("docker_not_ready");
  });

  test("misses the login to Docker when the list is refused", async () => {
    const ls = "echo 'error: not signed in to Docker' >&2; exit 1";

    expect(await readWith({ ls })).toBe("docker_not_ready");
  });

  test("does not trust a list of another shape", async () => {
    expect(await readWith({ ls: "echo hello" })).toBe("docker_not_ready");
  });

  test("misses the login of Claude when no such login is stored", async () => {
    expect(await readWith({ secrets: `echo '{"secrets":[]}'` })).toBe(
      "docker_login_missing",
    );
  });

  const withGithub = (scope: string) =>
    `echo '{"secrets":[{"scope":"global","type":"service","name":"anthropic"},{"scope":"${scope}","type":"service","name":"github"}]}'`;

  // `sbx` が、どの VM からの通信にも付けるので、エージェントが GitHub を操作できてしまうため。
  test("refuses a login of GitHub that every VM can use", async () => {
    expect(await readWith({ secrets: withGithub("global") })).toBe(
      "docker_github_login",
    );
  });

  test("allows a login of GitHub for another VM only", async () => {
    expect(await readWith({ secrets: withGithub("mine") })).toBeNull();
  });

  test.each([
    ["are refused", "exit 1"],
    ["have another shape", "echo hello"],
  ])(
    "does not take the login of Claude for missing when the logins %s",
    async (_case, secrets) => {
      expect(await readWith({ secrets })).toBe("docker_not_ready");
    },
  );
});
