import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  existsSync,
  mkdtempSync,
  readdirSync,
  realpathSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { enterHeavyRun } from "./heavy-run";
import { DIR_ENV, HELD_ENV, SKIP_ENV } from "./policy";

// 鍵の置き場は、テストごとの一時フォルダにする。本物の置き場(利用者のキャッシュ)には触れない。

const FIXTURE = join(import.meta.dir, "fixture.test-support.ts");
const TIMEOUT_MS = 30_000;

let dir: string;
const spawned: Bun.Subprocess[] = [];

beforeEach(() => {
  dir = mkdtempSync(join(realpathSync(tmpdir()), "afk-heavy-run-"));
});

afterEach(() => {
  for (const child of spawned.splice(0)) child.kill("SIGKILL");
  rmSync(dir, { recursive: true, force: true });
});

// 外側の実行から引き継いだ印を除き、置き場を一時フォルダへ向ける。
function childEnv(extra: Record<string, string>): Record<string, string> {
  const inherited = Object.entries(process.env).filter(
    (entry): entry is [string, string] =>
      entry[1] !== undefined &&
      ![SKIP_ENV, HELD_ENV, DIR_ENV, "CI"].includes(entry[0]),
  );
  return { ...Object.fromEntries(inherited), [DIR_ENV]: dir, ...extra };
}

function startFixture(holdMs: number, extraEnv: Record<string, string> = {}) {
  const child = Bun.spawn([process.execPath, FIXTURE, String(holdMs)], {
    env: childEnv(extraEnv),
    stdout: "pipe",
    stderr: "pipe",
  });
  spawned.push(child);
  return child;
}

async function waitForOutput(
  stream: ReadableStream<Uint8Array>,
  text: string,
): Promise<void> {
  const decoder = new TextDecoder();
  let seen = "";
  for await (const chunk of stream) {
    seen += decoder.decode(chunk, { stream: true });
    if (seen.includes(text)) return;
  }
  throw new Error(`Output ended before "${text}": ${seen}`);
}

async function eventually(check: () => boolean): Promise<void> {
  const deadline = performance.now() + 20_000;
  while (!check()) {
    if (performance.now() > deadline) throw new Error("Timed out waiting");
    await Bun.sleep(10);
  }
}

function tickets(): string[] {
  const path = join(dir, "tickets");
  return existsSync(path) ? readdirSync(path) : [];
}

// 別のプロセスに鍵を持たせ、その後ろに並んだ見本を返す。
async function startWaiter() {
  const holder = startFixture(60_000);
  await waitForOutput(holder.stdout, "entered");
  const waiter = startFixture(60_000);
  await eventually(() => tickets().length > 0);
  return { holder, waiter };
}

describe("enterHeavyRun", () => {
  test(
    "waits behind another process that holds the lock",
    async () => {
      const holder = startFixture(60_000);
      await waitForOutput(holder.stdout, "entered");
      const waiter = startFixture(0);
      // 持ち主が持っている間に、待ち始めたことを確かめる。持ち主が終わるのは、その後である。
      await waitForOutput(waiter.stderr, "Waiting for another heavy run");

      holder.kill("SIGKILL");

      expect(await waiter.exited).toBe(0);
    },
    TIMEOUT_MS,
  );

  test(
    "prints who it waits for on stderr",
    async () => {
      const holder = startFixture(60_000);
      await waitForOutput(holder.stdout, "entered");
      const waiter = startFixture(60_000);

      // 持ち主を止める前に、待つ行が出るのを待つ。札ができた直後に止めると、待つ側は最初の試しで鍵を取れてしまい、待つ行を出さない。
      const printed = await waitForOutput(
        waiter.stderr,
        `[run-queue] Waiting for another heavy run: pid ${holder.pid}, "fixture"`,
      ).then(
        () => true,
        () => false,
      );

      expect(printed).toBe(true);
    },
    TIMEOUT_MS,
  );

  test(
    "takes over from a holder killed by SIGKILL",
    async () => {
      const { holder, waiter } = await startWaiter();

      holder.kill("SIGKILL");

      await waitForOutput(waiter.stdout, "entered");
    },
    TIMEOUT_MS,
  );

  test.each([
    ["SIGTERM", 143],
    ["SIGINT", 130],
  ] as const)(
    "exits with the conventional code when %s arrives while waiting",
    async (signal, code) => {
      const { waiter } = await startWaiter();

      waiter.kill(signal);

      expect(await waiter.exited).toBe(code);
    },
    TIMEOUT_MS,
  );

  test(
    "leaves no ticket behind when a signal arrives while waiting",
    async () => {
      const { waiter } = await startWaiter();

      waiter.kill("SIGTERM");
      await waiter.exited;

      expect(tickets()).toEqual([]);
    },
    TIMEOUT_MS,
  );

  test(
    "does not wait when the skip variable is set",
    async () => {
      const holder = startFixture(60_000);
      await waitForOutput(holder.stdout, "entered");

      const skipper = startFixture(0, { [SKIP_ENV]: "1" });

      await waitForOutput(skipper.stdout, "entered");
    },
    TIMEOUT_MS,
  );

  test(
    "does not wait in a child of the process that holds the lock",
    async () => {
      const lease = await enterHeavyRun({ label: "parent", dir, env: {} });
      const lines: string[] = [];
      try {
        const child = Bun.spawn([process.execPath, FIXTURE, "0"], {
          // CI や飛ばす変数は持ち込まず、親が渡す印だけを引き継ぐ。印がなければ、子は待って、時間切れになる。
          env: childEnv({ [HELD_ENV]: process.env[HELD_ENV] ?? "" }),
          stdout: "pipe",
          stderr: "pipe",
        });
        spawned.push(child);

        await waitForOutput(child.stdout, "entered");
        lines.push(await new Response(child.stderr).text());
      } finally {
        lease.release();
      }

      expect(lines).toEqual([""]);
    },
    TIMEOUT_MS,
  );

  test(
    "does not wait for a run of another lane",
    async () => {
      const holder = startFixture(60_000);
      await waitForOutput(holder.stdout, "entered");
      const lines: string[] = [];

      const lease = await enterHeavyRun({
        label: "check",
        lane: "check",
        dir,
        env: {},
        log: (line) => lines.push(line),
      });
      lease.release();

      expect(lines).toEqual([]);
    },
    TIMEOUT_MS,
  );

  test(
    "hands the lock back so the next run is not marked as held",
    async () => {
      const before = process.env[HELD_ENV];
      const lease = await enterHeavyRun({ label: "parent", dir, env: {} });

      lease.release();

      expect(process.env[HELD_ENV]).toBe(before);
    },
    TIMEOUT_MS,
  );

  test(
    "goes on without waiting when the lock folder cannot be used",
    async () => {
      const lines: string[] = [];
      // 一時フォルダの下に、フォルダではなくファイルがある。置き場が作れない。
      const blocker = join(dir, "blocker");
      await Bun.write(blocker, "");

      const lease = await enterHeavyRun({
        label: "parent",
        dir: join(blocker, "queue"),
        env: {},
        log: (line) => lines.push(line),
      });
      lease.release();

      expect(lines[0]).toContain("[run-queue] Skipping the queue:");
    },
    TIMEOUT_MS,
  );
});
