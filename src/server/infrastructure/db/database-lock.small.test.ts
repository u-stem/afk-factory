import { describe, expect, test } from "bun:test";

import {
  DATA_LOCKED_EXIT_CODE,
  heldMessage,
  holderPathOf,
  lockPathOf,
  parseHolder,
} from "@/server/infrastructure/db/database-lock";

const HOLDER = {
  pid: 4242,
  startedAt: "2026-12-18T01:02:03.000Z",
  port: 23500,
  checkout: "/Users/example/repo",
  tag: "v1.2.3",
  commit: "0123456789abcdef0123456789abcdef01234567",
};

describe("lockPathOf", () => {
  test("puts the lock file next to the database", () => {
    expect(lockPathOf("/Users/example/data/afk-factory.db")).toBe(
      "/Users/example/data/afk-factory.db.lock",
    );
  });
});

describe("holderPathOf", () => {
  test("puts the holder file next to the lock file", () => {
    expect(holderPathOf("/Users/example/data/afk-factory.db")).toBe(
      "/Users/example/data/afk-factory.db.lock.json",
    );
  });
});

describe("DATA_LOCKED_EXIT_CODE", () => {
  test("is a code that is neither success nor the generic failure", () => {
    expect([0, 1]).not.toContain(DATA_LOCKED_EXIT_CODE);
  });
});

describe("parseHolder", () => {
  test("reads a complete record", () => {
    expect(parseHolder(JSON.stringify(HOLDER))).toEqual(HOLDER);
  });

  test("reads a record whose version and port are unknown", () => {
    const text = JSON.stringify({
      ...HOLDER,
      port: null,
      tag: null,
      commit: null,
    });

    expect(parseHolder(text)).toEqual({
      ...HOLDER,
      port: null,
      tag: null,
      commit: null,
    });
  });

  test.each([
    ["text that is not JSON", "{not json"],
    ["an empty file", ""],
    ["JSON that is not an object", "[1, 2]"],
    ["a record without a pid", JSON.stringify({ ...HOLDER, pid: undefined })],
    ["a non-integer pid", JSON.stringify({ ...HOLDER, pid: 1.5 })],
    ["a zero pid", JSON.stringify({ ...HOLDER, pid: 0 })],
    [
      "a start time that is not a time",
      JSON.stringify({ ...HOLDER, startedAt: "x" }),
    ],
    ["a port out of range", JSON.stringify({ ...HOLDER, port: 70000 })],
  ])("treats %s as an unknown holder", (_case, text) => {
    expect(parseHolder(text)).toBeUndefined();
  });
});

describe("heldMessage", () => {
  test("names the database and the holder", () => {
    expect(
      heldMessage(
        "/Users/example/data/afk-factory.db",
        HOLDER,
        "This server did not start.",
      ),
    ).toBe(
      "Another server already holds the database /Users/example/data/afk-factory.db (pid 4242, port 23500, checkout /Users/example/repo, started 2026-12-18T01:02:03.000Z). Stop it first. This server did not start.",
    );
  });

  test("leaves out the port when the holder did not record one", () => {
    expect(
      heldMessage(
        "/Users/example/data/afk-factory.db",
        { ...HOLDER, port: null },
        "This server did not start.",
      ),
    ).not.toContain("port");
  });

  test("says the holder is unknown when nothing was recorded", () => {
    expect(
      heldMessage(
        "/Users/example/data/afk-factory.db",
        undefined,
        "This server did not start.",
      ),
    ).toBe(
      "Another server already holds the database /Users/example/data/afk-factory.db (the holder is unknown). Stop it first. This server did not start.",
    );
  });

  test("ends with the consequence the caller gave", () => {
    expect(
      heldMessage(
        "/Users/example/data/afk-factory.db",
        HOLDER,
        "The database was not reset.",
      ),
    ).toEndWith("Stop it first. The database was not reset.");
  });

  test("strips control characters from what the holder wrote", () => {
    const message = heldMessage(
      "/Users/example/data/afk-factory.db",
      { ...HOLDER, checkout: "/Users/example/\u001b[31mrepo" },
      "This server did not start.",
    );

    expect(message).not.toContain("\u001b");
  });
});
