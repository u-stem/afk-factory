import { describe, expect, test } from "bun:test";

import {
  createLineReader,
  readStreamLimited,
  streamOnDemand,
} from "@/cli/input";

const ENCODER = new TextEncoder();

function streamOf(...parts: readonly string[]): ReadableStream<Uint8Array> {
  return new ReadableStream({
    start(controller) {
      for (const part of parts) controller.enqueue(ENCODER.encode(part));
      controller.close();
    },
  });
}

describe("readStreamLimited", () => {
  test("joins the chunks into one text", async () => {
    expect(await readStreamLimited(streamOf("説", "明"), 100)).toEqual({
      kind: "ok",
      text: "説明",
    });
  });

  test("reads a stream that holds exactly the limit", async () => {
    expect(await readStreamLimited(streamOf("abcd"), 4)).toEqual({
      kind: "ok",
      text: "abcd",
    });
  });

  test("stops at the chunk that goes over the limit", async () => {
    expect(await readStreamLimited(streamOf("abc", "de"), 4)).toEqual({
      kind: "too_large",
    });
  });

  test("reads an empty stream as an empty text", async () => {
    expect(await readStreamLimited(streamOf(), 4)).toEqual({
      kind: "ok",
      text: "",
    });
  });
});

describe("createLineReader", () => {
  // 入力の流れを開く関数。
  const opening =
    (...parts: readonly string[]) =>
    () =>
      streamOf(...parts);

  async function readAll(
    read: () => Promise<string | undefined>,
    count: number,
  ): Promise<(string | undefined)[]> {
    const lines: (string | undefined)[] = [];
    for (let index = 0; index < count; index += 1) lines.push(await read());
    return lines;
  }

  test("reads the lines one by one without the line breaks", async () => {
    const { read } = createLineReader(opening("a\nb\n"));

    expect(await readAll(read, 2)).toEqual(["a", "b"]);
  });

  test("gives nothing after the last line", async () => {
    const { read } = createLineReader(opening("a\n"));

    expect(await readAll(read, 2)).toEqual(["a", undefined]);
  });

  test("gives nothing for an input that was closed at once", async () => {
    const { read } = createLineReader(opening());

    expect(await read()).toBeUndefined();
  });

  test("gives the last line that has no line break", async () => {
    const { read } = createLineReader(opening("a\nb"));

    expect(await readAll(read, 3)).toEqual(["a", "b", undefined]);
  });

  test("drops the carriage return of a line", async () => {
    const { read } = createLineReader(opening("a\r\nb\r"));

    expect(await readAll(read, 2)).toEqual(["a", "b"]);
  });

  test("gives an empty line as it is", async () => {
    const { read } = createLineReader(opening("\n\n"));

    expect(await readAll(read, 3)).toEqual(["", "", undefined]);
  });

  test("joins a line that came in pieces", async () => {
    const { read } = createLineReader(opening("ab", "c\nd", "\n"));

    expect(await readAll(read, 2)).toEqual(["abc", "d"]);
  });

  test("joins a character that came in pieces", async () => {
    const bytes = new TextEncoder().encode("あ\n");
    const { read } = createLineReader(
      () =>
        new ReadableStream({
          start(controller) {
            controller.enqueue(bytes.slice(0, 2));
            controller.enqueue(bytes.slice(2));
            controller.close();
          },
        }),
    );

    expect(await read()).toBe("あ");
  });

  test("does not open the input before it is read", () => {
    let opened = 0;
    createLineReader(() => {
      opened += 1;
      return streamOf();
    });

    expect(opened).toBe(0);
  });

  test("opens the input once for all the lines", async () => {
    let opened = 0;
    const { read } = createLineReader(() => {
      opened += 1;
      return streamOf("a\nb\n");
    });
    await readAll(read, 3);

    expect(opened).toBe(1);
  });

  test("closes the input that was opened", async () => {
    let cancelled = 0;
    const lines = createLineReader(
      () =>
        new ReadableStream({
          pull(controller) {
            controller.enqueue(new TextEncoder().encode("a\n"));
          },
          cancel() {
            cancelled += 1;
          },
        }),
    );
    await lines.read();
    await lines.close();

    expect(cancelled).toBe(1);
  });

  test("does not open the input when it is closed without a read", async () => {
    let opened = 0;
    const lines = createLineReader(() => {
      opened += 1;
      return streamOf();
    });
    await lines.close();

    expect(opened).toBe(0);
  });
});

describe("streamOnDemand", () => {
  // 端末の代わり。1回の読み取りで、1行を渡す。
  function terminal(...typed: readonly string[]) {
    const left = [...typed];
    let reads = 0;
    return {
      reads: () => reads,
      read: async (chunk: Uint8Array) => {
        reads += 1;
        return ENCODER.encodeInto(left.shift() ?? "", chunk).written;
      },
    };
  }

  test("reads once for one line, and leaves the next line to others", async () => {
    const keyboard = terminal("yes\n", "password\n");
    const { read } = createLineReader(() => streamOnDemand(keyboard.read));

    expect([await read(), keyboard.reads()]).toEqual(["yes", 1]);
  });

  test("reads on when the next line is asked for", async () => {
    const { read } = createLineReader(() =>
      streamOnDemand(terminal("a\n", "b\n").read),
    );

    expect([await read(), await read()]).toEqual(["a", "b"]);
  });

  test("ends when the terminal is closed", async () => {
    const { read } = createLineReader(() => streamOnDemand(terminal().read));

    expect(await read()).toBeUndefined();
  });

  test("passes on a failure to read", async () => {
    const { read } = createLineReader(() =>
      streamOnDemand(() => Promise.reject(new Error("no terminal"))),
    );

    await expect(read()).rejects.toThrow("no terminal");
  });
});
