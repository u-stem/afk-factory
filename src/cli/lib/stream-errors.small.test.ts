import { describe, expect, test } from "bun:test";
import { EventEmitter } from "node:events";

import {
  outliveReader,
  outlivesReader,
  quietWriter,
  tolerateOutputErrors,
} from "@/cli/lib/stream-errors";

function fakeStream() {
  const emitter = new EventEmitter();
  return {
    on: (event: "error", listener: (error: NodeJS.ErrnoException) => void) =>
      emitter.on(event, listener),
    write: () => true,
    fail: (code: string) =>
      emitter.emit("error", Object.assign(new Error(code), { code })),
  };
}

function setup(guarded: boolean, outlives = false) {
  const stdout = fakeStream();
  const stderr = fakeStream();
  const exits: number[] = [];
  tolerateOutputErrors(
    { stdout, stderr },
    {
      guarded: () => guarded,
      outlivesReader: () => outlives,
      exit: (code) => exits.push(code),
    },
  );
  return { stdout, stderr, exits };
}

describe("tolerateOutputErrors", () => {
  test("ends quietly with 0 when the reader of the output closed", () => {
    const { stdout, exits } = setup(false);

    stdout.fail("EPIPE");

    expect(exits).toEqual([0]);
  });

  test("does not end while an operation that must not stop is running", () => {
    const { stdout, exits } = setup(true);

    stdout.fail("EPIPE");

    expect(exits).toEqual([]);
  });

  test("does not end while the rest of the items are still to be changed", () => {
    const { stdout, exits } = setup(false, true);

    stdout.fail("EPIPE");

    expect(exits).toEqual([]);
  });

  test("does not end when the terminal of the output closed", () => {
    const { stdout, exits } = setup(false);

    stdout.fail("EIO");

    expect(exits).toEqual([]);
  });

  test("throws when the output could not be written for another reason", () => {
    const { stdout } = setup(false);

    expect(() => stdout.fail("ENOSPC")).toThrow("ENOSPC");
  });

  test("keeps an operation that must not stop through any failure", () => {
    const { stdout } = setup(true);

    expect(() => stdout.fail("ENOSPC")).not.toThrow();
  });

  test.each(["EIO", "EPIPE"])(
    "does not end for %s on the error output",
    (code) => {
      const { stderr, exits } = setup(false);

      stderr.fail(code);

      expect(exits).toEqual([]);
    },
  );

  test("does not throw for a failure of the error output", () => {
    const { stderr } = setup(true);

    expect(() => stderr.fail("EIO")).not.toThrow();
  });
});

describe("quietWriter", () => {
  test("writes the text", () => {
    const written: string[] = [];

    quietWriter({ write: (text) => written.push(text) }, () => false)("a");

    expect(written).toEqual(["a"]);
  });

  function failing(code: string, guarded: boolean) {
    return quietWriter(
      {
        write: () => {
          throw Object.assign(new Error(code), { code });
        },
      },
      () => guarded,
    );
  }

  test.each(["EIO", "EPIPE"])("does not pass on %s", (code) => {
    expect(() => failing(code, false)("a")).not.toThrow();
  });

  test("passes on a failure that loses the result", () => {
    expect(() => failing("ENOSPC", false)("a")).toThrow("ENOSPC");
  });

  test.each([
    ["an error without a code", new Error("x")],
    ["a string", "x"],
  ])("passes on %s", (_name, thrown) => {
    const write = quietWriter(
      {
        write: () => {
          throw thrown;
        },
      },
      () => false,
    );

    expect(() => write("a")).toThrow("x");
  });

  test("passes on nothing while an operation must not stop", () => {
    expect(() => failing("ENOSPC", true)("a")).not.toThrow();
  });
});

describe("outliveReader", () => {
  test("keeps the process going from then on", () => {
    outliveReader();

    expect(outlivesReader()).toBe(true);
  });
});
