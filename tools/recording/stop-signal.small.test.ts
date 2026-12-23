import { expect, test } from "bun:test";
import { EventEmitter } from "node:events";

import { RECORDING_LIMITS } from "@/server/domain/recording";

import { STOP_TIMEOUT_MS } from "./preview-process";
import { createStopSignal, TIME_LIMIT_MS, unlessStopped } from "./stop-signal";

const never = new Promise<never>(() => {});

test("stops the wait when the time limit passes", async () => {
  const signal = createStopSignal(new EventEmitter(), 20);

  expect(signal.aborted).toBe(false);
  await expect(unlessStopped(signal, never)).rejects.toThrow(
    "Not finished in 0.02 s.",
  );
});

test.each([["SIGINT"], ["SIGTERM"], ["SIGHUP"]])(
  "stops the wait on %s",
  async (name) => {
    const source = new EventEmitter();
    const waiting = unlessStopped(createStopSignal(source, 60_000), never);
    source.emit(name);

    await expect(waiting).rejects.toThrow(`Stopped by ${name}.`);
  },
);

test("gives the result of the work when nothing stops it", async () => {
  const signal = createStopSignal(new EventEmitter(), 60_000);

  expect(await unlessStopped(signal, Promise.resolve("done"))).toBe("done");
});

test("leaves time to stop the preview before the factory kills the command", () => {
  expect(TIME_LIMIT_MS).toBeGreaterThan(0);
  expect(RECORDING_LIMITS.capMs - TIME_LIMIT_MS).toBeGreaterThan(
    STOP_TIMEOUT_MS,
  );
});
