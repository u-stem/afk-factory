import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  chmodSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { SandboxSpec } from "@/server/application/ports/run-sandbox";
import { createSbxSandbox } from "@/server/infrastructure/sandbox/sbx-sandbox";

const SPEC: SandboxSpec = {
  name: "afk-1",
  mounts: [
    { path: "/runs/1/worktree", readOnly: false },
    { path: "/repos/1", readOnly: false },
    { path: "/runs/1/ext", readOnly: true },
  ],
  cpus: 6,
  memoryMib: 8192,
  template: null,
  hostPort: 23500,
};

const listOf = (...names: string[]) =>
  JSON.stringify(
    names.map((name) => ({
      name,
      status: "running",
      cpus: 6,
      memory_mib: 8192,
      created_at: "2026-12-30T01:05:41Z",
    })),
  );

let folder: string;
beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "sbx-sandbox-"));
});
afterEach(() => {
  rmSync(folder, { recursive: true, force: true });
});

// 呼ばれた引数を1行ずつ控え、`script` の `case` で答えを変える、偽の sbx。
function sandboxWith(script = "", timeoutMs?: number) {
  const command = join(folder, "sbx");
  writeFileSync(
    command,
    `#!/bin/sh\necho "$*" >> "${folder}/calls"\nenv > "${folder}/env"\n${script}\n`,
  );
  chmodSync(command, 0o755);
  return createSbxSandbox({
    command,
    env: { PATH: "/usr/bin:/bin", HOME: "/home/me", GH_TOKEN: "secret" },
    ...(timeoutMs === undefined ? {} : { timeoutMs }),
  });
}

function calls(): string[] {
  const file = join(folder, "calls");
  return existsSync(file)
    ? readFileSync(file, "utf8").trimEnd().split("\n")
    : [];
}

describe("create", () => {
  test("makes the sandbox, closes its network and keeps it running", async () => {
    await sandboxWith().create(SPEC);

    expect(calls()).toEqual([
      "--no-input create --name afk-1 --cpus 6 --memory 8192m --skills off --no-progress claude /runs/1/worktree /repos/1 /runs/1/ext:ro",
      "--no-input policy deny network --sandbox afk-1 10.0.0.0/8,172.16.0.0/12,192.168.0.0/16,169.254.0.0/16",
      "--no-input policy allow network --sandbox afk-1 **:443,**:80,localhost:23500",
      "--no-input run --detach --name afk-1",
    ]);
  });

  test("answers that it is done", async () => {
    expect(await sandboxWith().create(SPEC)).toEqual({ ok: true });
  });

  // 保存したひな形は、取りに行くと、ないと答えられるため。
  test("uses a saved template without pulling it", async () => {
    await sandboxWith().create({ ...SPEC, template: "afk-factory:1" });

    expect(calls()[0]).toContain(
      "--pull never --template afk-factory:1 claude",
    );
  });

  test("gives Docker a larger disk than the default", async () => {
    await sandboxWith(
      `[ "$2" = create ] && cp "${folder}/env" "${folder}/made"`,
    ).create(SPEC);

    expect(readFileSync(join(folder, "made"), "utf8")).toContain(
      "DOCKER_SANDBOXES_DOCKER_SIZE=40g",
    );
  });

  test("does not pass the tokens of the server on", async () => {
    await sandboxWith().create(SPEC);

    expect(readFileSync(join(folder, "env"), "utf8")).not.toContain("secret");
  });

  test("tells why sbx refused", async () => {
    const sandbox = sandboxWith(`echo "error: already exists" >&2; exit 1`);

    expect(await sandbox.create(SPEC)).toEqual({
      ok: false,
      reason: "refused",
      output: "error: already exists\n",
    });
  });

  // 同じ名前の、ほかの実行の VM を消さないため。
  test("removes nothing when it could not make the sandbox", async () => {
    await sandboxWith("exit 1").create(SPEC);

    expect(calls()).toHaveLength(1);
  });

  // 待つのをやめた後に、できあがることがあるため。
  test("removes what may be half made when it takes too long", async () => {
    const sandbox = sandboxWith(
      `case "$*" in *create*) exec sleep 30;; *"ls --json"*) echo '${listOf("afk-1")}';; esac`,
      300,
    );

    await sandbox.create(SPEC);

    expect(calls().at(-1)).toBe("--no-input rm --force afk-1");
  });

  test("removes the sandbox when its network could not be closed", async () => {
    const sandbox = sandboxWith(
      `case "$*" in *"policy deny"*) exit 1;; *"ls --json"*) echo '${listOf("afk-1")}';; esac`,
    );

    await sandbox.create(SPEC);

    expect(calls().at(-1)).toBe("--no-input rm --force afk-1");
  });

  test("answers with the first failure, not with the removal", async () => {
    const sandbox = sandboxWith(
      `case "$*" in *"policy deny"*) echo "bad rule"; exit 1;; *"ls --json"*) echo '[]';; esac`,
    );

    expect(await sandbox.create(SPEC)).toEqual({
      ok: false,
      reason: "refused",
      output: "bad rule\n",
    });
  });
});

describe("start and stop", () => {
  test("starts a sandbox so that it stays without a session", async () => {
    await sandboxWith().start("afk-1");

    expect(calls()).toEqual(["--no-input run --detach --name afk-1"]);
  });

  test("stops a sandbox", async () => {
    await sandboxWith().stop("afk-1");

    expect(calls()).toEqual(["--no-input stop afk-1"]);
  });

  test("does not wait forever", async () => {
    const outcome = await sandboxWith("exec sleep 30", 100).stop("afk-1");

    expect(outcome).toMatchObject({ ok: false, reason: "timed_out" });
  });

  test("tells that sbx is not installed", async () => {
    const sandbox = createSbxSandbox({
      command: join(folder, "none"),
      env: {},
    });

    expect(await sandbox.stop("afk-1")).toMatchObject({
      ok: false,
      reason: "not_installed",
    });
  });
});

describe("remove", () => {
  test("removes a sandbox with everything in it", async () => {
    await sandboxWith(
      `case "$*" in *"ls --json"*) echo '${listOf("afk-1")}';; esac`,
    ).remove("afk-1");

    expect(calls().at(-1)).toBe("--no-input rm --force afk-1");
  });

  // 片付けは、途中で止まった後にもう一度流れるため。
  test("is done when the sandbox is already gone", async () => {
    const sandbox = sandboxWith(
      `case "$*" in *"ls --json"*) echo '${listOf("afk-2")}';; *) exit 1;; esac`,
    );

    expect(await sandbox.remove("afk-1")).toEqual({ ok: true });
  });

  test("still tries when the list cannot be read", async () => {
    const sandbox = sandboxWith(
      `case "$*" in *"ls --json"*) echo broken;; esac`,
    );

    await sandbox.remove("afk-1");

    expect(calls().at(-1)).toBe("--no-input rm --force afk-1");
  });
});

describe("list", () => {
  test("reads the sandboxes of this Mac", async () => {
    const sandbox = sandboxWith(`echo '${listOf("afk-1", "mine")}'`);

    expect((await sandbox.list())?.map(({ name }) => name)).toEqual([
      "afk-1",
      "mine",
    ]);
  });

  test("is undefined when sbx fails", async () => {
    expect(await sandboxWith("echo '[]'; exit 1").list()).toBeUndefined();
  });
});
