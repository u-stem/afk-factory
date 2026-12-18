import { describe, expect, test } from "bun:test";

import {
  chooseDevPort,
  isRealFactoryPort,
  NoFreeDevPortError,
  WORKTREE_PORTS,
} from "./port";

const NONE_BUSY: ReadonlySet<number> = new Set();

describe("WORKTREE_PORTS", () => {
  test("covers 23502 to 23509", () => {
    expect(WORKTREE_PORTS).toEqual([
      23502, 23503, 23504, 23505, 23506, 23507, 23508, 23509,
    ]);
  });
});

describe("chooseDevPort", () => {
  test("leaves the port to the server in the main checkout", () => {
    const choice = chooseDevPort({ isWorktree: false, busyPorts: NONE_BUSY });

    expect(choice).toBeUndefined();
  });

  test("picks the first port of the range in a worktree", () => {
    const choice = chooseDevPort({
      isWorktree: true,
      busyPorts: NONE_BUSY,
    });

    expect(choice).toBe(23502);
  });

  test.each<[string, number[], number]>([
    ["first is busy", [23502], 23503],
    ["first two are busy", [23502, 23503], 23504],
    ["a gap in the middle", [23502, 23504], 23503],
    [
      "only the last is free",
      [23502, 23503, 23504, 23505, 23506, 23507, 23508],
      23509,
    ],
  ])("skips busy ports in a worktree (%s)", (_case, busy, expected) => {
    const choice = chooseDevPort({
      isWorktree: true,
      busyPorts: new Set(busy),
    });

    expect(choice).toBe(expected);
  });

  test("ignores busy ports outside the range", () => {
    const choice = chooseDevPort({
      isWorktree: true,
      busyPorts: new Set([23500, 23501]),
    });

    expect(choice).toBe(23502);
  });

  test("throws when every port in the range is busy", () => {
    expect(() =>
      chooseDevPort({
        isWorktree: true,
        busyPorts: new Set(WORKTREE_PORTS),
      }),
    ).toThrow(NoFreeDevPortError);
  });

  test("names the range and the fix when every port is busy", () => {
    expect(() =>
      chooseDevPort({
        isWorktree: true,
        busyPorts: new Set(WORKTREE_PORTS),
      }),
    ).toThrow(
      "No free port from 23502 to 23509 for the development server. Stop one of the servers using them, or start with PORT=<free port>.",
    );
  });
});

describe("isRealFactoryPort", () => {
  test.each([
    ["the first port", 23500, true],
    ["the last port", 23509, true],
    ["just below the range", 23499, false],
    ["just above the range", 23510, false],
  ])("answers for %s", (_case, port, expected) => {
    expect(isRealFactoryPort(port)).toBe(expected);
  });
});
