import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";

import { reportUncaughtErrors } from "@/server/infrastructure/uncaught-errors";

let written: unknown[][];
let spy: ReturnType<typeof spyOn<Console, "error">>;

beforeEach(() => {
  written = [];
  spy = spyOn(console, "error").mockImplementation((...args: unknown[]) => {
    written.push(args);
  });
});

afterEach(() => {
  spy.mockRestore();
});

function fakeProcess(execArgv: readonly string[] = []) {
  const listeners: [string, (error: unknown) => void][] = [];
  const exits: number[] = [];
  return {
    listeners,
    exits,
    target: {
      on: (event: string, listener: (error: unknown) => void) =>
        listeners.push([event, listener]),
      execArgv,
      exit: (code: number) => exits.push(code),
    },
    raise: (event: string, error: unknown) => {
      for (const [name, listener] of listeners) {
        if (name === event) listener(error);
      }
    },
  };
}

describe("reportUncaughtErrors", () => {
  test.each([
    ["uncaughtException", "Uncaught exception:"],
    ["unhandledRejection", "Unhandled rejection:"],
  ])("writes what %s brings and exits with 1", (event, message) => {
    const fake = fakeProcess();
    const error = new Error("boom");
    reportUncaughtErrors(fake.target, {});
    fake.raise(event, error);

    expect([written, fake.exits]).toEqual([[[message, error]], [1]]);
  });

  test("leaves out the text of a storage error", () => {
    const fake = fakeProcess();
    const error = new Error("SECRET value");
    error.name = "SQLiteError";
    reportUncaughtErrors(fake.target, {});
    fake.raise("uncaughtException", error);

    expect(String(written[0]?.[1])).toStartWith("SQLiteError\n");
    expect(String(written[0]?.[1])).not.toContain("SECRET");
  });

  test("exits even when the error cannot be written", () => {
    const fake = fakeProcess();
    spy.mockImplementation(() => {
      throw new Error("closed");
    });
    reportUncaughtErrors(fake.target, {});

    expect(() => fake.raise("uncaughtException", new Error("boom"))).toThrow(
      "closed",
    );
    expect(fake.exits).toEqual([1]);
  });

  test("keeps running under bun --hot", () => {
    const fake = fakeProcess(["--hot"]);
    reportUncaughtErrors(fake.target, {});
    fake.raise("uncaughtException", new Error("boom"));

    expect([written.length, fake.exits]).toEqual([1, []]);
  });

  test("listens once when the entry is evaluated again", () => {
    const fake = fakeProcess();
    const slots = {};
    reportUncaughtErrors(fake.target, slots);
    reportUncaughtErrors(fake.target, slots);

    expect(fake.listeners.map(([event]) => event)).toEqual([
      "uncaughtException",
      "unhandledRejection",
    ]);
  });
});
