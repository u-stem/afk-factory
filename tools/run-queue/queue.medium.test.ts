import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  existsSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { DIR_ENV, HELD_ENV, SKIP_ENV } from "./policy";
import { acquireLock, type Lease } from "./queue";

// 鍵の置き場は、テストごとの一時フォルダにする。本物の置き場には触れない。

const FIXTURE = join(import.meta.dir, "fixture.test-support.ts");
const CONTENDER = join(import.meta.dir, "contender.test-support.ts");
const TIMEOUT_MS = 30_000;
const POLL_MS = 10;

let dir: string;
// 置き場の外のフォルダ。
let outside: string;
const spawned: Bun.Subprocess[] = [];
const held: Lease[] = [];

beforeEach(() => {
  dir = mkdtempSync(join(realpathSync(tmpdir()), "afk-run-queue-"));
  outside = mkdtempSync(join(realpathSync(tmpdir()), "afk-run-queue-out-"));
});

afterEach(() => {
  for (const child of spawned.splice(0)) child.kill("SIGKILL");
  for (const lease of held.splice(0)) lease.release();
  rmSync(dir, { recursive: true, force: true });
  rmSync(outside, { recursive: true, force: true });
});

// 着いた順を決めるため、時計は1つずつ進める。同じミリ秒で着いても、順番が揺れない。
function clock() {
  let tick = 1_800_000_000_000;
  return () => (tick += 1);
}

function acquire(
  label: string,
  extra: { log?: (line: string) => void; signal?: AbortSignal } = {},
  now = clock(),
): Promise<Lease> {
  return acquireLock({
    dir,
    label,
    cwd: "/work/tree",
    pollMs: POLL_MS,
    now,
    ...extra,
  }).then((lease) => {
    held.push(lease);
    return lease;
  });
}

function tickets(): string[] {
  const path = join(dir, "tickets");
  return existsSync(path) ? readdirSync(path) : [];
}

function childEnv(extra: Record<string, string>): Record<string, string> {
  const inherited = Object.entries(process.env).filter(
    (entry): entry is [string, string] =>
      entry[1] !== undefined &&
      ![SKIP_ENV, HELD_ENV, DIR_ENV, "CI"].includes(entry[0]),
  );
  return { ...Object.fromEntries(inherited), [DIR_ENV]: dir, ...extra };
}

