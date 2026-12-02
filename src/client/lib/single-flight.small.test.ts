import { describe, expect, test } from "bun:test";

import {
  createKeyedSingleFlight,
  createSingleFlight,
} from "@/client/lib/single-flight";

// 終わらない処理。実行中の状態を作るために使う。
function never(): Promise<void> {
  return Promise.withResolvers<void>().promise;
}

const settledRuns: ReadonlyArray<readonly [string, () => Promise<void>]> = [
  ["resolved", () => Promise.resolve()],
  ["rejected", () => Promise.reject(new Error("failed"))],
];

describe("createSingleFlight", () => {
  test("returns the running promise to a call made while it runs", () => {
    const once = createSingleFlight<void>();
    const first = once(never);

    const second = once(() => Promise.resolve());

    expect(second).toBe(first);
  });

  test("does not start a second run while the first runs", () => {
    const once = createSingleFlight<void>();
    let starts = 0;
    const start = () => {
      starts += 1;
      return never();
    };
    void once(start);

    void once(start);

    expect(starts).toBe(1);
  });

  test.each(settledRuns)(
    "starts a new run after the last one settles (%s)",
    async (_case, firstRun) => {
      const once = createSingleFlight<void>();
      await once(firstRun).catch(() => undefined);
      let started = false;

      await once(() => {
        started = true;
        return Promise.resolve();
      });

      expect(started).toBe(true);
    },
  );

  test("passes on the failure of the run", async () => {
    const once = createSingleFlight<void>();
    const error = new Error("failed");

    const running = once(() => Promise.reject(error));

    const failure = await running.catch((caught: unknown) => caught);

    expect(failure).toBe(error);
  });
});

describe("createKeyedSingleFlight", () => {
  test("does not start a run for a key that is running", () => {
    const guard = createKeyedSingleFlight<string>();
    let starts = 0;
    const run = () => {
      starts += 1;
      return never();
    };
    void guard("a", run);

    void guard("a", run);

    expect(starts).toBe(1);
  });

  test("resolves a skipped call without waiting for the running one", async () => {
    const guard = createKeyedSingleFlight<string>();
    void guard("a", never);

    const skipped = guard("a", never);

    expect(await skipped).toBeUndefined();
  });

  test("runs different keys at the same time", () => {
    const guard = createKeyedSingleFlight<string>();
    let starts = 0;
    const run = () => {
      starts += 1;
      return never();
    };
    void guard("a", run);

    void guard("b", run);

    expect(starts).toBe(2);
  });

  test.each(settledRuns)(
    "runs the key again after the last run settles (%s)",
    async (_case, firstRun) => {
      const guard = createKeyedSingleFlight<string>();
      await guard("a", firstRun).catch(() => undefined);
      let started = false;

      await guard("a", () => {
        started = true;
        return Promise.resolve();
      });

      expect(started).toBe(true);
    },
  );

  test("passes on the failure of the run", async () => {
    const guard = createKeyedSingleFlight<string>();
    const error = new Error("failed");

    const running = guard("a", () => Promise.reject(error));

    const failure = await running.catch((caught: unknown) => caught);

    expect(failure).toBe(error);
  });
});
