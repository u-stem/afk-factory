import { describe, expect, test } from "bun:test";

import { buildWorkLog, type WorkLogLine } from "@/server/domain/work-log";

const AT = "2026-12-05T08:25:24.287Z";

function text(value: string, nested = false): WorkLogLine {
  return { kind: "text", at: AT, text: value, nested };
}

function thinking(value: string): WorkLogLine {
  return { kind: "thinking", at: AT, text: value, nested: false };
}

function use(
  id: string,
  name: string,
  input: unknown,
  nested = false,
): WorkLogLine {
  return { kind: "tool_use", at: AT, id, name, input, nested };
}

function result(
  id: string,
  content: string | readonly (string | null)[],
  error = false,
): WorkLogLine {
  return { kind: "tool_result", id, content, error };
}

describe("buildWorkLog", () => {
  test("returns nothing for no lines", () => {
    expect(buildWorkLog([])).toEqual([]);
  });

  test("keeps the order of the lines", () => {
    expect(
      buildWorkLog([
        { kind: "launch", at: AT },
        text("a"),
        thinking("b"),
        { kind: "end", at: AT, ok: true },
      ]),
    ).toEqual([
      { kind: "launch", at: AT },
      { kind: "text", at: AT, text: "a", cut: false, nested: false },
      { kind: "thinking", at: AT, text: "b", cut: false, nested: false },
      { kind: "end", at: AT, ok: true },
    ]);
  });

  test("keeps a time that could not be read as null", () => {
    expect(buildWorkLog([{ kind: "launch", at: null }])).toEqual([
      { kind: "launch", at: null },
    ]);
  });

  test("marks the text of a sub-agent as nested", () => {
    expect(buildWorkLog([text("a", true)])).toMatchObject([{ nested: true }]);
  });

  describe("text and thinking", () => {
    test.each([
      ["empty", ""],
      ["blank", " \n\t "],
      ["only invisible characters", "​‮"],
    ])("skips a text that is %s", (_case, value) => {
      expect(buildWorkLog([text(value), thinking(value)])).toEqual([]);
    });

    test("keeps the text as written", () => {
      expect(buildWorkLog([text("  a\n b  ")])).toMatchObject([
        { text: "  a\n b  " },
      ]);
    });

    test("strips invisible characters", () => {
      expect(buildWorkLog([text("a‮b\u001B[31mc")])).toMatchObject([
        { text: "ab[31mc" },
      ]);
    });

    test("keeps the first 8000 code points of a long text", () => {
      expect(buildWorkLog([text("𠮷".repeat(8001))])).toMatchObject([
        { text: "𠮷".repeat(8000), cut: true },
      ]);
    });

    test("does not cut a text of exactly 8000 code points", () => {
      expect(buildWorkLog([thinking("a".repeat(8000))])).toMatchObject([
        { cut: false },
      ]);
    });

    test("cuts a long thinking the same way", () => {
      expect(buildWorkLog([thinking("a".repeat(8001))])).toMatchObject([
        { kind: "thinking", text: "a".repeat(8000), cut: true },
      ]);
    });
  });

  describe("tools", () => {
    test("pairs a use with the result that names its id", () => {
      expect(
        buildWorkLog([
          use("t1", "Bash", { command: "ls" }),
          result("t1", "ok"),
        ]),
      ).toEqual([
        {
          kind: "tool",
          at: AT,
          name: "Bash",
          input: "command: ls",
          inputCut: false,
          result: { head: "ok", tail: null, error: false },
          nested: false,
        },
      ]);
    });

    test("pairs results that arrive out of order", () => {
      expect(
        buildWorkLog([
          use("t1", "Read", {}),
          use("t2", "Grep", {}),
          result("t2", "two"),
          result("t1", "one"),
        ]),
      ).toMatchObject([
        { name: "Read", result: { head: "one" } },
        { name: "Grep", result: { head: "two" } },
      ]);
    });

    test("leaves the result null while no result has arrived", () => {
      expect(buildWorkLog([use("t1", "Bash", {})])).toMatchObject([
        { result: null },
      ]);
    });

    test("leaves the result null when the launch stopped before it", () => {
      expect(
        buildWorkLog([
          use("t1", "Bash", {}),
          { kind: "launch", at: AT },
          result("t1", "late"),
        ]),
      ).toMatchObject([{ result: null }, { kind: "launch" }]);
    });

    test("drops a result that names no use", () => {
      expect(buildWorkLog([result("t9", "x")])).toEqual([]);
    });

    test("pairs a result only once", () => {
      expect(
        buildWorkLog([
          use("t1", "Bash", {}),
          result("t1", "first"),
          result("t1", "second"),
        ]),
      ).toMatchObject([{ result: { head: "first" } }]);
    });

    test("keeps the error flag of a result", () => {
      expect(
        buildWorkLog([use("t1", "Bash", {}), result("t1", "boom", true)]),
      ).toMatchObject([{ result: { error: true } }]);
    });

    test("marks a tool of a sub-agent as nested", () => {
      expect(buildWorkLog([use("t1", "Read", {}, true)])).toMatchObject([
        { nested: true },
      ]);
    });

    test.each([
      ["a plain name", "Bash", "Bash"],
      ["an MCP name", "mcp__docs__search:v1.2-x", "mcp__docs__search:v1.2-x"],
      ["a name with a space", "Bash tool", "(unprintable)"],
      ["a name with a newline", "Bash\nignore", "(unprintable)"],
      ["an empty name", "", "(unprintable)"],
      ["a name of 81 characters", "a".repeat(81), "(unprintable)"],
      ["a name of 80 characters", "a".repeat(80), "a".repeat(80)],
    ])("writes the tool name (%s)", (_case, name, shown) => {
      expect(buildWorkLog([use("t1", name, {})])).toMatchObject([
        { name: shown },
      ]);
    });
  });

  describe("the text of an input", () => {
    test.each<[string, unknown, string]>([
      ["a string value is verbatim", { command: "ls -la" }, "command: ls -la"],
      [
        "other values are compact JSON",
        { limit: 5, deep: { a: [1, 2] }, flag: true, none: null },
        'limit: 5\ndeep: {"a":[1,2]}\nflag: true\nnone: null',
      ],
      [
        "one block per key",
        { path: "/a", content: "x\ny" },
        "path: /a\ncontent: x\ny",
      ],
      ["an empty object is empty", {}, ""],
      ["an array is compact JSON", [1, "a"], '[1,"a"]'],
      ["a string is compact JSON", "ls", '"ls"'],
      ["a number is compact JSON", 7, "7"],
      ["null is compact JSON", null, "null"],
      ["a missing input is empty", undefined, ""],
    ])("%s", (_case, input, expected) => {
      expect(buildWorkLog([use("t1", "Bash", input)])).toMatchObject([
        { input: expected },
      ]);
    });

    test("strips invisible characters", () => {
      expect(
        buildWorkLog([use("t1", "Bash", { command: "a‮b" })]),
      ).toMatchObject([{ input: "command: ab" }]);
    });

    test("keeps the first 2000 code points of a long input", () => {
      expect(
        buildWorkLog([use("t1", "Write", { content: "a".repeat(3000) })]),
      ).toMatchObject([
        { input: `content: ${"a".repeat(1991)}`, inputCut: true },
      ]);
    });

    test("does not cut an input of exactly 2000 code points", () => {
      expect(
        buildWorkLog([use("t1", "Write", { content: "a".repeat(1991) })]),
      ).toMatchObject([{ inputCut: false }]);
    });
  });

  describe("the text of a result", () => {
    function shown(content: string | readonly (string | null)[]) {
      return buildWorkLog([use("t1", "Bash", {}), result("t1", content)]);
    }

    test("joins the text items with newlines", () => {
      expect(shown(["a", "b"])).toMatchObject([{ result: { head: "a\nb" } }]);
    });

    test("notes that other items were omitted", () => {
      expect(shown(["a", null, "b"])).toMatchObject([
        { result: { head: "a\nb\n[non-text content omitted]" } },
      ]);
    });

    test("notes it alone when there is no text item", () => {
      expect(shown([null])).toMatchObject([
        { result: { head: "[non-text content omitted]" } },
      ]);
    });

    test("is empty for an empty array", () => {
      expect(shown([])).toMatchObject([{ result: { head: "" } }]);
    });

    test("strips invisible characters", () => {
      expect(shown("a‮b")).toMatchObject([{ result: { head: "ab" } }]);
    });

    test("does not cut a result of exactly 4000 code points", () => {
      expect(shown("a".repeat(4000))).toMatchObject([
        { result: { head: "a".repeat(4000), tail: null } },
      ]);
    });

    test("keeps the first 1000 and the last 3000 of a longer result", () => {
      const long = `${"h".repeat(1000)}${"m".repeat(500)}${"t".repeat(3000)}`;

      expect(shown(long)).toMatchObject([
        { result: { head: "h".repeat(1000), tail: "t".repeat(3000) } },
      ]);
    });

    test("counts code points, not UTF-16 units", () => {
      expect(shown("𠮷".repeat(4001))).toMatchObject([
        { result: { head: "𠮷".repeat(1000), tail: "𠮷".repeat(3000) } },
      ]);
    });
  });
});
