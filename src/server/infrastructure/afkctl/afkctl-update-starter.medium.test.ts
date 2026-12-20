import { afterEach, describe, expect, test } from "bun:test";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { placeFakeCommand } from "@tools/test-support/fake-command.test-support";

import { createAfkctlUpdateStarter } from "@/server/infrastructure/afkctl/afkctl-update-starter";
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

async function fake(body: string) {
  const folder = await mkdtemp(join(tmpdir(), "afkctl-starter-"));
  folders.push(folder);
  const afkctl = join(folder, "afkctl");
  placeFakeCommand(afkctl, body);
  return { folder, afkctl };
}

function starterOf(
  afkctl: string,
  folder: string,
  options: {
    timeoutMs?: number;
    registry?: ReturnType<typeof createProcessRegistry>;
  } = {},
) {
  const logs: string[] = [];
  const registry = options.registry ?? createProcessRegistry();
  const starter = createAfkctlUpdateStarter({
    afkctl,
    cwd: folder,
    env: { PATH: process.env["PATH"] ?? "", MARKER: "seen" },
    pid: 4321,
    timeoutMs: options.timeoutMs ?? 10_000,
    registry,
    log: (message) => logs.push(message),
  });
  return { starter, logs, registry };
}

describe("createAfkctlUpdateStarter", () => {
  test("starts the update when afkctl ends with 0", async () => {
    const { folder, afkctl } = await fake("exit 0");

    expect(await starterOf(afkctl, folder).starter.start()).toEqual({
      ok: true,
    });
  });

  test("runs only update --background with the pid of the server", async () => {
    const { folder, afkctl } = await fake(
      `printf '%s\\n' "$*" > "${'$(dirname "$0")'}/args"`,
    );

    await starterOf(afkctl, folder).starter.start();

    expect((await readFile(join(folder, "args"), "utf8")).trim()).toBe(
      "update --background --server-pid 4321",
    );
  });

  test("runs in the folder and the environment that it was given", async () => {
    const { folder, afkctl } = await fake(
      `printf '%s %s\\n' "$MARKER" "$(pwd -P)" > "$(dirname "$0")/seen"`,
    );

    await starterOf(afkctl, folder).starter.start();

    expect(
      (await readFile(join(folder, "seen"), "utf8")).startsWith("seen "),
    ).toBe(true);
  });

  test("takes the first line of the refusal as the reason", async () => {
    const { folder, afkctl } = await fake(
      `printf 'afkctl: 更新は、すでに動いています。\\n  次の手\\n' >&2\nexit 1`,
    );

    expect(await starterOf(afkctl, folder).starter.start()).toEqual({
      ok: false,
      message: "更新は、すでに動いています。",
    });
  });

  test("gives a reason of its own when the refusal has no text", async () => {
    const { folder, afkctl } = await fake("exit 3");

    expect(await starterOf(afkctl, folder).starter.start()).toEqual({
      ok: false,
      message: "更新を始められませんでした（終了コード 3）。",
    });
  });

  test("removes the characters that control a terminal from the reason", async () => {
    const { folder, afkctl } = await fake(
      `printf 'afkctl: \\033[31mred\\n' >&2\nexit 1`,
    );

    const result = await starterOf(afkctl, folder).starter.start();

    expect(result).toEqual({ ok: false, message: "[31mred" });
  });

  test("cuts the length of the reason", async () => {
    const { folder, afkctl } = await fake(
      `printf 'afkctl: %s\\n' "$(head -c 900 /dev/zero | tr '\\0' 'x')" >&2\nexit 1`,
    );

    const result = await starterOf(afkctl, folder).starter.start();

    expect(result).toEqual({ ok: false, message: "x".repeat(300) });
  });

  test("logs why it did not start, in English", async () => {
    const { folder, afkctl } = await fake("exit 1");
    const { starter, logs } = starterOf(afkctl, folder);

    await starter.start();

    expect(logs).toEqual(["The update did not start: afkctl exited with 1."]);
  });

  test("does not start when afkctl cannot run", async () => {
    const folder = await mkdtemp(join(tmpdir(), "afkctl-starter-"));
    folders.push(folder);

    const result = await starterOf(
      join(folder, "none"),
      folder,
    ).starter.start();

    expect(result.ok).toBe(false);
  });

  test("does not start when afkctl does not end in time", async () => {
    const { folder, afkctl } = await fake("sleep 30");

    const result = await starterOf(afkctl, folder, {
      timeoutMs: 100,
    }).starter.start();

    expect(result.ok).toBe(false);
  });

  test("does not count the child as work", async () => {
    const { folder, afkctl } = await fake("sleep 30");
    const { starter, registry } = starterOf(afkctl, folder, {
      timeoutMs: 1_000,
    });

    const pending = starter.start();
    await Bun.sleep(100);
    const counted = registry.activeCount();
    registry.stopAll();
    await pending;

    expect(counted).toBe(0);
  });
});
