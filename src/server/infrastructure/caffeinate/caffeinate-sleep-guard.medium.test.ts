import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { placeFakeCommand } from "@tools/test-support/fake-command.test-support";

import { createCaffeinateSleepGuard } from "@/server/infrastructure/caffeinate/caffeinate-sleep-guard";
import {
  readPid,
  waitForPid,
} from "@/server/infrastructure/process/pid-file.test-support";
import {
  createProcessRegistry,
  type ProcessRegistry,
} from "@/server/infrastructure/process/process-registry";

// factory の pid の代わりに、`-w` へ渡す値。偽の caffeinate は見ないので、実在しなくてよい。
const FACTORY_PID = 4242;

// 待つ長さの上限。負荷が高くても、子の起動と終了が間に合う長さにする。
const WAIT_MS = 5000;

let folder: string;
const guards: { hold(mode: null): void }[] = [];

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "caffeinate-guard-"));
});

afterEach(() => {
  // テストが止め損ねた偽の caffeinate を残さない。
  for (const guard of guards.splice(0)) guard.hold(null);
  rmSync(folder, { recursive: true, force: true });
});

// 一時フォルダに、本文を実行する偽の caffeinate を置き、そのパスを返す。実物の caffeinate は動かさない。
// 起動のたびに `starts` へ1行足し、`pid1`、`pid2`、…に自分の pid を、`args1`、`args2`、…に引数を書く。
function fakeCaffeinate(body: string): string {
  const path = join(folder, "caffeinate");
  const record = [
    `echo started >> "${folder}/starts"`,
    "n=1",
    `while [ -e "${folder}/pid$n" ]; do n=$((n + 1)); done`,
    `echo "$*" > "${folder}/args$n"`,
    `echo $$ > "${folder}/pid$n"`,
  ].join("\n");
  placeFakeCommand(path, `${record}\n${body}`);
  return path;
}

// 動き続ける偽の caffeinate。止められるまで待つ。
function sleepingCaffeinate(): string {
  return fakeCaffeinate("exec sleep 300");
}

function createGuard(command: string, registry = createProcessRegistry()) {
  const guard = createCaffeinateSleepGuard({
    command,
    pid: FACTORY_PID,
    env: {},
    registry,
  });
  guards.push(guard);
  return guard;
}

function startCount(): number {
  const path = join(folder, "starts");
  return existsSync(path)
    ? readFileSync(path, "utf8").trim().split("\n").length
    : 0;
}

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

async function waitUntil(condition: () => boolean): Promise<void> {
  const giveUpAt = Date.now() + WAIT_MS;
  while (!condition()) {
    if (Date.now() >= giveUpAt) throw new Error("Timed out waiting");
    await Bun.sleep(10);
  }
}

// 登録の数だけを数える偽の登録。実際に止めることはしない。
function countingRegistry(): ProcessRegistry & { readonly size: () => number } {
  const stops = new Set<() => void>();
  return {
    track: (stop) => {
      stops.add(stop);
      return () => {
        stops.delete(stop);
      };
    },
    stopAll: () => undefined,
    trackWait: () => () => {},
    activeCount: () => 0,
    size: () => stops.size,
  };
}

