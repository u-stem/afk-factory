import { describe, expect, test } from "bun:test";

import { buildWorkLog, type WorkLogEntry } from "@/server/domain/work-log";
import { parseWorkLogLine } from "@/server/infrastructure/agent/work-log-lines";

import {
  LONG_COMMAND_DESCRIPTION,
  longSourceText,
  structuredOutputLines,
  workLines,
} from "./work-log-fixtures";

const NOW = new Date("2026-12-12T01:00:00.000Z");
const LAUNCH_LINE = JSON.stringify({ type: "system", subtype: "init" });

// 偽の claude が書いた行を、本物の読み手(`parseWorkLogLine` と `buildWorkLog`)に通して、画面が見る件にする。
function entriesOf(
  flavor: "implement" | "fix" | "revision",
  pending: boolean,
): readonly WorkLogEntry[] {
  const lines = workLines({
    title: "題",
    folder: "/work",
    flavor,
    pending,
    question: null,
    now: NOW,
  });
  return linesToEntries([LAUNCH_LINE, ...lines]);
}

function linesToEntries(lines: readonly unknown[]): readonly WorkLogEntry[] {
  return buildWorkLog(
    lines
      .map((line) => (typeof line === "string" ? line : JSON.stringify(line)))
      .flatMap((line, index) => parseWorkLogLine(line, index)),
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

  test("writes the lines of one launch, as a real process does", () => {
    expect(
      entriesOf("implement", false).filter((entry) => entry.kind === "launch"),
    ).toHaveLength(1);
  });

  test("writes no end of its own", () => {
    expect(
      entriesOf("implement", false).some((entry) => entry.kind === "end"),
    ).toBe(false);
  });

  test("has commands with a description and commands without", () => {
    const hasDescription = tools(entriesOf("implement", false))
      .filter((entry) => entry.name === "Bash")
      .map((entry) => entry.input.includes("description: "));
    expect(new Set(hasDescription)).toEqual(new Set([true, false]));
  });

  test("has a command of many lines that its description explains", () => {
    expect(
      tools(entriesOf("implement", false)).some(
        (entry) =>
          entry.description !== null && entry.summary?.text.endsWith("…"),
      ),
    ).toBe(true);
  });

  test("has a command so long that its input loses the description", () => {
    const cut = tools(entriesOf("implement", false)).filter(
      (entry) => entry.inputCut,
    );
    expect(
      cut.map((entry) => ({
        description: entry.description,
        kept: entry.input.includes("description: "),
      })),
    ).toEqual([{ description: LONG_COMMAND_DESCRIPTION, kept: false }]);
  });

  test("shows every command as the command, in the code font", () => {
    const forms = tools(entriesOf("implement", false))
      .filter((entry) => entry.name === "Bash")
      .map((entry) => entry.summary?.form);
    expect(new Set(forms)).toEqual(new Set(["code"]));
  });

  test("has exactly thirteen tool calls in a row", () => {
    let run = 0;
    let longest = 0;
    for (const entry of entriesOf("implement", false)) {
      run = entry.kind === "tool" ? run + 1 : 0;
      longest = Math.max(longest, run);
    }
    expect(longest).toBe(13);
  });

  test("ends with a long Markdown report", () => {
    const last = entriesOf("implement", false).at(-1);
    expect(last).toMatchObject({
      kind: "text",
      text: expect.stringContaining("## したこと"),
    });
  });

  test("keeps the report whole", () => {
    expect(entriesOf("implement", false).at(-1)).toMatchObject({ cut: false });
  });

  test("has a fenced code block and a link in the report", () => {
    const last = entriesOf("implement", false).at(-1);
    expect(last?.kind === "text" ? last.text : "").toMatch(
      /```bash[\s\S]*\[在庫の表示の方針\]\(https:/,
    );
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

describe("workLines of a call that asks a question", () => {
  const QUESTION = "併用を止めますか。";
  const entriesAsking = (pending: boolean) =>
    linesToEntries([
      LAUNCH_LINE,
      ...workLines({
        title: "題",
        folder: "/work",
        flavor: "implement",
        pending,
        question: QUESTION,
        now: NOW,
      }),
    ]);

  test("ends with the question as the last statement", () => {
    const last = entriesAsking(false).findLast(
      (entry) => entry.kind === "text",
    );
    expect(last?.kind === "text" && last.text).toBe(QUESTION);
  });

  test("does not write the question while the call waits", () => {
    expect(
      entriesAsking(true).some(
        (entry) => entry.kind === "text" && entry.text === QUESTION,
      ),
    ).toBe(false);
  });
});

describe("structuredOutputLines", () => {
  const entries = linesToEntries([
    LAUNCH_LINE,
    ...structuredOutputLines({
      output: { title: "題", body: "本文" },
      now: NOW,
    }),
  ]);

  test("calls StructuredOutput with the answer as its input", () => {
    expect(tools(entries)).toMatchObject([
      { name: "StructuredOutput", summary: { text: "題" } },
    ]);
  });

  test("writes no result, as a real run may not", () => {
    expect(tools(entries)[0]?.result).toBeNull();
  });
});
