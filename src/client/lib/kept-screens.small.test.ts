import { describe, expect, test } from "bun:test";

import {
  createKeptScreens,
  READ_AHEAD_MAX_AGE_MS,
} from "@/client/lib/kept-screens";
import type { LoadCause } from "@/client/lib/last-good-loader";

type Context = {
  readonly cause: LoadCause;
  readonly abortController: AbortController;
  readonly filter: string;
};

function context(
  cause: LoadCause,
  filter = "all",
  abortController = new AbortController(),
): Context {
  return { cause, filter, abortController };
}

// 読むたびに値が1つ進む画面を、1つ持つ入れ物。`gate` を差し替えると、読み終わりを待たせられる。
function setUp({ enabled = true, ahead = false } = {}) {
  let changes = 0;
  let now = 0;
  let refreshes = 0;
  let gate: Promise<void> = Promise.resolve();
  let fails = false;
  const reads: Context[] = [];
  const screens = createKeptScreens({
    enabled,
    changes: () => changes,
    refresh: () => {
      refreshes += 1;
    },
    now: () => now,
  });
  const load = screens.keep(
    async (input: Context) => {
      reads.push(input);
      const value = `${input.filter} ${reads.length}`;
      await gate;
      if (fails) throw new Error("no answer");
      return { value, caughtUp: true };
    },
    {
      keyOf: ({ filter }) => filter,
      whenKept: (kept) => ({ ...kept, caughtUp: false }),
      ...(ahead ? { ahead: () => context("preload") } : {}),
    },
  );
  return {
    screens,
    load,
    reads,
    refreshes: () => refreshes,
    change: () => {
      changes += 1;
    },
    pass: (ms: number) => {
      now += ms;
    },
    hold: () => {
      const held = Promise.withResolvers<void>();
      gate = held.promise;
      return held.resolve;
    },
    fail: () => {
      fails = true;
    },
  };
}

const settled = () => new Promise((resolve) => setImmediate(resolve));

describe("opening a screen", () => {
  test("waits for the answer the first time", async () => {
    const { load, refreshes } = setUp();

    expect([await load(context("enter")), refreshes()]).toEqual([
      { value: "all 1", caughtUp: true },
      0,
    ]);
  });

  test("answers with what was read before, and asks for a reload", async () => {
    const { load, reads, refreshes } = setUp();
    await load(context("enter"));

    const again = await load(context("enter"));

    expect([again, reads.length, refreshes()]).toEqual([
      { value: "all 1", caughtUp: false },
      1,
      1,
    ]);
  });

  test("answers with the latest reload", async () => {
    const { load } = setUp();
    await load(context("enter"));
    await load(context("stay"));

    expect((await load(context("enter"))).value).toBe("all 2");
  });

  test("reads another screen of the route", async () => {
    const { load } = setUp();
    await load(context("enter"));

    expect(await load(context("enter", "mine"))).toEqual({
      value: "mine 2",
      caughtUp: true,
    });
  });

  test("keeps each screen of the route", async () => {
    const { load } = setUp();
    await load(context("enter"));
    await load(context("enter", "mine"));

    expect((await load(context("enter"))).value).toBe("all 1");
  });

  test("reads after a change", async () => {
    const { load, change } = setUp();
    await load(context("enter"));
    change();

    expect((await load(context("enter"))).value).toBe("all 2");
  });

  test("does not keep what was read while a change was sent", async () => {
    const { load, change, hold } = setUp();
    const release = hold();
    const first = load(context("enter"));
    change();
    release();
    await first;

    expect((await load(context("enter"))).value).toBe("all 2");
  });

  test("does not put an older answer over a newer one", async () => {
    const { load, hold } = setUp();
    await load(context("enter"));
    const release = hold();
    const slow = load(context("stay"));
    hold()();
    await load(context("stay"));
    release();
    await slow;

    expect((await load(context("enter"))).value).toBe("all 3");
  });

  test("always reads on the Mac", async () => {
    const { load, refreshes } = setUp({ enabled: false });
    await load(context("enter"));

    expect([await load(context("enter")), refreshes()]).toEqual([
      { value: "all 2", caughtUp: true },
      0,
    ]);
  });
});

describe("a route with one screen", () => {
  test("answers with what was read before, as it was", async () => {
    let reads = 0;
    const load = createKeptScreens({
      enabled: true,
      changes: () => 0,
      refresh: () => undefined,
      now: () => 0,
    }).keep(async () => {
      reads += 1;
      return reads;
    });
    await load(context("enter"));

    expect(await load(context("enter"))).toBe(1);
  });
});

describe("a route with many screens", () => {
  test("forgets the one that was read the longest ago", async () => {
    const { load, reads } = setUp();
    const filters = ["a", "b", "c", "d", "e", "f"];
    for (const filter of filters) await load(context("enter", filter));

    await load(context("enter", "b"));
    await load(context("enter", "a"));

    expect(reads.map(({ filter }) => filter)).toEqual([...filters, "a"]);
  });
});

