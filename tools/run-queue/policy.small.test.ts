import { describe, expect, test } from "bun:test";

import {
  decideQueueUse,
  formatAcquiredLine,
  formatDuration,
  formatReminderLine,
  formatWaitingLine,
  HELD_ENV,
  type Owner,
  parseOwner,
  serializeOwner,
  SKIP_ENV,
  ticketName,
} from "./policy";

const LOCK = "/tmp/afktory-run-queue-501/lock";

const OWNER: Owner = {
  pid: 4242,
  label: "test:parallel",
  cwd: "/work/tree",
  since: "2026-12-17T07:00:00.000Z",
};

describe("decideQueueUse", () => {
  test("queues when nothing says otherwise", () => {
    expect(decideQueueUse({}, LOCK)).toBe("queue");
  });

  test("skips when the skip variable is set", () => {
    expect(decideQueueUse({ [SKIP_ENV]: "1" }, LOCK)).toBe("skip");
  });

  test.each([
    ["empty", ""],
    ["zero", "0"],
    ["false", "false"],
  ])("does not skip for a falsy skip value (%s)", (_case, value) => {
    expect(decideQueueUse({ [SKIP_ENV]: value }, LOCK)).toBe("queue");
  });

  test("skips on CI", () => {
    expect(decideQueueUse({ CI: "true" }, LOCK)).toBe("ci");
  });

  test("queues when CI is explicitly false", () => {
    expect(decideQueueUse({ CI: "false" }, LOCK)).toBe("queue");
  });

  test("skips when a parent already holds this lock", () => {
    expect(decideQueueUse({ [HELD_ENV]: LOCK }, LOCK)).toBe("held");
  });

  test("queues when the inherited lock is a different one", () => {
    expect(decideQueueUse({ [HELD_ENV]: "/elsewhere/lock" }, LOCK)).toBe(
      "queue",
    );
  });
});

describe("owner serialization", () => {
  test("round-trips an owner", () => {
    expect(parseOwner(serializeOwner(OWNER))).toEqual(OWNER);
  });

  test.each([
    ["empty text", ""],
    ["not JSON", "pid 1"],
    ["missing fields", '{"pid":1}'],
    ["non-positive pid", '{"pid":0,"label":"a","cwd":"b","since":"c"}'],
    [
      "a sequence for the terminal",
      serializeOwner({ ...OWNER, label: "\u001B[2J" }),
    ],
    ["a second line", serializeOwner({ ...OWNER, cwd: "/work\nDone." })],
    ["a very long text", serializeOwner({ ...OWNER, since: "9".repeat(2000) })],
  ])("rejects an unreadable owner (%s)", (_case, text) => {
    expect(parseOwner(text)).toBeUndefined();
  });
});

describe("formatDuration", () => {
  test.each([
    ["under a second", 400, "0s"],
    ["seconds", 45_000, "45s"],
    ["minutes", 125_000, "2m 05s"],
    ["hours", 3_900_000, "1h 05m"],
  ])("formats %s", (_case, ms, text) => {
    expect(formatDuration(ms)).toBe(text);
  });
});

describe("messages", () => {
  test("the waiting line names the holder", () => {
    expect(
      formatWaitingLine({
        owner: OWNER,
        ahead: 0,
        heldForMs: 125_000,
      }),
    ).toBe(
      `[run-queue] Waiting for another heavy run: pid 4242, "test:parallel", /work/tree, since 2026-12-17T07:00:00.000Z (2m 05s ago). Set ${SKIP_ENV}=1 to skip the queue.`,
    );
  });

  test("the waiting line counts the waiters ahead", () => {
    expect(
      formatWaitingLine({ owner: OWNER, ahead: 2, heldForMs: 1000 }),
    ).toContain("2 waiting ahead of you");
  });

  test("the waiting line copes with an unknown holder", () => {
    expect(
      formatWaitingLine({ owner: undefined, ahead: 0, heldForMs: undefined }),
    ).toContain("holder not known yet");
  });

  test("the reminder line is short", () => {
    expect(
      formatReminderLine({ waitedMs: 30_000, owner: OWNER, ahead: 1 }),
    ).toBe(
      "[run-queue] Still waiting (30s): pid 4242, 1 waiting ahead of you.",
    );
  });

  test("the acquired line says how long it waited", () => {
    expect(formatAcquiredLine(61_000)).toBe(
      "[run-queue] Starting after waiting 1m 01s.",
    );
  });
});

describe("ticketName", () => {
  test("orders by arrival time as text", () => {
    const early = ticketName(9_000, 1, "a");
    const late = ticketName(10_000, 1, "a");
    expect(early < late).toBe(true);
  });

  test("breaks a tie on the same millisecond by pid as a number", () => {
    const names = [ticketName(5, 20, "b"), ticketName(5, 3, "a")];
    expect(names.toSorted()).toEqual([
      ticketName(5, 3, "a"),
      ticketName(5, 20, "b"),
    ]);
  });
});
