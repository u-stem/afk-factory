import { describe, expect, test } from "bun:test";

import {
  parseAnswerLine,
  readAnswerStream,
} from "@/client/features/assistant/api/answer-stream";
import type { AnswerEvent } from "@/client/features/assistant/lib/conversation";

const encoder = new TextEncoder();

function streamOf(
  chunks: readonly Uint8Array[],
  error?: Error,
): ReadableStream<Uint8Array> {
  let next = 0;
  return new ReadableStream<Uint8Array>({
    pull(controller) {
      const chunk = chunks[next];
      next += 1;
      if (chunk !== undefined) controller.enqueue(chunk);
      else if (error === undefined) controller.close();
      else controller.error(error);
    },
  });
}

async function read(chunks: readonly Uint8Array[], error?: Error) {
  const events: AnswerEvent[] = [];
  const end = await readAnswerStream(streamOf(chunks, error), (event) =>
    events.push(event),
  );
  return { end, events };
}

const line = (value: unknown) => `${JSON.stringify(value)}\n`;
const text = { type: "text", text: "日本語" } as const;
const done = { type: "done", sources: [] } as const;

describe("parseAnswerLine", () => {
  test.each([
    ["text", { type: "text", text: "a" }],
    ["reset", { type: "reset" }],
    ["tool for the docs", { type: "tool", tool: "search_docs" }],
    ["tool for a section", { type: "tool", tool: "read_doc" }],
    [
      "tool for a work item",
      { type: "tool", tool: "read_work_item", number: null },
    ],
    [
      "done",
      {
        type: "done",
        sources: [
          { type: "doc", page: "cli", heading: "入れる" },
          { type: "work_item", number: 2, id: "a-1", title: "t" },
        ],
      },
    ],
    ["failed", { type: "failed", reason: "budget_exceeded" }],
  ])("reads %s", (_case, value) => {
    expect(parseAnswerLine(JSON.stringify(value))).toEqual(
      expect.objectContaining(value),
    );
  });

  test.each([
    ["not JSON", "not json"],
    ["an empty line", ""],
    ["an unknown type", '{"type":"other"}'],
    ["an unknown reason", '{"type":"failed","reason":"bored"}'],
    [
      "a source that would leave the docs",
      '{"type":"done","sources":[{"type":"doc","page":"../x","heading":null}]}',
    ],
  ])("drops %s", (_case, value) => {
    expect(parseAnswerLine(value)).toBeUndefined();
  });
});

describe("readAnswerStream", () => {
  test("reads one event for each line", async () => {
    const { events } = await read([encoder.encode(line(text) + line(done))]);

    expect(events).toEqual([text, done]);
  });

  test("joins a line and its characters split between chunks", async () => {
    const bytes = encoder.encode(line(text) + line(done));
    const chunks = Array.from(bytes, (byte) => new Uint8Array([byte]));

    const { events } = await read(chunks);

    expect(events).toEqual([text, done]);
  });

  test("skips a line it does not know", async () => {
    const { events } = await read([
      encoder.encode(`{"type":"new"}\n${line(done)}`),
    ]);

    expect(events).toEqual([done]);
  });

  test("reads a last line without a newline", async () => {
    const { events } = await read([encoder.encode(JSON.stringify(done))]);

    expect(events).toEqual([done]);
  });

  test.each([
    ["done", done],
    ["failed", { type: "failed", reason: "failed" }],
  ])("is finished after %s", async (_case, value) => {
    const { end } = await read([encoder.encode(line(value))]);

    expect(end).toBe("finished");
  });

  test("is cut when the stream ends without the last event", async () => {
    const { end } = await read([encoder.encode(line(text))]);

    expect(end).toBe("cut");
  });

  test("is cut when reading fails, after telling what arrived", async () => {
    const result = await read(
      [encoder.encode(line(text))],
      new Error("reset by peer"),
    );

    expect(result).toEqual({ end: "cut", events: [text] });
  });
});
