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

function entryIds(lines: readonly object[]): string[] {
  return lines.flatMap((entry) =>
    "entryId" in entry && typeof entry.entryId === "string"
      ? [entry.entryId]
      : [],
  );
}

function reader(maxBytes?: number) {
  return createWorkLogReader({ dirs: { runs: runsDir }, maxBytes });
}

// 会話の古い部分を、要約に置き換えた印の行(claude 2.1.358 の出力から、要らない欄を除いたもの)。
function summaryMarker(sessionId: string): string {
  return line({
    type: "system",
    subtype: "compact_boundary",
    compact_metadata: { trigger: "auto", pre_tokens: 373653 },
    session_id: sessionId,
  });
}

describe("countSummaries of createWorkLogReader", () => {
  test("is zero for a run without an output file", async () => {
    expect(
      await reader().countSummaries(
        "0190a3b4-0000-7000-8000-000000000000",
        "main",
      ),
    ).toBe(0);
  });

  test("is zero when the session was not summarised", async () => {
    write(assistantText("one"));

    expect(await reader().countSummaries(RUN_ID, "main")).toBe(0);
  });

  test("counts every summary of the session", async () => {
    write(summaryMarker("main") + assistantText("one") + summaryMarker("main"));

    expect(await reader().countSummaries(RUN_ID, "main")).toBe(2);
  });

  test("leaves out the summaries of the other sessions of the run", async () => {
    write(summaryMarker("design") + summaryMarker("main"));

    expect(await reader().countSummaries(RUN_ID, "main")).toBe(1);
  });

  test("leaves out a line that only quotes the marker", async () => {
    write(assistantText(summaryMarker("main")));

    expect(await reader().countSummaries(RUN_ID, "main")).toBe(0);
  });

  test("leaves out a marker that is cut off", async () => {
    write(summaryMarker("main").slice(0, 60));

    expect(await reader().countSummaries(RUN_ID, "main")).toBe(0);
  });

  test("counts a summary before the part that the work log reads", async () => {
    write(summaryMarker("main") + assistantText("x".repeat(500)));

    expect(await reader(100).countSummaries(RUN_ID, "main")).toBe(1);
  });
});

describe("createWorkLogReader", () => {
  test("returns nothing for a run without an output file", async () => {
    expect(await reader().read("0190a3b4-0000-7000-8000-000000000000")).toEqual(
      { lines: [], headCut: false },
    );
  });

  // 大きさを読んだ後に、ファイルが消える(タスクを完全に消す)場面。
  function vanishing(error: unknown) {
    return createWorkLogReader({
      dirs: { runs: runsDir },
      openFile: () => ({
        size: 100,
        slice: () => ({ arrayBuffer: () => Promise.reject(error) }),
      }),
    });
  }

  test("returns nothing when the file disappears while it is read", async () => {
    const missing = Object.assign(new Error("gone"), { code: "ENOENT" });

    expect(await vanishing(missing).read(RUN_ID)).toEqual({
      lines: [],
      headCut: false,
    });
  });

  test("does not hide a failure other than a missing file", async () => {
    const denied = Object.assign(new Error("denied"), { code: "EACCES" });

    const failure = await vanishing(denied)
      .read(RUN_ID)
      .then(
        () => undefined,
        (error: unknown) => error,
      );

    expect(failure).toBe(denied);
  });

  test("does not hide a failure that has no error code", async () => {
    const odd = new Error("odd");

    const failure = await vanishing(odd)
      .read(RUN_ID)
      .then(
        () => undefined,
        (error: unknown) => error,
      );

    expect(failure).toBe(odd);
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

  test("keys each line by its byte offset in the file", async () => {
    const first = assistantText("あ");
    write(first + assistantText("two"));

    const { lines } = await reader().read(RUN_ID);

    expect(entryIds(lines)).toEqual([
      "0:0",
      `${new TextEncoder().encode(first).length}:0`,
    ]);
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

    test("keys a line by the same offset as when the whole file is read", async () => {
      write(FIRST + SECOND + THIRD);

      const { lines } = await reader(THIRD.length + 3).read(RUN_ID);

      expect(entryIds(lines)).toEqual([`${FIRST.length + SECOND.length}:0`]);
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

    // 先頭の行(「あ」は3バイト)の、文字の途中から読み始める窓。
    const JAPANESE = assistantText("あ".repeat(50));
    const JAPANESE_BYTES = new TextEncoder().encode(JAPANESE).length;
    const MID_CHARACTER = THIRD.length + 19;

    test("starts in the middle of a UTF-8 character and still marks the head as cut", async () => {
      write(JAPANESE + THIRD);

      expect((await reader(MID_CHARACTER).read(RUN_ID)).headCut).toBe(true);
    });

    test("keys the first line it keeps by its byte offset, even when the cut falls in a character", async () => {
      write(JAPANESE + THIRD);

      const { lines } = await reader(MID_CHARACTER).read(RUN_ID);

      expect(entryIds(lines)).toEqual([`${JAPANESE_BYTES}:0`]);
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
