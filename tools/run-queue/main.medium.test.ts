import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { DIR_ENV, HELD_ENV, SKIP_ENV } from "./policy";

// 鍵の置き場は、テストごとの一時フォルダにする。本物の置き場には触れない。

const MAIN = join(import.meta.dir, "main.ts");
const FIXTURE = join(import.meta.dir, "fixture.test-support.ts");
const TIMEOUT_MS = 30_000;

let dir: string;
const spawned: Bun.Subprocess[] = [];

beforeEach(() => {
  dir = mkdtempSync(join(realpathSync(tmpdir()), "afk-queued-command-"));
});

afterEach(() => {
  for (const child of spawned.splice(0)) child.kill("SIGKILL");
  rmSync(dir, { recursive: true, force: true });
});

function start(args: readonly string[], extraEnv: Record<string, string> = {}) {
  // 外側の実行から引き継いだ印を除き、置き場を一時フォルダへ向ける。
  const inherited = Object.entries(process.env).filter(
    ([name]) => ![SKIP_ENV, HELD_ENV, DIR_ENV, "CI"].includes(name),
  );
  const child = Bun.spawn([process.execPath, ...args], {
    env: { ...Object.fromEntries(inherited), [DIR_ENV]: dir, ...extraEnv },
    stdout: "pipe",
    stderr: "pipe",
  });
  spawned.push(child);
  return child;
}

// 出力をためながら読む。待つ文が出たところで、続きを読むのをやめずに済むようにする。
function collect(stream: ReadableStream<Uint8Array>) {
  const seen = { text: "" };
  const ended = (async () => {
    const decoder = new TextDecoder();
    for await (const chunk of stream) {
      seen.text += decoder.decode(chunk, { stream: true });
    }
    return seen.text;
  })();
  const waitFor = async (text: string) => {
    const deadline = performance.now() + 20_000;
    while (!seen.text.includes(text)) {
      if (performance.now() > deadline) {
        throw new Error(`"${text}" did not appear: ${seen.text}`);
      }
      await Bun.sleep(10);
    }
  };
  return { ended, waitFor };
}

// 検査の列の鍵を、別のプロセスに持たせる。
async function holdTheLane() {
  const holder = start([FIXTURE, "60000", "check"]);
  await collect(holder.stdout).waitFor("entered");
  return holder;
}

describe("a queued command", () => {
  test(
    "runs with its arguments, and its output and exit code come back",
    async () => {
      const child = start([
        MAIN,
        "sh",
        "-c",
        'echo "got $1"; exit 3',
        "-",
        "a b",
      ]);

      expect({
        output: await new Response(child.stdout).text(),
        exitCode: await child.exited,
      }).toEqual({ output: "got a b\n", exitCode: 3 });
    },
    TIMEOUT_MS,
  );

  test(
    "waits for the run that holds the lane of the checks",
    async () => {
      const holder = await holdTheLane();
      const child = start([MAIN, "echo", "started"]);
      await collect(child.stderr).waitFor("fixture");
      holder.kill("SIGKILL");

      expect(await new Response(child.stdout).text()).toBe("started\n");
    },
    TIMEOUT_MS,
  );

  // `bun run check` は、鍵を持ったまま、この道具を通るコマンドを起こす。待つと、終わらない。
  test(
    "does not wait inside of the run that holds the lane",
    async () => {
      await holdTheLane();
      const child = start([MAIN, "echo", "started"], {
        [HELD_ENV]: join(dir, "check", "lock"),
      });

      expect(await new Response(child.stdout).text()).toBe("started\n");
    },
    TIMEOUT_MS,
  );

  test(
    "passes a signal on, and ends with the code of the signal",
    async () => {
      const child = start([
        MAIN,
        "sh",
        "-c",
        'trap "echo stopped; exit 0" TERM; echo ready; while :; do sleep 0.05; done',
      ]);
      const output = collect(child.stdout);
      await output.waitFor("ready");
      child.kill("SIGTERM");

      expect({
        output: await output.ended,
        exitCode: await child.exited,
      }).toEqual({ output: "ready\nstopped\n", exitCode: 143 });
    },
    TIMEOUT_MS,
  );

  test(
    "is refused when there is no command",
    async () => {
      const child = start([MAIN]);

      expect({
        error: await new Response(child.stderr).text(),
        exitCode: await child.exited,
      }).toEqual({
        error: "Usage: bun tools/run-queue/main.ts <command> [arguments...]\n",
        exitCode: 2,
      });
    },
    TIMEOUT_MS,
  );
});
