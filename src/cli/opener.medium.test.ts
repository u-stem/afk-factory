import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { placeFakeCommand } from "@tools/test-support/fake-command.test-support";

import { openUrl } from "@/cli/opener";

// 本物のブラウザも、本物の `/usr/bin/open` も動かさない。OS ごとのコマンドを、偽物に差し替える。
// 偽物は、渡された引数を記録する。
let root = "";
let bin = "";
let record = "";
let done = "";

async function stub(name: string, body: string) {
  const path = join(bin, name);
  placeFakeCommand(path, body);
}

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), "afktory-opener-"));
  bin = join(root, "bin");
  record = join(root, "record");
  done = join(root, "slow-done");
  await mkdir(bin);
  await stub("open", `printf '%s\\n' "$#" "$1" > '${record}'`);
  await stub("xdg-open", "exit 3");
  await stub("xdg-open-ok", "exit 0");
  // ブラウザが立ち上がる間、動き続ける `xdg-open`。終えたことを、印のファイルに書く。
  // `sleep` は絶対パスで呼ぶ。テストが渡す PATH には、このフォルダしかないため。
  await stub("xdg-open-slow", `/bin/sleep 1; echo done > '${done}'`);
});

afterAll(async () => {
  await rm(root, { recursive: true, force: true });
});

const commands = () => ({
  darwin: join(bin, "open"),
  linux: join(bin, "xdg-open"),
});

describe("openUrl with a stand-in for the opener", () => {
  test("gives the URL to the opener as its only argument", async () => {
    const result = await openUrl("http://127.0.0.1:23500/items/x", {
      platform: "darwin",
      env: { PATH: bin },
      commands: commands(),
    });

    expect([result, await readFile(record, "utf8")]).toEqual([
      { kind: "ok" },
      "1\nhttp://127.0.0.1:23500/items/x\n",
    ]);
  });

  test("reports an opener that fails at once", async () => {
    const result = await openUrl("http://127.0.0.1:23500", {
      platform: "linux",
      env: { PATH: bin },
      commands: commands(),
    });

    expect(result).toEqual({
      kind: "failed",
      command: join(bin, "xdg-open"),
    });
  });

  test("reports an opener that is not there", async () => {
    const result = await openUrl("http://127.0.0.1:23500", {
      platform: "darwin",
      env: { PATH: join(root, "nowhere") },
      commands: { darwin: join(root, "nowhere", "open") },
    });

    expect(result).toEqual({
      kind: "missing",
      command: join(root, "nowhere", "open"),
    });
  });

  test("reports a command on the PATH that is not there", async () => {
    const result = await openUrl("http://127.0.0.1:23500", {
      platform: "linux",
      env: { PATH: join(root, "nowhere") },
    });

    expect(result).toEqual({ kind: "missing", command: "xdg-open" });
  });

  test("takes an opener that is still running after the wait as having opened", async () => {
    const result = await openUrl("http://127.0.0.1:23500", {
      platform: "linux",
      env: { PATH: bin },
      commands: { linux: join(bin, "xdg-open-slow") },
      graceMs: 100,
    });

    expect(result).toEqual({ kind: "ok" });
  });

  test("does not wait for an opener that keeps running", async () => {
    const started = performance.now();

    await openUrl("http://127.0.0.1:23500", {
      platform: "linux",
      env: { PATH: bin },
      commands: { linux: join(bin, "xdg-open-slow") },
      graceMs: 100,
    });

    expect(performance.now() - started).toBeLessThan(900);
  });

  test("does not kill an opener that keeps running", async () => {
    await openUrl("http://127.0.0.1:23500", {
      platform: "linux",
      env: { PATH: bin },
      commands: { linux: join(bin, "xdg-open-slow") },
      graceMs: 50,
    });

    await Bun.sleep(1500);

    expect(await readFile(done, "utf8")).toBe("done\n");
  });

  test("takes an opener that ends well within the wait as having opened", async () => {
    const result = await openUrl("http://127.0.0.1:23500", {
      platform: "linux",
      env: { PATH: bin },
      commands: { linux: join(bin, "xdg-open-ok") },
    });

    expect(result).toEqual({ kind: "ok" });
  });
});
