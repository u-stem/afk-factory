import { afterEach, describe, expect, test } from "bun:test";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { placeFakeCommand } from "@tools/test-support/fake-command.test-support";

import { CliError } from "@/cli/errors";
import { createLaunchctlRunner } from "@/cli/service/launchctl-process";
import { rejection } from "@/cli/service/rejection.test-support";

// 本物の `launchctl` は、動かさない。テストが一時フォルダに置いた、偽の実行ファイルだけを動かす。
const folders: string[] = [];

afterEach(async () => {
  await Promise.all(
    folders
      .splice(0)
      .map((folder) => rm(folder, { recursive: true, force: true })),
  );
});

async function stub(body: string): Promise<{ path: string; record: string }> {
  const folder = await mkdtemp(join(tmpdir(), "afktory-launchctl-"));
  folders.push(folder);
  const path = join(folder, "launchctl");
  const record = join(folder, "args.txt");
  // シェルの組み込みだけを使う。PATH のない環境でも動かすため。
  placeFakeCommand(path, `printf '%s\\n' "$@" > '${record}'\n${body}`);
  return { path, record };
}

describe("createLaunchctlRunner", () => {
  test("is a function even when no path is given", () => {
    // 本物の `launchctl` は、動かさない。作るだけで、呼ばない。
    expect(typeof createLaunchctlRunner()).toBe("function");
  });

  test("passes the arguments to the executable", async () => {
    const { path, record } = await stub("exit 0");

    await createLaunchctlRunner({ path })(["print", "gui/1/x y"], 5000);

    expect(await readFile(record, "utf8")).toBe("print\ngui/1/x y\n");
  });

  test("returns the output and the exit code", async () => {
    const { path } = await stub("echo out; echo err >&2; exit 3");

    const result = await createLaunchctlRunner({ path })(["x"], 5000);

    expect(result).toEqual({ code: 3, stdout: "out\n", stderr: "err\n" });
  });

  test("stops an executable that does not end in time", async () => {
    const { path } = await stub("while :; do :; done");

    expect(
      (await rejection(createLaunchctlRunner({ path })(["x"], 300))).message,
    ).toContain("時間内");
  });

  test("runs the executable in a process group of its own", async () => {
    // 端末の Ctrl-C は、CLI と同じグループの子に届く。自分が先頭のグループなら、届かない。
    const { path } = await stub('echo "$$ $(/bin/ps -o pgid= -p $$)"');

    const { stdout } = await createLaunchctlRunner({ path })(["x"], 5000);

    const [pid, group] = stdout.trim().split(/\s+/);
    expect(group).toBe(pid);
  });

  test("fails with a CliError when the executable is missing", async () => {
    const { path } = await stub("exit 0");
    await rm(path);

    expect(
      await rejection(createLaunchctlRunner({ path })(["x"], 5000)),
    ).toBeInstanceOf(CliError);
  });
});
