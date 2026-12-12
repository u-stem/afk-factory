import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { createWorkLogReader } from "@/server/infrastructure/agent/work-log-reader";

const RUN_ID = "0190a3b4-1c2d-7e3f-8a9b-0c1d2e3f4a5b";
const TIME = "2026-12-05T08:25:24.287Z";

let runsDir: string;

beforeEach(() => {
  runsDir = mkdtempSync(join(tmpdir(), "work-log-reader-"));
  mkdirSync(join(runsDir, RUN_ID));
});

afterEach(() => {
  rmSync(runsDir, { recursive: true, force: true });
});

function write(content: string | Uint8Array) {
  writeFileSync(join(runsDir, RUN_ID, "agent.jsonl"), content);
}

function line(value: unknown): string {
  return `${JSON.stringify(value)}\n`;
}

function assistantText(text: string): string {
  return line({
    type: "assistant",
    timestamp: TIME,
    parent_tool_use_id: null,
    message: { content: [{ type: "text", text }] },
  });
}

function texts(lines: readonly { readonly kind: string }[]): string[] {
  return lines.flatMap((entry) =>
    "text" in entry && typeof entry.text === "string" ? [entry.text] : [],
  );
}

function reader(maxBytes?: number) {
  return createWorkLogReader({ dirs: { runs: runsDir }, maxBytes });
}

describe("createWorkLogReader", () => {
  test("returns nothing for a run without an output file", async () => {
    expect(await reader().read("0190a3b4-0000-7000-8000-000000000000")).toEqual(
      { lines: [], headCut: false },
    );
  });

  test("returns nothing for an empty file", async () => {
    write("");

    expect(await reader().read(RUN_ID)).toEqual({ lines: [], headCut: false });
  });

  test("reads the lines of the file in order", async () => {
    write(assistantText("one") + assistantText("two"));

    const { lines } = await reader().read(RUN_ID);

    expect(texts(lines)).toEqual(["one", "two"]);
  });

  test("does not cut a file that fits", async () => {
    write(assistantText("one"));

    expect((await reader().read(RUN_ID)).headCut).toBe(false);
  });

  test("skips a broken line and keeps the lines around it", async () => {
    write(
      `${assistantText("one")}{"type":"assi\nnot json\n${assistantText("two")}`,
    );

    const { lines } = await reader().read(RUN_ID);

    expect(texts(lines)).toEqual(["one", "two"]);
  });

  test("reads a last line that was cut off by a write in progress as nothing", async () => {
    write(`${assistantText("one")}{"type":"assistant","time`);

    const { lines } = await reader().read(RUN_ID);

    expect(texts(lines)).toEqual(["one"]);
  });

  test("keeps the launches of several starts in one run", async () => {
    write(
      line({ type: "system", subtype: "init", written_at: TIME }) +
        assistantText("first") +
        line({ type: "result", subtype: "success", is_error: false }) +
        line({ type: "system", subtype: "init", written_at: TIME }) +
        assistantText("second"),
    );

    const { lines } = await reader().read(RUN_ID);

    expect(lines.map((entry) => entry.kind)).toEqual([
      "launch",
      "text",
      "end",
      "launch",
      "text",
    ]);
  });

  describe("a file larger than the limit", () => {
    const FIRST = assistantText("first");
    const SECOND = assistantText("second");
    const THIRD = assistantText("third");

    test("reads the end and drops the line that is cut", async () => {
      write(FIRST + SECOND + THIRD);
      // 末尾の2行より少しだけ長く読ませる。2行目の途中から読み始める。
      const limit = SECOND.length + THIRD.length - 5;

      const { lines } = await reader(limit).read(RUN_ID);

      expect(texts(lines)).toEqual(["third"]);
    });

    test("marks that the head was cut", async () => {
      write(FIRST + SECOND + THIRD);

      expect((await reader(THIRD.length + 3).read(RUN_ID)).headCut).toBe(true);
    });

    test("keeps the first line of the read when it starts at a line boundary", async () => {
      write(FIRST + SECOND + THIRD);

      const { lines } = await reader(SECOND.length + THIRD.length).read(RUN_ID);

      expect(texts(lines)).toEqual(["second", "third"]);
    });

    test("does not cut a file of exactly the limit", async () => {
      write(FIRST + SECOND);

      expect(
        (await reader(FIRST.length + SECOND.length).read(RUN_ID)).headCut,
      ).toBe(false);
    });

    test("reads nothing when the part it reads has no line break", async () => {
      // 書きかけの1行だけが続くファイル。末尾に改行がない。
      write(assistantText("x".repeat(500)).trimEnd());

      expect(await reader(100).read(RUN_ID)).toEqual({
        lines: [],
        headCut: true,
      });
    });

    test("does not throw when the cut falls in the middle of a UTF-8 character", async () => {
      write(assistantText("あ".repeat(50)) + THIRD);
      // 先頭の行の、「あ」(3バイト)の途中から読み始める。
      const limit = THIRD.length + 19;

      const { lines } = await reader(limit).read(RUN_ID);

      expect(texts(lines)).toEqual(["third"]);
    });

    test("reads the last 8 MiB by default", async () => {
      const filler = line({
        type: "tool_progress",
        pad: "x".repeat(1_000_000),
      });
      write(assistantText("old") + filler.repeat(9) + assistantText("recent"));

      const result = await reader().read(RUN_ID);

      expect({ headCut: result.headCut, texts: texts(result.lines) }).toEqual({
        headCut: true,
        texts: ["recent"],
      });
    });
  });
});
