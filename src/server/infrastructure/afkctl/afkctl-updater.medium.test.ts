import { afterEach, describe, expect, test } from "bun:test";
import { mkdtemp, readFile, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { placeFakeCommand } from "@tools/test-support/fake-command.test-support";

import { createAfkctlUpdater } from "@/server/infrastructure/afkctl/afkctl-updater";
import { createProcessRegistry } from "@/server/infrastructure/process/process-registry";

// 本物のプロセスで、偽の afkctl(シェルのスクリプト)を動かす。本物の afkctl、git、gh、launchd には触れない。

const folders: string[] = [];

afterEach(async () => {
  await Promise.all(
    folders
      .splice(0)
      .map((folder) => rm(folder, { recursive: true, force: true })),
  );
});

const AVAILABLE = JSON.stringify({
  format: 1,
  service: { port: 23500 },
  head: { tag: "v0.21.0", commit: "ab".repeat(20) },
  latest: { tag: "v0.22.0", commit: "cd".repeat(20) },
  update: true,
  blocker: "dirty",
});

// 偽の afkctl を、使い捨てのフォルダに置く。`body` は、`/bin/sh` で実行するスクリプトの本文。
async function fake(body: string) {
  const folder = await mkdtemp(join(tmpdir(), "afkctl-updater-"));
  folders.push(folder);
  const afkctl = join(folder, "afkctl");
  placeFakeCommand(afkctl, body);
  return { folder, afkctl };
}

function updaterOf(
  afkctl: string,
  folder: string,
  options: {
    timeoutMs?: number;
    registry?: ReturnType<typeof createProcessRegistry>;
  } = {},
) {
  const logs: string[] = [];
  const registry = options.registry ?? createProcessRegistry();
  const failures: string[] = [];
  const updater = createAfkctlUpdater({
    onFailure: (kind) => {
      failures.push(kind);
    },
    afkctl,
    cwd: folder,
    env: { PATH: process.env["PATH"] ?? "", MARKER: "seen" },
    pid: 4321,
    timeoutMs: options.timeoutMs ?? 10_000,
    registry,
    log: (message) => logs.push(message),
  });
  return { updater, logs, failures, registry };
}

async function isAlive(pid: number): Promise<boolean> {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

// 孫の pid が、書かれるまで待つ。
async function readPid(path: string): Promise<number> {
  for (let attempt = 0; attempt < 200; attempt += 1) {
    const text = await readFile(path, "utf8").catch(() => "");
    if (/^\d+\n/.test(text)) return Number(text.trim());
    await Bun.sleep(25);
  }
  throw new Error("The grandchild did not write its pid");
}

// 孫が終わるまで待つ。
async function untilGone(pid: number): Promise<boolean> {
  for (let attempt = 0; attempt < 200; attempt += 1) {
    if (!(await isAlive(pid))) return true;
    await Bun.sleep(25);
  }
  return false;
}

describe("createAfkctlUpdater", () => {
  test("reads what the afkctl reports", async () => {
    const { afkctl, folder } = await fake(`printf '%s\\n' '${AVAILABLE}'`);
    const { updater } = updaterOf(afkctl, folder);

    expect(await updater.check()).toEqual({
      kind: "available",
      tag: "v0.22.0",
      blocker: "dirty",
    });
  });

  test("gives the afkctl the arguments of the check and the pid of the server", async () => {
    const { afkctl, folder } = await fake(
      `printf '%s' "$*" > "$(dirname "$0")/args"; printf '%s\\n' '${AVAILABLE}'`,
    );
    await updaterOf(afkctl, folder).updater.check();

    expect(await readFile(join(folder, "args"), "utf8")).toBe(
      "update --check --json --server-pid 4321",
    );
  });

  test("runs the afkctl in the folder that is given, with the environment that is given", async () => {
    const { afkctl, folder } = await fake(
      `printf '%s %s' "$(pwd -P)" "$MARKER" > "$(dirname "$0")/where"; printf '%s\\n' '${AVAILABLE}'`,
    );
    await updaterOf(afkctl, folder).updater.check();

    expect(await readFile(join(folder, "where"), "utf8")).toBe(
      `${await realpath(folder)} seen`,
    );
  });

  test("gives up on an exit code that is not 0, and says why", async () => {
    const { afkctl, folder } = await fake(
      `echo 'gh is not logged in' >&2; exit 1`,
    );
    const { updater, logs } = updaterOf(afkctl, folder);

    expect([await updater.check(), logs]).toEqual([
      undefined,
      ["The release check exited with 1: gh is not logged in"],
    ]);
  });

  test("does not read a half report from a check that failed", async () => {
    const { afkctl, folder } = await fake(
      `printf '%s\\n' '${AVAILABLE}'; exit 1`,
    );

    expect(await updaterOf(afkctl, folder).updater.check()).toBeUndefined();
  });

  test("gives up on a report that cannot be read", async () => {
    const { afkctl, folder } = await fake(`echo 'not json'`);
    const { updater, logs } = updaterOf(afkctl, folder);

    expect([await updater.check(), logs]).toEqual([
      undefined,
      ["The release check printed a report that cannot be read."],
    ]);
  });

  test("gives up on an output that is too large", async () => {
    const { afkctl, folder } = await fake(`yes 'x' | head -c 100000`);

    expect(await updaterOf(afkctl, folder).updater.check()).toBeUndefined();
  });

  test("gives up when the afkctl does not exist", async () => {
    const { folder } = await fake("true");
    const { updater, logs } = updaterOf(join(folder, "missing"), folder);

    expect([await updater.check(), logs]).toEqual([
      undefined,
      ["The release check did not run or did not finish."],
    ]);
  });

  test("stops the afkctl and its child at the time limit", async () => {
    const { afkctl, folder } = await fake(
      `sleep 60 &\necho $! > "$(dirname "$0")/child"\nwait`,
    );
    // 時間切れは、起動から数える。短すぎると、負荷の下で、スクリプトが孫の pid を書く前に止められ、
    // pid を待つ間(最長5秒)に、直に流す `bun test` の既定の上限(5秒)を超える。起動に余裕を持たせる。
    const { updater } = updaterOf(afkctl, folder, { timeoutMs: 2000 });
    const result = await updater.check();
    const child = await readPid(join(folder, "child"));

    expect([result, await untilGone(child)]).toEqual([undefined, true]);
  });

  test("stops the afkctl and its child when the registry stops everything", async () => {
    const { afkctl, folder } = await fake(
      `sleep 60 &\necho $! > "$(dirname "$0")/child"\nwait`,
    );
    // 時間切れでも同じ結果になる。登録で止まらなければ、テストの上限を超えて落ちるよう、時間切れを長くする。
    const { updater, registry } = updaterOf(afkctl, folder, {
      timeoutMs: 60_000,
    });
    const checking = updater.check();
    const child = await readPid(join(folder, "child"));
    registry.stopAll();

    expect([await checking, await untilGone(child)]).toEqual([undefined, true]);
  });

  test("does not count the afkctl as a working child while it runs", async () => {
    const { afkctl, folder } = await fake(
      `sleep 60 &\necho $! > "$(dirname "$0")/child"\nwait`,
    );
    const { updater, registry } = updaterOf(afkctl, folder);
    const checking = updater.check();
    await readPid(join(folder, "child"));
    const active = registry.activeCount();
    registry.stopAll();
    await checking;

    expect(active).toBe(0);
  });

  test("records the same failure once, however often the check fails", async () => {
    const { afkctl, folder } = await fake(`echo 'no network' >&2; exit 1`);
    const { updater, logs } = updaterOf(afkctl, folder);
    await updater.check();
    await updater.check();
    await updater.check();

    expect(logs).toEqual(["The release check exited with 1: no network"]);
  });

  test("tells the kind of every failure, however often the check fails", async () => {
    const { afkctl, folder } = await fake(`echo 'no network' >&2; exit 1`);
    const { updater, failures } = updaterOf(afkctl, folder);
    await updater.check();
    await updater.check();

    expect(failures).toEqual(["release_exit", "release_exit"]);
  });

  test("tells a report that cannot be read from a check that did not run", async () => {
    const { afkctl, folder } = await fake(`echo 'not json'`);
    const unreadable = updaterOf(afkctl, folder);
    const missing = updaterOf(join(folder, "missing"), folder);
    await unreadable.updater.check();
    await missing.updater.check();

    expect([unreadable.failures, missing.failures]).toEqual([
      ["release_unreadable"],
      ["release_not_finished"],
    ]);
  });

  test("tells no failure of a check that worked", async () => {
    const { afkctl, folder } = await fake(`printf '%s\\n' '${AVAILABLE}'`);
    const { updater, failures } = updaterOf(afkctl, folder);
    await updater.check();

    expect(failures).toEqual([]);
  });

  test("records a failure again when the reason changes", async () => {
    const { afkctl, folder } = await fake(
      `if [ -f "${"$"}(dirname "${"$"}0")/second" ]; then echo 'bad login' >&2; else touch "${"$"}(dirname "${"$"}0")/second"; echo 'no network' >&2; fi; exit 1`,
    );
    const { updater, logs } = updaterOf(afkctl, folder);
    await updater.check();
    await updater.check();

    expect(logs).toEqual([
      "The release check exited with 1: no network",
      "The release check exited with 1: bad login",
    ]);
  });

  test("records once that the check works again, and then records a new failure", async () => {
    const { afkctl, folder } = await fake(
      `n=$(cat "$(dirname "$0")/n" 2>/dev/null || echo 0); echo $((n + 1)) > "$(dirname "$0")/n"; case $n in 1|2) printf '%s\\n' '${AVAILABLE}';; *) echo 'down' >&2; exit 1;; esac`,
    );
    const { updater, logs } = updaterOf(afkctl, folder);
    for (let round = 0; round < 5; round += 1) await updater.check();

    expect(logs).toEqual([
      "The release check exited with 1: down",
      "The release check works again.",
      "The release check exited with 1: down",
    ]);
  });
});
