import { describe, expect, test } from "bun:test";

import {
  errorKind,
  errorLabel,
  loggableError,
  NameOnly,
  topFrameOf,
} from "@/server/application/loggable-error";
import { failedQuery } from "@/server/application/loggable-error.test-support";

// 名前と code と原因を持つ例外を作る。文は、ログに出てはいけない値にする。
function failure(
  name: unknown,
  extra: { readonly code?: unknown; readonly cause?: unknown } = {},
): Error {
  const error = new Error("SECRET body", { cause: extra.cause });
  Reflect.set(error, "name", name);
  if (extra.code !== undefined) Reflect.set(error, "code", extra.code);
  return error;
}

// 読むと投げる欄を持つ例外。
function throwingOn(property: "name" | "code" | "cause"): Error {
  const error = new Error("SECRET body");
  Object.defineProperty(error, property, {
    get: () => {
      throw new Error("SECRET getter");
    },
  });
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

  test("keeps the message of a constraint of SQLite, which names the column", () => {
    const error = new Error("UNIQUE constraint failed: t.a");
    error.name = "SQLiteError";
    Reflect.set(error, "code", "SQLITE_CONSTRAINT_UNIQUE");

    expect(errorLabel(error)).toBe(
      "SQLiteError SQLITE_CONSTRAINT_UNIQUE: UNIQUE constraint failed: t.a",
    );
  });

  test("leaves out the message of another error with the code of a constraint", () => {
    const error = failure("Error", { code: "SQLITE_CONSTRAINT_UNIQUE" });

    expect(errorLabel(error)).toBe("Error SQLITE_CONSTRAINT_UNIQUE");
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

  test.each([
    ["a thrown value that is not an error", "SECRET body"],
    ["an error with a symbol for a name", failure(Symbol("SECRET"))],
    ["an error with an object for a name", failure({ toString: () => "S" })],
    ["an error whose name throws", throwingOn("name")],
    ["an error whose code throws", throwingOn("code")],
    ["an error whose cause throws", throwingOn("cause")],
  ])("is unknown for %s", (_name, error) => {
    expect(errorLabel(error)).toBe("unknown");
  });
});

describe("errorKind", () => {
  test("names the error, its code and its causes", () => {
    const cause = failure("SQLiteError", { code: "SQLITE_CONSTRAINT_UNIQUE" });

    expect(errorKind(failure("TypeError", { cause }))).toBe(
      "TypeError, caused by SQLiteError SQLITE_CONSTRAINT_UNIQUE",
    );
  });

  test("stops at an error that causes itself", () => {
    const error = failure("TypeError");
    error.cause = error;

    expect(errorKind(error)).toBe(
      "TypeError, caused by TypeError, caused by TypeError",
    );
  });

  test.each([
    ["a name with other text", failure("SECRET body Error"), "Error"],
    ["a name that is not a string", failure(3), "Error"],
    [
      "a code that is a text",
      failure("TypeError", { code: "a b" }),
      "TypeError",
    ],
    ["a value that is not an error", "SECRET", "unknown"],
    ["a name that throws", throwingOn("name"), "unknown"],
    ["a cause that throws", throwingOn("cause"), "unknown"],
  ])("keeps nothing else of %s", (_case, error, kind) => {
    expect(errorKind(error)).toBe(kind);
  });
});

describe("loggableError of a NameOnly", () => {
  test("is the label of the error", () => {
    expect(loggableError(new NameOnly(failure("TypeError")))).toBe("TypeError");
  });
});

describe("topFrameOf", () => {
  test("is the first place of the stack", () => {
    expect(topFrameOf(new Error("boom"))).toContain(
      "loggable-error.small.test.ts",
    );
  });

  test("is not read from the lines of the message", () => {
    expect(topFrameOf(new Error("a\n    at SECRET"))).not.toContain("SECRET");
  });

  test.each([
    ["a value that is not an error", "boom"],
    ["an error whose stack is not a string", { stack: 1 }],
  ])("is nothing for %s", (_name, extra) => {
    const value =
      typeof extra === "string" ? extra : Object.assign(new Error("a"), extra);

    expect(topFrameOf(value)).toBeUndefined();
  });
});

function sqliteError(): Error {
  return failure("SQLiteError", { code: "SQLITE_FULL" });
}

describe("loggableError of a storage error", () => {
  test.each([
    ["a failed query", failedQuery()],
    ["an error of drizzle", failure("DrizzleError")],
    ["an error of SQLite", sqliteError()],
    ["an error caused by one", failure("Error", { cause: sqliteError() })],
    [
      "a collection of errors that holds one",
      new AggregateError([new Error("SECRET"), sqliteError()], "SECRET"),
    ],
    [
      "a collection whose member is caused by one",
      new AggregateError(
        [failure("Error", { cause: failedQuery() })],
        "SECRET",
      ),
    ],
    ["a thrown object caused by one", { cause: sqliteError() }],
  ])("leaves out the message of %s", (_name, error) => {
    expect(String(loggableError(error))).not.toContain("SECRET");
  });

  test("starts with the label", () => {
    expect(String(loggableError(sqliteError())).split("\n")[0]).toBe(
      "SQLiteError SQLITE_FULL",
    );
  });

  test("keeps the frames of the stack", () => {
    expect(String(loggableError(sqliteError()))).toContain(
      "loggable-error.small.test.ts",
    );
  });

  test("names the members of a collection of errors", () => {
    const error = new AggregateError([sqliteError()], "SECRET");

    expect(String(loggableError(error)).split("\n").slice(0, 2)).toEqual([
      "AggregateError",
      "  SQLiteError SQLITE_FULL",
    ]);
  });
});

describe("loggableError of any other error", () => {
  const cycle = new Error("first");
  cycle.cause = new Error("second", { cause: cycle });

  test.each([
    ["an error", new TypeError("boom")],
    ["a collection of errors", new AggregateError([new Error("a")], "b")],
    ["an error whose causes go in a circle", cycle],
    ["an object with a query only", { query: "q" }],
    ["a value that is not an error", "boom"],
    ["null", null],
  ])("is %s itself", (_name, error) => {
    expect(loggableError(error)).toBe(error);
  });

  test("is unknown for an error that cannot be looked at", () => {
    expect(loggableError(throwingOn("cause"))).toBe("unknown");
  });
});
