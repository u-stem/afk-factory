import { describe, expect, test } from "bun:test";

import { readStreamLimited } from "@/cli/input";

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
