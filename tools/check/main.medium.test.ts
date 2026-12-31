import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { enterHeavyRun } from "@tools/run-queue/heavy-run";
import { DIR_ENV, SKIP_ENV } from "@tools/run-queue/policy";

const MAIN = join(import.meta.dir, "main.ts");
const QUEUED = join(import.meta.dir, "../run-queue/main.ts");

let folder: string;

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "check-main-"));
  mkdirSync(join(folder, ".afktory"));
});

afterEach(() => {
  rmSync(folder, { recursive: true, force: true });
});

// 入口を、一時フォルダで、本物のプロセスとして動かす。順番待ちは飛ばし、本物の鍵に触れない。
function spawnMain() {
  return Bun.spawnSync([process.execPath, MAIN], {
    cwd: folder,
    env: { ...process.env, [SKIP_ENV]: "1" },
  });
}

function writeConfig(checks: readonly object[]) {
  writeFileSync(
    join(folder, ".afktory", "config.json"),
    JSON.stringify({ checks }),
  );
}

// 一時フォルダに設定を置いてから、入口を動かす。
function runMain(checks: readonly object[]) {
  writeConfig(checks);
  return spawnMain();
}

// 外す検査。流れると落ちるので、外れていることも分かる。
const EXCLUDED = [
  { name: "test", run: "exit 1" },
  { name: "betterleaks", run: "exit 1" },
];
const PASSING = { name: "passing", run: "true" };
const FAILING = { name: "failing", run: "exit 3" };

describe("bun run check", () => {
  test("waits until the checks of another folder have ended", async () => {
    writeConfig([PASSING, ...EXCLUDED]);
    const queue = join(folder, "queue");
    const other = await enterHeavyRun({
      label: "other",
      lane: "check",
      dir: queue,
      env: {},
    });
    const child = Bun.spawn([process.execPath, MAIN], {
      cwd: folder,
      // CI や飛ばす変数は持ち込まない。置き場だけを、一時フォルダへ向ける。
      env: { PATH: process.env.PATH, [DIR_ENV]: queue },
      stdout: "pipe",
      stderr: "pipe",
    });
    try {
      const { value } = await child.stderr.getReader().read();
      expect(new TextDecoder().decode(value)).toContain(
        "Waiting for another heavy run",
      );
    } finally {
      other.release();
      await child.exited;
    }
  });

  // 型検査と lint は、自分でも同じ列に並ぶ。印が渡らないと、この実行が持つ鍵を待ち、互いに終わらない。
  test("lets a check that queues by itself run at once", async () => {
    writeConfig([
      { name: "queued", run: `"${process.execPath}" "${QUEUED}" true` },
      ...EXCLUDED,
    ]);
    const child = Bun.spawn([process.execPath, MAIN], {
      cwd: folder,
      env: { PATH: process.env.PATH, [DIR_ENV]: join(folder, "queue") },
      stdout: "ignore",
      stderr: "ignore",
      // 待ち続けたときに、残らないようにする。
      timeout: 4000,
      killSignal: "SIGKILL",
    });

    expect(await child.exited).toBe(0);
  });

  test.each([
    ["all passed", [PASSING], 0],
    ["one failed", [FAILING, PASSING], 1],
  ])("exits by the outcome of the checks (%s)", (_case, checks, exitCode) => {
    expect(runMain([...checks, ...EXCLUDED]).exitCode).toBe(exitCode);
  });

  test("fails with the place of the mistake in the config", () => {
    expect(runMain([{ name: "lint" }]).stderr.toString()).toContain(
      "- checks.0.run: missing",
    );
  });

  test("fails with a message when there is no config", () => {
    const { exitCode, stderr } = spawnMain();
    expect(exitCode).toBe(1);
    // Bun は、投げた行のコードも stderr に出す。文だけを見るため、`error: ` から比べる。
    expect(stderr.toString()).toContain(
      "error: .afktory/config.json is missing.",
    );
  });
});