// fixture.test-support.ts を、別のプロセスとして起動する。`holdMs` の間、鍵を持つ。
function startFixture(holdMs: number) {
  const child = Bun.spawn([process.execPath, FIXTURE, String(holdMs)], {
    env: childEnv({}),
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
    await Bun.sleep(POLL_MS);
  }
}

describe("acquireLock", () => {
  test(
    "takes a free lock at once without printing anything",
    async () => {
      const lines: string[] = [];

      await acquire("first", { log: (line) => lines.push(line) });

      expect(lines).toEqual([]);
    },
    TIMEOUT_MS,
  );

  test(
    "makes the second acquirer wait until the first releases",
    async () => {
      const events: string[] = [];
      const first = await acquire("first");

      const second = acquire("second").then(() => events.push("second"));
      await Bun.sleep(100);
      events.push("release");
      first.release();
      await second;

      expect(events).toEqual(["release", "second"]);
    },
    TIMEOUT_MS,
  );

  test(
    "names the holder in the waiting line",
    async () => {
      const lines: string[] = [];
      const first = await acquire("holder-label");

      const second = acquire("second", { log: (line) => lines.push(line) });
      await eventually(() => lines.length > 0);
      first.release();
      await second;

      expect(lines[0]).toContain(
        `pid ${process.pid}, "holder-label", /work/tree`,
      );
    },
    TIMEOUT_MS,
  );

  test(
    "says it starts after waiting",
    async () => {
      const lines: string[] = [];
      const first = await acquire("first");

      const second = acquire("second", { log: (line) => lines.push(line) });
      await eventually(() => lines.length > 0);
      first.release();
      await second;

      expect(lines.at(-1)).toContain("Starting after waiting");
    },
    TIMEOUT_MS,
  );

  test(
    "repeats a short line while it keeps waiting",
    async () => {
      const lines: string[] = [];
      const first = await acquire("first");

      const second = acquireLock({
        dir,
        label: "second",
        cwd: "/work/tree",
        pollMs: POLL_MS,
        reminderMs: 50,
        log: (line) => lines.push(line),
      });
      await eventually(() =>
        lines.some((line) => line.includes("Still waiting")),
      );
      first.release();
      held.push(await second);

      expect(lines.some((line) => line.includes("Still waiting"))).toBe(true);
    },
    TIMEOUT_MS,
  );

  test(
    "serves waiters in the order they arrived",
    async () => {
      const order: string[] = [];
      const now = clock();
      const first = await acquire("first", {}, now);
      const second = acquire("second", {}, now).then((lease) => {
        order.push("second");
        return lease;
      });
      const third = acquire("third", {}, now).then((lease) => {
        order.push("third");
        return lease;
      });

      await Bun.sleep(50);
      first.release();
      (await second).release();
      await third;

      expect(order).toEqual(["second", "third"]);
    },
    TIMEOUT_MS,
  );

  test(
    "lets the next waiter in after a release",
    async () => {
      const first = await acquire("first");
      first.release();

      const second = await acquire("second");

      expect(second).toBeDefined();
    },
    TIMEOUT_MS,
  );

  test(
    "does not fail when a lease is released twice",
    async () => {
      const lease = await acquire("first");
      lease.release();

      expect(() => lease.release()).not.toThrow();
    },
    TIMEOUT_MS,
  );

  test(
    "leaves no ticket when a waiter is aborted",
    async () => {
      await acquire("first");
      const controller = new AbortController();

      const second = acquire("second", { signal: controller.signal });
      await Bun.sleep(50);
      controller.abort();
      await second.catch(() => undefined);

      expect(tickets()).toEqual([]);
    },
    TIMEOUT_MS,
  );

  test(
    "rejects a waiter that is aborted",
    async () => {
      await acquire("first");
      const controller = new AbortController();

      const second = acquire("second", { signal: controller.signal });
      await Bun.sleep(50);
      controller.abort();

      const outcome = await second.then(
        () => "acquired",
        () => "rejected",
      );

      expect(outcome).toBe("rejected");
    },
    TIMEOUT_MS,
  );

  test(
    "keeps the lock with its holder when a waiter is aborted",
    async () => {
      const first = await acquire("first");
      const controller = new AbortController();
      const second = acquire("second", { signal: controller.signal });
      await Bun.sleep(50);
      controller.abort();
      await second.catch(() => undefined);
      const events: string[] = [];

      const third = acquire("third").then(() => events.push("third"));
      await Bun.sleep(100);
      events.push("release");
      first.release();
      await third;

      expect(events).toEqual(["release", "third"]);
    },
    TIMEOUT_MS,
  );
});

describe("a holder that dies", () => {
  test(
    "is replaced by the next waiter after SIGKILL",
    async () => {
      const holder = startFixture(60_000);
      await waitForOutput(holder.stdout, "entered");

      const next = acquire("next");
      await Bun.sleep(100);
      holder.kill("SIGKILL");

      expect(await next).toBeDefined();
    },
    TIMEOUT_MS,
  );

  test(
    "is replaced by the next waiter after it exits normally",
    async () => {
      const holder = startFixture(200);
      await waitForOutput(holder.stdout, "entered");

      expect(await acquire("next")).toBeDefined();
    },
    TIMEOUT_MS,
  );
});

describe("a waiter that dies", () => {
  test(
    "does not block the waiters behind it",
    async () => {
      const first = await acquire("first");
      const dying = startFixture(60_000);
      await eventually(() => tickets().length > 0);
      // 別のプロセスの札と並べるので、時計は本物にする。
      const behind = acquire("behind", {}, Date.now);
      await Bun.sleep(100);

      dying.kill("SIGKILL");
      await dying.exited;
      first.release();

      expect(await behind).toBeDefined();
    },
    TIMEOUT_MS,
  );
});

describe("when locking fails", () => {
  test(
    "leaves no ticket behind",
    async () => {
      await acquireLock({
        dir,
        label: "broken",
        cwd: "/work/tree",
        tryLock: () => {
          throw new Error("flock is not available");
        },
      }).catch(() => undefined);

      expect(tickets()).toEqual([]);
    },
    TIMEOUT_MS,
  );

  test(
    "rejects with the original error",
    async () => {
      const outcome = await acquireLock({
        dir,
        label: "broken",
        cwd: "/work/tree",
        tryLock: () => {
          throw new Error("flock is not available");
        },
      }).then(
        () => "acquired",
        (error: unknown) => (error instanceof Error ? error.message : "?"),
      );

      expect(outcome).toBe("flock is not available");
    },
    TIMEOUT_MS,
  );
});

// 置き場には、囲いの中で動くコードも書ける。仕込まれたものを通して、置き場の外に触れない。
describe("when something was planted in the folder", () => {
  // 鍵を取れたか、断られたかによらず、`planted` を仕込んだ後に鍵を取ろうとする。
  async function acquireAfter(planted: () => void): Promise<string> {
    planted();
    return acquire("a").then(
      () => "acquired",
      () => "refused",
    );
  }

  test.each([
    ["a link", symlinkSync],
    ["a hard link", linkSync],
  ])("leaves the file alone that the lock is %s to", async (_kind, link) => {
    const victim = join(outside, "victim");
    writeFileSync(victim, "keep");

    await acquireAfter(() => link(victim, join(dir, "lock")));

    expect(readFileSync(victim, "utf8")).toBe("keep");
  });

  test("refuses a folder of tickets that is a link", async () => {
    expect(
      await acquireAfter(() => symlinkSync(outside, join(dir, "tickets"))),
    ).toBe("refused");
  });

  test("refuses a folder that is a link", async () => {
    expect(
      await acquireAfter(() => {
        rmSync(dir, { recursive: true });
        symlinkSync(outside, dir);
      }),
    ).toBe("refused");
  });

  test("does not wait for a ticket that is a link to a locked file", async () => {
    const lease = await acquireLock({ dir: outside, label: "b", cwd: "/" });
    held.push(lease);
    mkdirSync(join(dir, "tickets"));
    symlinkSync(join(outside, "lock"), join(dir, "tickets", "0.ticket"));

    expect(await acquireAfter(() => {})).toBe("acquired");
  });
});

describe("when the lock file is replaced while waiting", () => {
  test(
    "keeps the next acquirer behind the new holder",
    async () => {
      const events: string[] = [];
      const first = await acquire("first");
      const second = acquire("second").then((lease) => {
        events.push("second");
        return lease;
      });
      await Bun.sleep(100);
      // 待っている間に、置き場が消され、鍵のファイルが作り直される。
      rmSync(join(dir, "lock"));
      first.release();
      const secondLease = await second;

      const third = acquire("third").then(() => events.push("third"));
      await Bun.sleep(100);
      events.push("release second");
      secondLease.release();
      await third;

      expect(events).toEqual(["second", "release second", "third"]);
    },
    TIMEOUT_MS,
  );
});

describe("contending processes", () => {
  const PROCESSES = 6;
  const ROUNDS = 3;
  let log: string[];

  beforeEach(async () => {
    const logFile = join(dir, "enter-leave.log");
    const children = Array.from({ length: PROCESSES }, () => {
      const child = Bun.spawn(
        [process.execPath, CONTENDER, dir, logFile, String(ROUNDS)],
        { env: childEnv({}), stdout: "ignore", stderr: "ignore" },
      );
      spawned.push(child);
      return child;
    });
    await Promise.all(children.map((child) => child.exited));
    log = readFileSync(logFile, "utf8").trim().split("\n");
  }, TIMEOUT_MS);

  test("never lets two of them run at once", () => {
    let holder: string | undefined;
    let overlaps = 0;
    for (const line of log) {
      const [kind, pid] = line.split(" ");
      if (kind === "enter") {
        if (holder !== undefined) overlaps += 1;
        holder = pid;
      } else {
        if (holder !== pid) overlaps += 1;
        holder = undefined;
      }
    }

    expect(overlaps).toBe(0);
  });

  test("lets every round run", () => {
    expect(log.filter((line) => line.startsWith("enter "))).toHaveLength(
      PROCESSES * ROUNDS,
    );
  });

  test("leaves no ticket behind", () => {
    expect(tickets()).toEqual([]);
  });
});
