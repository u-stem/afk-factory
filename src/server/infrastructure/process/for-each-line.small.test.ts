import { describe, expect, test } from "bun:test";

import { forEachLine } from "@/server/infrastructure/process/for-each-line";

async function linesOf(...chunks: readonly Uint8Array[]): Promise<string[]> {
  const lines: string[] = [];
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(chunk);
      controller.close();
    },
  });
  await forEachLine(stream, (line) => lines.push(line));
  return lines;
}

function bytes(text: string): Uint8Array {
  return new TextEncoder().encode(text);
}

describe("forEachLine", () => {
  test("passes each line on without its newline", async () => {
    expect(await linesOf(bytes("a\nb\n"))).toEqual(["a", "b"]);
  });

  test("joins a line that arrives in parts", async () => {
    expect(await linesOf(bytes("a"), bytes("b\nc"), bytes("\n"))).toEqual([
      "ab",
      "c",
    ]);
  });

  test("passes on the last line without a newline", async () => {
    expect(await linesOf(bytes("a\nb"))).toEqual(["a", "b"]);
  });

  test("keeps a character whose bytes arrive in two parts", async () => {
    const all = bytes("はい\n");

    expect(await linesOf(all.slice(0, 1), all.slice(1))).toEqual(["はい"]);
  });
});