describe("createCaffeinateSleepGuard", () => {
  test.each([
    ["working", "-i -w 4242"],
    ["waiting", "-s -w 4242"],
  ] as const)(
    "starts caffeinate with the arguments of the mode (%s)",
    async (mode, args) => {
      const guard = createGuard(sleepingCaffeinate());

      guard.hold(mode);
      await waitForPid(join(folder, "pid1"));

      expect(readFileSync(join(folder, "args1"), "utf8").trim()).toBe(args);
    },
  );

  test("does not start another caffeinate for the same mode", async () => {
    const guard = createGuard(sleepingCaffeinate());
    guard.hold("working");
    await waitForPid(join(folder, "pid1"));

    guard.hold("working");
    await Bun.sleep(200);

    expect(startCount()).toBe(1);
  });

  test("stops the old caffeinate when the mode changes", async () => {
    const guard = createGuard(sleepingCaffeinate());
    guard.hold("working");
    const oldPid = await waitForPid(join(folder, "pid1"));

    guard.hold("waiting");

    await waitUntil(() => !isAlive(oldPid));
    expect(isAlive(oldPid)).toBe(false);
  });

  test("starts a new caffeinate with the new mode when the mode changes", async () => {
    const guard = createGuard(sleepingCaffeinate());
    guard.hold("working");
    await waitForPid(join(folder, "pid1"));

    guard.hold("waiting");
    const newPid = await waitForPid(join(folder, "pid2"));

    expect(isAlive(newPid)).toBe(true);
  });

  test("starts the new caffeinate before it stops the old one", () => {
    const events: string[] = [];
    const registry: ProcessRegistry = {
      track: () => {
        events.push("track");
        return () => {
          events.push("untrack");
        };
      },
      stopAll: () => undefined,
      trackWait: () => () => {},
      activeCount: () => 0,
    };
    const guard = createGuard(sleepingCaffeinate(), registry);
    guard.hold("working");

    guard.hold("waiting");

    expect(events).toEqual(["track", "track", "untrack"]);
  });

  test("tracks the caffeinate as a background child, not as work", () => {
    const options: unknown[] = [];
    const registry: ProcessRegistry = {
      track: (_stop, _pid, trackOptions) => {
        options.push(trackOptions);
        return () => undefined;
      },
      stopAll: () => undefined,
      trackWait: () => () => {},
      activeCount: () => 0,
    };
    const guard = createGuard(sleepingCaffeinate(), registry);

    guard.hold("working");

    expect(options).toEqual([{ background: true }]);
  });

  test("does not start another caffeinate after the old one exits late", async () => {
    const guard = createGuard(sleepingCaffeinate());
    guard.hold("working");
    const oldPid = await waitForPid(join(folder, "pid1"));
    guard.hold("waiting");
    await waitForPid(join(folder, "pid2"));
    await waitUntil(() => !isAlive(oldPid));
    await Bun.sleep(100);

    guard.hold("waiting");
    await Bun.sleep(200);

    expect(startCount()).toBe(2);
  });

  test("stops caffeinate when told to hold nothing", async () => {
    const guard = createGuard(sleepingCaffeinate());
    guard.hold("working");
    const pid = await waitForPid(join(folder, "pid1"));

    guard.hold(null);

    await waitUntil(() => !isAlive(pid));
    expect(isAlive(pid)).toBe(false);
  });

  test("starts nothing when told to hold nothing", () => {
    const guard = createGuard(sleepingCaffeinate());

    guard.hold(null);

    expect(startCount()).toBe(0);
  });

  test("does not throw when caffeinate is missing", () => {
    const guard = createGuard(join(folder, "no-such-caffeinate"));

    expect(() => guard.hold("working")).not.toThrow();
  });

  test("starts caffeinate again on the next call after it exited by itself", async () => {
    const guard = createGuard(fakeCaffeinate("exit 0"));
    guard.hold("working");
    await waitUntil(() => startCount() === 1);
    await Bun.sleep(100);

    guard.hold("working");

    await waitUntil(() => startCount() === 2);
    expect(startCount()).toBe(2);
  });

  test("stops caffeinate when the registry stops every process", async () => {
    const registry = createProcessRegistry();
    const guard = createGuard(sleepingCaffeinate(), registry);
    guard.hold("working");
    const pid = await waitForPid(join(folder, "pid1"));

    registry.stopAll();

    await waitUntil(() => !isAlive(pid));
    expect(isAlive(pid)).toBe(false);
  });

  test("stops caffeinate at once once the registry has stopped every process", async () => {
    const registry = createProcessRegistry();
    const guard = createGuard(sleepingCaffeinate(), registry);
    registry.stopAll();

    guard.hold("working");
    await Bun.sleep(300);

    // 起動の直後に止めるので、pid を書く前に消えていることもある。書いていれば、その pid は生きていない。
    const pid = readPid(join(folder, "pid1"));
    expect(pid === undefined || !isAlive(pid)).toBe(true);
  });

  test("keeps one registry entry however often the mode changes", async () => {
    const registry = countingRegistry();
    const guard = createGuard(sleepingCaffeinate(), registry);

    guard.hold("working");
    guard.hold("waiting");
    guard.hold("working");
    guard.hold("waiting");

    expect(registry.size()).toBe(1);
  });

  test("leaves no registry entry once told to hold nothing", async () => {
    const registry = countingRegistry();
    const guard = createGuard(sleepingCaffeinate(), registry);
    guard.hold("working");

    guard.hold(null);

    expect(registry.size()).toBe(0);
  });

  test("leaves no registry entry once caffeinate has exited by itself", async () => {
    const registry = countingRegistry();
    const guard = createGuard(fakeCaffeinate("exit 0"), registry);

    guard.hold("working");

    await waitUntil(() => registry.size() === 0);
    expect(registry.size()).toBe(0);
  });
});
