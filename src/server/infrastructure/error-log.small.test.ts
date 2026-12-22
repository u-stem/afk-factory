import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";

import { DrizzleError, DrizzleQueryError } from "drizzle-orm";

import {
  errorLogger,
  errorNameLogger,
  logError,
} from "@/server/infrastructure/error-log";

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

// 保存先の例外。code は、実物の `bun:sqlite` と同じ持ち方にする。
function sqliteError(message = "SECRET value"): Error {
  const error = new Error(message);
  error.name = "SQLiteError";
  Reflect.set(error, "code", "SQLITE_FULL");
  return error;
}

// 問い合わせの値が、文に入る例外。値は、スタックの行に見える行も持つ。
function queryError(): Error {
  return new DrizzleQueryError(
    "insert into work_items",
    ["SECRET title\n    at SECRET (body)"],
    sqliteError(),
  );
}

// 1行だけ書いた、2つ目の引数。
function detail(): string {
  return String(written[0]?.[1]);
}

describe("logError with a storage error", () => {
  test.each([
    ["a failed query of drizzle", queryError()],
    [
      "an error of drizzle",
      new DrizzleError({ message: "SECRET query", cause: sqliteError() }),
    ],
    ["an error of SQLite", sqliteError()],
    ["an error caused by one", new Error("SECRET", { cause: sqliteError() })],
    [
      "an error caused deep down by one",
      new Error("SECRET", {
        cause: new Error("SECRET", {
          cause: new Error("SECRET", { cause: sqliteError() }),
        }),
      }),
    ],
  ])("leaves out the message of %s", (_name, error) => {
    logError("Failed", error);

    expect(detail()).not.toContain("SECRET");
  });

  test("starts with the label", () => {
    logError("Failed", queryError());

    expect(detail().split("\n")[0]).toBe(
      "Error, caused by SQLiteError SQLITE_FULL",
    );
  });

  test("keeps the frames of the stack", () => {
    logError("Failed", queryError());

    expect(detail()).toContain("error-log.small.test.ts");
  });

  test("keeps the frames of an error without a message", () => {
    logError("Failed", sqliteError(""));

    expect(detail()).toContain("error-log.small.test.ts");
  });

  test.each([
    ["has no stack", undefined],
    ["has a stack without its message", "Error: SECRET other\n    at SECRET"],
  ])("writes only the label when the error %s", (_name, stack) => {
    const error = sqliteError();
    Reflect.set(error, "stack", stack);

    logError("Failed", error);

    expect(detail()).toBe("SQLiteError SQLITE_FULL");
  });

  test("writes the message of the step as it is", () => {
    logError("Failed to purge", sqliteError());

    expect(written[0]?.[0]).toBe("Failed to purge");
  });
});

describe("logError with any other error", () => {
  const cycle = new Error("first");
  cycle.cause = new Error("second", { cause: cycle });

  test.each([
    ["an error", new TypeError("boom")],
    ["an error whose causes go in a circle", cycle],
    ["a value that is not an error", "boom"],
  ])("writes %s as it is", (_name, error) => {
    logError("Failed", error);

    expect(written[0]?.[1]).toBe(error);
  });
});

describe("errorLogger", () => {
  test("writes the error with the message of the step", () => {
    const error = new TypeError("boom");

    errorLogger("Error in the step:")(error);

    expect(written).toEqual([["Error in the step:", error]]);
  });

  test("leaves out the values of a storage error", () => {
    errorLogger("Error in the step:")(queryError());

    expect(detail()).not.toContain("SECRET");
  });
});

describe("errorNameLogger", () => {
  test("writes the name, without the message", () => {
    errorNameLogger("Error in the step:")(new TypeError("SECRET"));

    expect(written).toEqual([["Error in the step:", "TypeError"]]);
  });

  test("writes the cause and the code of a storage error", () => {
    errorNameLogger("Error in the step:")(queryError());

    expect(written).toEqual([
      ["Error in the step:", "Error, caused by SQLiteError SQLITE_FULL"],
    ]);
  });
});
