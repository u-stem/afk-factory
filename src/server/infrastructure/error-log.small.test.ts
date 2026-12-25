import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";

import { DrizzleError, DrizzleQueryError } from "drizzle-orm";

import { CountedFailure, NameOnly } from "@/server/application/loggable-error";
import type { InternalErrorSource } from "@/server/domain/internal-error";
import { createErrorLog, logError } from "@/server/infrastructure/error-log";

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

const NOW = new Date("2026-12-25T03:04:05.000Z");

type Counted = {
  readonly at: Date;
  readonly source: InternalErrorSource;
  readonly kind: string;
};

// `failing` が真の間は、保存先が書けない。
function setUpLog() {
  const counted: Counted[] = [];
  const store = { failing: false };
  const clock = { at: NOW };
  const logOf = createErrorLog({
    store: {
      add: (error) => {
        if (store.failing) throw sqliteError();
        counted.push(error);
      },
    },
    clock: { now: () => clock.at },
  });
  const kinds = () => counted.map(({ kind }) => kind);
  return { counted, kinds, store, clock, logOf };
}

// 保存は、その場の処理が終わった後の microtask で行う。
async function settled(): Promise<void> {
  await Promise.resolve();
}

describe("createErrorLog", () => {
  test("counts an error with its place, its kind and the time it happened", async () => {
    const { counted, clock, logOf } = setUpLog();

    logOf("run").logError("Failed", new TypeError("SECRET"));
    clock.at = new Date("2026-12-25T09:00:00.000Z");
    await settled();

    expect(counted).toEqual([{ at: NOW, source: "run", kind: "TypeError" }]);
  });

  test("counts errors of different runs, paths and repositories in one place", async () => {
    const { counted, logOf } = setUpLog();
    const log = logOf("run");

    log.logError("Failed to read a.ts in acme/blog of run 1:", new Error("a"));
    log.logError("Failed to read b.ts in acme/shop of run 2:", new Error("b"));
    await settled();

    expect(new Set(counted.map((one) => `${one.source} ${one.kind}`))).toEqual(
      new Set(["run Error"]),
    );
  });

  test("does not count until the caller has finished its transaction", () => {
    const { counted, logOf } = setUpLog();

    logOf("run").logError("Failed", new Error("boom"));

    expect(counted).toEqual([]);
  });

  test.each([
    ["a number", 3],
    ["a reason", "reason=agent_error"],
    ["a failure that the seam has counted", new CountedFailure("no network")],
  ])("writes %s without counting it", async (_case, value) => {
    const { counted, logOf } = setUpLog();

    logOf("run").logError("Noted:", value);
    await settled();

    expect([written, counted]).toEqual([[["Noted:", value]], []]);
  });

  test("writes only the name of a NameOnly, and counts its error", async () => {
    const { kinds, logOf } = setUpLog();

    logOf("assistant").logError(
      "Failed",
      new NameOnly(new TypeError("SECRET")),
    );
    await settled();

    expect([written, kinds()]).toEqual([
      [["Failed", "TypeError"]],
      ["TypeError"],
    ]);
  });

  test("counts an error without writing it", async () => {
    const { kinds, logOf } = setUpLog();

    logOf("update").countError(new RangeError("boom"));
    await settled();

    expect([written, kinds()]).toEqual([[], ["RangeError"]]);
  });

  test("counts an error at once when the process is about to end", () => {
    const { counted, logOf } = setUpLog();

    logOf("uncaught").countErrorNow(new RangeError("boom"));

    expect([written, counted]).toEqual([
      [],
      [{ at: NOW, source: "uncaught", kind: "RangeError" }],
    ]);
  });

  test("does not count at once what the seam has counted", () => {
    const { counted, logOf } = setUpLog();

    logOf("uncaught").countErrorNow(new CountedFailure("no network"));

    expect(counted).toEqual([]);
  });

  test("counts a returned failure by its fixed kind", async () => {
    const { counted, logOf } = setUpLog();

    logOf("github").countFailure("gh_network");
    await settled();

    expect(counted).toEqual([
      { at: NOW, source: "github", kind: "gh_network" },
    ]);
  });

  test("keeps no message of a constraint error of SQLite", async () => {
    const { kinds, logOf } = setUpLog();
    const error = sqliteError("UNIQUE constraint failed: SECRET");
    Reflect.set(error, "code", "SQLITE_CONSTRAINT_UNIQUE");

    logOf("run").logError("Failed", error);
    await settled();

    expect(kinds()).toEqual(["SQLiteError SQLITE_CONSTRAINT_UNIQUE"]);
  });
});

