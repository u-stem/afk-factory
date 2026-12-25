import { describe, expect, test } from "bun:test";

import { createFailureNotes } from "@/server/application/failure-notes";
import { withoutFrame } from "@/server/application/loggable-error.test-support";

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

function setUp() {
  const logs: string[] = [];
  const raw: string[] = [];
  const failures: unknown[] = [];
  return {
    logs,
    raw,
    failures,
    notes: createFailureNotes(
      (message) => {
        raw.push(message);
        logs.push(withoutFrame(message));
      },
      (error) => failures.push(error),
    ),
  };
}

describe("createFailureNotes", () => {
  test("writes the step and the name of the error", () => {
    const { logs, notes } = setUp();

    notes.failed("key", "Failed to read", failure("TypeError"));

    expect(logs).toEqual(["Failed to read (TypeError)"]);
  });

  test("adds where the error was thrown", () => {
    const { raw, notes } = setUp();

    notes.failed("key", "Failed to read", failure("TypeError"));

    expect(raw[0]).toMatch(
      /^Failed to read \(TypeError\) at .*failure-notes\.small\.test\.ts:\d+:\d+\)?$/,
    );
  });

  test("writes a failure without a stack as the step and the name only", () => {
    const { raw, notes } = setUp();

    notes.failed("key", "Failed to read", "SECRET");

    expect(raw).toEqual(["Failed to read (unknown)"]);
  });

  test("hands over every failure, also the ones that are not written again", () => {
    const { logs, failures, notes } = setUp();
    const errors = [1, 2, 3].map(() => failure("TypeError"));

    for (const error of errors) notes.failed("key", "Failed to read", error);

    expect([logs.length, failures]).toEqual([1, errors]);
  });

  test("hands over the error of a guarded task", async () => {
    const { failures, notes } = setUp();
    const error = failure("TypeError");

    await notes.guard(
      "key",
      "Failed to read",
      () => Promise.reject(error),
      null,
    );

    expect(failures).toEqual([error]);
  });

  test("does not write again when only the place differs", () => {
    const { logs, notes } = setUp();

    notes.failed("key", "Failed to read", failure("TypeError"));
    notes.failed("key", "Failed to read", new TypeError("other place"));

    expect(logs).toHaveLength(1);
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
