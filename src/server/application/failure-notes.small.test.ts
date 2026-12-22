import { describe, expect, test } from "bun:test";

import {
  createFailureNotes,
  errorLabel,
} from "@/server/application/failure-notes";

// 名前と code と原因を持つ例外を作る。文は、ログに出てはいけない値にする。
function failure(
  name: string,
  extra: { readonly code?: unknown; readonly cause?: unknown } = {},
): Error {
  const error = new Error("SECRET body", { cause: extra.cause });
  error.name = name;
  if (extra.code !== undefined) Reflect.set(error, "code", extra.code);
  return error;
}

describe("errorLabel", () => {
  test("is the name of the error", () => {
    expect(errorLabel(failure("TypeError"))).toBe("TypeError");
  });

  test.each(["SQLITE_FULL", "ENOSPC"])("adds the code %s", (code) => {
    expect(errorLabel(failure("Error", { code }))).toBe(`Error ${code}`);
  });

  test.each([
    ["a sentence", "SECRET body"],
    ["in lower case", "secret"],
    ["too long", "A".repeat(41)],
    ["not a string", 13],
  ])("leaves out a code that is %s", (_name, code) => {
    expect(errorLabel(failure("Error", { code }))).toBe("Error");
  });

  test("names the cause of a wrapped error", () => {
    const cause = failure("SQLiteError", { code: "SQLITE_FULL" });

    expect(errorLabel(failure("DrizzleError", { cause }))).toBe(
      "DrizzleError, caused by SQLiteError SQLITE_FULL",
    );
  });

  test("stops following the causes of a cause that points back to itself", () => {
    const error = failure("Error");
    error.cause = error;

    expect(errorLabel(error)).toBe("Error, caused by Error, caused by Error");
  });

  test("is unknown for a thrown value that is not an error", () => {
    expect(errorLabel("SECRET body")).toBe("unknown");
  });
});

function setUp() {
  const logs: string[] = [];
  return {
    logs,
    notes: createFailureNotes((message) => logs.push(message)),
  };
}

describe("createFailureNotes", () => {
  test("writes the step and the name of the error", () => {
    const { logs, notes } = setUp();

    notes.failed("key", "Failed to read", failure("TypeError"));

    expect(logs).toEqual(["Failed to read (TypeError)"]);
  });

  test("writes the same failure once while it goes on", () => {
    const { logs, notes } = setUp();

    notes.failed("key", "Failed to read", failure("TypeError"));
    notes.failed("key", "Failed to read", failure("TypeError"));

    expect(logs).toHaveLength(1);
  });

  test("writes again when the failure changes", () => {
    const { logs, notes } = setUp();

    notes.failed("key", "Failed to read", failure("TypeError"));
    notes.failed("key", "Failed to read", failure("RangeError"));

    expect(logs).toHaveLength(2);
  });

  test("writes again when the failure starts again", () => {
    const { logs, notes } = setUp();

    notes.failed("key", "Failed to read", failure("TypeError"));
    notes.succeeded("key");
    notes.failed("key", "Failed to read", failure("TypeError"));

    expect(logs).toHaveLength(2);
  });

  test("keeps the keys apart", () => {
    const { logs, notes } = setUp();

    notes.failed("a", "Failed to read", failure("TypeError"));
    notes.failed("b", "Failed to read", failure("TypeError"));

    expect(logs).toHaveLength(2);
  });

  test("forgets the keys under a prefix that are not kept", () => {
    const { logs, notes } = setUp();
    for (const key of ["draft|1", "draft|2", "post|1"]) {
      notes.failed(key, key, failure("TypeError"));
    }

    notes.keepOnly("draft|", new Set(["draft|2"]));
    for (const key of ["draft|1", "draft|2", "post|1"]) {
      notes.failed(key, key, failure("TypeError"));
    }

    expect(logs.slice(3)).toEqual(["draft|1 (TypeError)"]);
  });

  test("answers with what the task returned", async () => {
    const { notes } = setUp();

    expect(
      await notes.guard("key", "Failed to read", async () => "read", "not"),
    ).toBe("read");
  });

  test("answers with the fallback when the task throws", async () => {
    const { notes } = setUp();

    expect(
      await notes.guard(
        "key",
        "Failed to read",
        async () => {
          throw failure("TypeError");
        },
        "not",
      ),
    ).toBe("not");
  });

  test("writes again after the task has succeeded in between", async () => {
    const { logs, notes } = setUp();
    let fails = true;
    const run = () =>
      notes.guard(
        "key",
        "Failed to read",
        async () => {
          if (fails) throw failure("TypeError");
        },
        undefined,
      );

    await run();
    fails = false;
    await run();
    fails = true;
    await run();

    expect(logs).toEqual([
      "Failed to read (TypeError)",
      "Failed to read (TypeError)",
    ]);
  });
});