describe("createErrorLog while the store cannot be written", () => {
  test("goes on, writes every error, and says once that it cannot count", async () => {
    const { store, logOf } = setUpLog();
    store.failing = true;
    const log = logOf("run");

    for (const step of ["first", "second", "third"]) {
      log.logError(step, new Error("boom"));
    }
    await settled();

    expect(written.map(([message]) => message)).toEqual([
      "first",
      "second",
      "third",
      "Failed to count an internal error:",
    ]);
  });

  test("does not throw when it counts at once", () => {
    const { store, logOf } = setUpLog();
    store.failing = true;

    logOf("uncaught").countErrorNow(new Error("boom"));

    expect(written.map(([message]) => message)).toEqual([
      "Failed to count an internal error:",
    ]);
  });

  test("does not count its own failure when the store works again", async () => {
    const { kinds, store, logOf } = setUpLog();
    store.failing = true;
    logOf("run").countError(new Error("boom"));
    await settled();

    store.failing = false;
    logOf("run").countError(new TypeError("boom"));
    await settled();

    expect(kinds()).toEqual(["TypeError"]);
  });

  test("says it again after the store has worked", async () => {
    const { store, logOf } = setUpLog();
    for (const failing of [true, false, true]) {
      store.failing = failing;
      logOf("run").countError(new Error("boom"));
      await settled();
    }

    expect(written).toHaveLength(2);
  });
});

describe("errorLogger", () => {
  test("writes the error with the message of the step", () => {
    const error = new TypeError("boom");

    setUpLog().logOf("run").errorLogger("Error in the step:")(error);

    expect(written).toEqual([["Error in the step:", error]]);
  });

  test("leaves out the values of a storage error", () => {
    setUpLog().logOf("run").errorLogger("Error in the step:")(queryError());

    expect(detail()).not.toContain("SECRET");
  });
});

describe("the count of the loggers", () => {
  test("takes the kind from the thrown error, not from the written text", async () => {
    const { kinds, logOf } = setUpLog();
    const log = logOf("away");

    log.errorLogger("Error in the step:")(queryError());
    log.errorNameLogger("Error in the step:")(queryError());
    await settled();

    expect(kinds()).toEqual([
      "Error, caused by SQLiteError SQLITE_FULL",
      "Error, caused by SQLiteError SQLITE_FULL",
    ]);
  });

  test("counts a thrown value that is not an error as unknown", async () => {
    const { kinds, logOf } = setUpLog();

    logOf("away").errorLogger("Error in the step:")("SECRET");
    await settled();

    expect(kinds()).toEqual(["unknown"]);
  });
});

describe("errorNameLogger", () => {
  test("writes the name, without the message", () => {
    setUpLog().logOf("run").errorNameLogger("Error in the step:")(
      new TypeError("SECRET"),
    );

    expect(written).toEqual([["Error in the step:", "TypeError"]]);
  });

  test("writes the cause and the code of a storage error", () => {
    setUpLog().logOf("run").errorNameLogger("Error in the step:")(queryError());

    expect(written).toEqual([
      ["Error in the step:", "Error, caused by SQLiteError SQLITE_FULL"],
    ]);
  });
});