describe("a reload that a move cuts short", () => {
  test("ends with what was read before, and asks for a reload", async () => {
    const { load, hold, refreshes } = setUp();
    await load(context("enter"));
    hold();
    const abort = new AbortController();
    const reload = load(context("stay", "all", abort));
    abort.abort();

    expect([await reload, refreshes()]).toEqual([
      { value: "all 1", caughtUp: false },
      1,
    ]);
  });

  test("goes on when nothing was read before", async () => {
    const { load, hold } = setUp();
    const release = hold();
    const abort = new AbortController();
    const reload = load(context("stay", "all", abort));
    abort.abort();
    await settled();
    release();

    expect((await reload).caughtUp).toBe(true);
  });

  test("goes on after a change, so that the next screen has it", async () => {
    const { load, hold, change } = setUp();
    await load(context("enter"));
    change();
    const release = hold();
    const abort = new AbortController();
    const reload = load(context("stay", "all", abort));
    abort.abort();
    await settled();
    release();

    expect((await reload).value).toBe("all 2");
  });

  test("still keeps the answer that comes later", async () => {
    const { load, hold } = setUp();
    await load(context("enter"));
    const release = hold();
    const abort = new AbortController();
    const reload = load(context("stay", "all", abort));
    abort.abort();
    await reload;
    release();
    await settled();

    expect((await load(context("enter"))).value).toBe("all 2");
  });
});

describe("reading ahead", () => {
  test("lets the first opening answer at once", async () => {
    const { screens, load } = setUp({ ahead: true });
    screens.readAhead();
    await settled();

    expect(await load(context("enter"))).toEqual({
      value: "all 1",
      caughtUp: false,
    });
  });

  test("reads nothing while what it has is new enough", async () => {
    const { screens, reads, pass } = setUp({ ahead: true });
    screens.readAhead();
    await settled();
    pass(READ_AHEAD_MAX_AGE_MS);
    screens.readAhead();

    expect(reads).toHaveLength(1);
  });

  test("reads again when what it has is old", async () => {
    const { screens, reads, pass } = setUp({ ahead: true });
    screens.readAhead();
    await settled();
    pass(READ_AHEAD_MAX_AGE_MS + 1);
    screens.readAhead();

    expect(reads).toHaveLength(2);
  });

  test("reads again after a change", async () => {
    const { screens, reads, change } = setUp({ ahead: true });
    screens.readAhead();
    await settled();
    change();
    screens.readAhead();

    expect(reads).toHaveLength(2);
  });

  test("does not read twice at the same time", () => {
    const { screens, reads, hold } = setUp({ ahead: true });
    hold();
    screens.readAhead();
    screens.readAhead();

    expect(reads).toHaveLength(1);
  });

  test("tries again after a failure", async () => {
    const { screens, reads, fail } = setUp({ ahead: true });
    fail();
    screens.readAhead();
    await settled();
    screens.readAhead();

    expect(reads).toHaveLength(2);
  });

  test("lets an opening take the answer that is on its way", async () => {
    const { screens, load, reads, refreshes, hold } = setUp({ ahead: true });
    const release = hold();
    screens.readAhead();
    const opening = load(context("enter"));
    release();

    expect([await opening, reads.length, refreshes()]).toEqual([
      { value: "all 1", caughtUp: false },
      1,
      1,
    ]);
  });

  test("lets an opening read by itself when the answer on its way fails", async () => {
    const { screens, load, reads, hold, fail } = setUp({ ahead: true });
    const release = hold();
    fail();
    screens.readAhead();
    const opening = load(context("enter")).catch(() => "failed");
    release();

    expect([await opening, reads.length]).toEqual(["failed", 2]);
  });

  test("lets an opening read by itself when a change is sent meanwhile", async () => {
    const { screens, load, hold, change } = setUp({ ahead: true });
    const release = hold();
    screens.readAhead();
    const opening = load(context("enter"));
    change();
    release();

    expect(await opening).toEqual({ value: "all 2", caughtUp: true });
  });

  test("does not let an opening wait for an answer from before a change", async () => {
    const { screens, load, reads, hold, change } = setUp({ ahead: true });
    hold();
    screens.readAhead();
    change();
    void load(context("enter"));

    expect(reads).toHaveLength(2);
  });

  test("does not let another screen of the route wait for it", async () => {
    const { screens, load, reads, hold } = setUp({ ahead: true });
    hold();
    screens.readAhead();
    void load(context("enter", "mine"));

    expect(reads).toHaveLength(2);
  });

  test("skips a screen that does not ask for it", () => {
    const { screens, reads } = setUp();
    screens.readAhead();

    expect(reads).toEqual([]);
  });

  test("does nothing on the Mac", () => {
    const { screens, reads } = setUp({ enabled: false, ahead: true });
    screens.readAhead();

    expect(reads).toEqual([]);
  });
});
