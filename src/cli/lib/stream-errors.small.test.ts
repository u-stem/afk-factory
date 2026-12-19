import { describe, expect, test } from "bun:test";
import { EventEmitter } from "node:events";

import { quietWriter, tolerateOutputErrors } from "@/cli/lib/stream-errors";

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

function setup(guarded: boolean) {
  const stdout = fakeStream();
  const stderr = fakeStream();
  const exits: number[] = [];
  tolerateOutputErrors(
    { stdout, stderr },
    { guarded: () => guarded, exit: (code) => exits.push(code) },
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

  test.each(["EIO", "EBADF"])("does not end for %s on the output", (code) => {
    const { stdout, exits } = setup(false);

    stdout.fail(code);

    expect(exits).toEqual([]);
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

    quietWriter({ write: (text) => written.push(text) })("a");

    expect(written).toEqual(["a"]);
  });

  test("does not pass on a failure of the write", () => {
    const write = quietWriter({
      write: () => {
        throw new Error("EIO");
      },
    });

    expect(() => write("a")).not.toThrow();
  });
});
