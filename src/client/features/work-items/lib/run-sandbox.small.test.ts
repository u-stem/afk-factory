import { describe, expect, test } from "bun:test";

import {
  isTroubled,
  mayUseSandbox,
  sandboxViewOf,
} from "@/client/features/work-items/lib/run-sandbox";

describe("mayUseSandbox", () => {
  test.each([
    ["running", "running", true, true],
    ["paused", "paused", true, true],
    ["failed", "awaiting_input", true, true],
    ["failed", "failed", true, false],
    ["succeeded", "in_review", true, false],
    ["failed", "awaiting_input", false, false],
  ] as const)(
    "answers for a run that is %s of an item that is %s (newest: %p)",
    (result, status, newest, expected) => {
      expect(mayUseSandbox({ result }, status, newest)).toBe(expected);
    },
  );
});

describe("sandboxViewOf", () => {
  const DB = { name: "db", state: "running", memoryBytes: 1 } as const;

  test("shows the memory and the containers of a running sandbox", () => {
    expect(
      sandboxViewOf({
        state: "running",
        usage: {
          memory: { used: 1_200_000_000, total: 8_600_000_000 },
          containers: [DB],
          omittedContainers: 0,
        },
      }),
    ).toEqual({
      fact: "メモリ 1.2 GB / 8.6 GB",
      containers: [DB],
      note: undefined,
    });
  });

  test("says what it could not read", () => {
    expect(
      sandboxViewOf({
        state: "running",
        usage: { memory: null, containers: null, omittedContainers: 0 },
      }),
    ).toEqual({
      fact: undefined,
      containers: [],
      note: "Docker の様子を読めません",
    });
  });

  test.each([{ state: "making" }, { state: "running", usage: null }] as const)(
    "shows the state alone: %j",
    (sandbox) => {
      expect(sandboxViewOf(sandbox)).toEqual({
        fact: undefined,
        containers: [],
        note: undefined,
      });
    },
  );

  test("tells what happens to a stopped sandbox", () => {
    expect(sandboxViewOf({ state: "stopped" }).note).toBe(
      "続けると、同じ VM を使います",
    );
  });
});

describe("isTroubled", () => {
  test("marks a container that does not work well", () => {
    expect(
      (
        [
          "starting",
          "running",
          "unhealthy",
          "restarting",
          "finished",
          "failed",
          "stopped",
        ] as const
      ).filter(isTroubled),
    ).toEqual(["unhealthy", "restarting", "failed"]);
  });
});
