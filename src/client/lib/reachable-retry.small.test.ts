import { describe, expect, test } from "bun:test";

import {
  createReachableRetry,
  UNREACHABLE_RETRY_MS,
  UNREACHABLE_WAIT_MS,
} from "@/client/lib/reachable-retry";
import { RequestFailure, sendRequest } from "@/client/lib/request-failure";

const unreachable = () =>
  sendRequest<string>(async () => {
    throw new TypeError("Failed to fetch");
  });

// 待つたびに、待った分だけ進む時計。
function retryOnClock() {
  let nowMs = 0;
  const slept: number[] = [];
  const retry = createReachableRetry({
    now: () => nowMs,
    sleep: async (ms) => {
      slept.push(ms);
      nowMs += ms;
    },
  });
  return { retry, slept };
}

const OPEN = new AbortController().signal;

describe("createReachableRetry", () => {
  test("waits before it asks again", async () => {
    const { retry, slept } = retryOnClock();

    await retry(async () => "read", OPEN);

    expect(slept).toEqual([UNREACHABLE_RETRY_MS]);
  });

  test("returns the answer once the server is back", async () => {
    const { retry } = retryOnClock();
    let turn = 0;

    const answer = await retry(() => {
      turn += 1;
      return turn < 3 ? unreachable() : Promise.resolve("read");
    }, OPEN);

    expect(answer).toBe("read");
  });

  test("gives up after the limit", async () => {
    const { retry, slept } = retryOnClock();

    await retry(unreachable, OPEN).catch(() => undefined);

    expect(slept.length * UNREACHABLE_RETRY_MS).toBe(UNREACHABLE_WAIT_MS);
  });

  test("throws the failure when it gives up", async () => {
    const { retry } = retryOnClock();

    const error = await retry(unreachable, OPEN).catch(
      (caught: unknown) => caught,
    );

    expect(error).toBeInstanceOf(RequestFailure);
  });

  test("stops at once when the server answers with a failure", async () => {
    const { retry, slept } = retryOnClock();

    await retry(async () => {
      throw new RequestFailure("Failed to load: 500");
    }, OPEN).catch(() => undefined);

    expect(slept).toHaveLength(1);
  });

  test("stops when the move was cancelled", async () => {
    const { retry, slept } = retryOnClock();
    const move = new AbortController();
    move.abort();

    await retry(unreachable, move.signal).catch(() => undefined);

    expect(slept).toHaveLength(1);
  });
});
