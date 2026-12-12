import { describe, expect, test } from "bun:test";

import { buildWorkLog, type WorkLogEntry } from "@/server/domain/work-log";
import { parseWorkLogLine } from "@/server/infrastructure/agent/work-log-lines";

import { longSourceText, workLines } from "./work-log-fixtures";

const NOW = new Date("2026-12-12T01:00:00.000Z");
const LAUNCH_LINE = JSON.stringify({ type: "system", subtype: "init" });

// 偽の claude が書いた行を、本物の読み手(`parseWorkLogLine` と `buildWorkLog`)に通して、画面が見る件にする。
function entriesOf(
  flavor: "implement" | "fix" | "revision",
  pending: boolean,
): readonly WorkLogEntry[] {
  const lines = workLines({ title: "題", flavor, pending, now: NOW });
  return buildWorkLog(
    [LAUNCH_LINE, ...lines.map((line) => JSON.stringify(line))].flatMap(
      (line, index) => parseWorkLogLine(line, index),
    ),
  );
}

function tools(entries: readonly WorkLogEntry[]) {
  return entries.flatMap((entry) => (entry.kind === "tool" ? [entry] : []));
}

describe("longSourceText", () => {
  test("is longer than the length the factory keeps whole", () => {
    expect(longSourceText().length).toBeGreaterThan(4000);
  });
});

describe("workLines of an implementation", () => {
  const entries = entriesOf("implement", false);

  test("has a statement", () => {
    expect(entries.some((entry) => entry.kind === "text")).toBe(true);
  });

  test("has a thought", () => {
    expect(entries.some((entry) => entry.kind === "thinking")).toBe(true);
  });

  test("has a tool call that ended with an error", () => {
    expect(tools(entries).some((entry) => entry.result?.error === true)).toBe(
      true,
    );
  });

  test("has a long result that keeps its head and tail", () => {
    expect(tools(entries).some((entry) => entry.result?.tail != null)).toBe(
      true,
    );
  });

  test("has a result of only non-text content", () => {
    expect(
      tools(entries).some(
        (entry) => entry.result?.nonText === true && entry.result.head === "",
      ),
    ).toBe(true);
  });

  test("has a line written inside a sub-agent", () => {
    expect(
      entries.some(
        (entry) => entry.kind !== "launch" && "nested" in entry && entry.nested,
      ),
    ).toBe(true);
  });

  test("gives every tool call a result", () => {
    expect(tools(entries).filter((entry) => entry.result === null)).toEqual([]);
  });
});

describe("workLines of a call that waits", () => {
  test("leaves the last tool call without a result", () => {
    expect(tools(entriesOf("implement", true)).at(-1)?.result).toBeNull();
  });
});

describe("workLines of a fix", () => {
  test("is shorter than an implementation", () => {
    expect(entriesOf("fix", false).length).toBeLessThan(
      entriesOf("implement", false).length,
    );
  });

  test("leaves the edit without a result while it waits", () => {
    expect(tools(entriesOf("fix", true)).at(-1)?.result).toBeNull();
  });
});

describe("workLines of a revision", () => {
  test("says that it read the request", () => {
    expect(
      entriesOf("revision", false).some(
        (entry) => entry.kind === "text" && entry.text.includes("修正の依頼"),
      ),
    ).toBe(true);
  });
});
