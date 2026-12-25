import { beforeEach, describe, expect, test } from "bun:test";

import {
  buildWorkLog,
  CLAIM_CHECKING_LAUNCH,
  DRAWING_MOCKUP_LAUNCH,
  isLaunchLabel,
  type LaunchLabel,
  PRE_REVIEWING_LAUNCH,
  REPLYING_LAUNCH,
  type WorkLogLine,
} from "@/server/domain/work-log";

const AT = "2026-12-05T08:25:24.287Z";

// 行の鍵。呼ぶたびに `e0`、`e1` と進む。
let lineCount = 0;

beforeEach(() => {
  lineCount = 0;
});

function nextId(): string {
  return `e${lineCount++}`;
}

// 印のない `system/init` の起動。`marked` を真にすると、ファクトリーが書いた起動の印になる。
function launch(
  at: string | null = AT,
  label: LaunchLabel | null = null,
  marked = false,
  claudeCodeVersion: string | null = null,
  launchKey: string | null = null,
): WorkLogLine {
  return {
    kind: "launch",
    entryId: nextId(),
    at,
    label,
    marked,
    claudeCodeVersion,
    launchKey,
  };
}

function end(ok = true): WorkLogLine {
  return { kind: "end", entryId: nextId(), at: AT, ok };
}

function text(value: string, nested = false): WorkLogLine {
  return { kind: "text", entryId: nextId(), at: AT, text: value, nested };
}

function thinking(value: string): WorkLogLine {
  return {
    kind: "thinking",
    entryId: nextId(),
    at: AT,
    text: value,
    nested: false,
  };
}

function use(
  id: string,
  name: string,
  input: unknown,
  parentId: string | null = null,
): WorkLogLine {
  return {
    kind: "tool_use",
    entryId: nextId(),
    at: AT,
    id,
    name,
    input,
    parentId,
  };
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
    expect(buildWorkLog([launch(), text("a"), thinking("b"), end()])).toEqual([
      {
        kind: "launch",
        id: "e0",
        at: AT,
        label: null,
        claudeCodeVersion: null,
        launchKey: null,
      },
      { kind: "text", id: "e1", at: AT, text: "a", cut: false, nested: false },
      {
        kind: "thinking",
        id: "e2",
        at: AT,
        text: "b",
        cut: false,
        nested: false,
      },
      { kind: "end", id: "e3", at: AT, ok: true },
    ]);
  });

  test("keeps a time that could not be read as null", () => {
    expect(buildWorkLog([launch(null)])).toEqual([
      {
        kind: "launch",
        id: "e0",
        at: null,
        label: null,
        claudeCodeVersion: null,
        launchKey: null,
      },
    ]);
  });

  describe("a launch", () => {
    test("takes its label from the marker of the factory", () => {
      expect(
        buildWorkLog([launch(AT, "fixing", true), text("a")]),
      ).toMatchObject([{ kind: "launch", label: "fixing" }, { kind: "text" }]);
    });

    test("takes the launch that writes the replies from the marker, and keeps it apart from the phase before it", () => {
      expect(
        buildWorkLog([
          launch(AT, "implementing", true),
          text("a"),
          launch(AT, REPLYING_LAUNCH, true),
          text("b"),
        ]),
      ).toMatchObject([
        { kind: "launch", label: "implementing" },
        { kind: "text" },
        { kind: "launch", label: "replying" },
        { kind: "text" },
      ]);
    });

    test("does not start another launch at the system/init that follows a marker", () => {
      expect(
        buildWorkLog([
          launch(AT, "fixing", true),
          launch("2027-01-01T00:00:00.000Z"),
          text("a"),
        ]),
      ).toMatchObject([
        { kind: "launch", id: "e0", at: AT, label: "fixing" },
        { kind: "text" },
      ]);
    });

    test("takes the version from the system/init that follows a marker", () => {
      expect(
        buildWorkLog([
          launch(AT, "fixing", true),
          launch("2027-01-01T00:00:00.000Z", null, false, "2.1.348"),
          text("a"),
        ]),
      ).toEqual([
        {
          kind: "launch",
          id: "e0",
          at: AT,
          label: "fixing",
          claudeCodeVersion: "2.1.348",
          launchKey: null,
        },
        expect.objectContaining({ kind: "text" }),
      ]);
    });

    test("has no version when the agent never started after the marker", () => {
      expect(
        buildWorkLog([launch(AT, "fixing", true), text("a")]),
      ).toMatchObject([{ kind: "launch", claudeCodeVersion: null }, {}]);
    });

    test("has no version when the system/init after the marker names none", () => {
      expect(
        buildWorkLog([launch(AT, "fixing", true), launch()]),
      ).toMatchObject([{ kind: "launch", claudeCodeVersion: null }]);
    });

    test("keeps the version of the system/init that has no marker before it", () => {
      expect(
        buildWorkLog([launch(AT, null, false, "2.1.349"), text("a")]),
      ).toMatchObject([{ kind: "launch", claudeCodeVersion: "2.1.349" }, {}]);
    });

    test("gives each launch its own version", () => {
      expect(
        buildWorkLog([
          launch(AT, "implementing", true),
          launch(AT, null, false, "2.1.348"),
          text("a"),
          launch(AT, "fixing", true),
          launch(AT, null, false, "2.1.349"),
        ]),
      ).toMatchObject([
        { kind: "launch", claudeCodeVersion: "2.1.348" },
        {},
        { kind: "launch", claudeCodeVersion: "2.1.349" },
      ]);
    });

    test("does not give the version of a system/init to a marker that is not right before it", () => {
      expect(
        buildWorkLog([
          launch(AT, "implementing", true),
          text("a"),
          launch(AT, null, false, "2.1.349"),
        ]),
      ).toMatchObject([
        { kind: "launch", claudeCodeVersion: null },
        {},
        { kind: "launch", claudeCodeVersion: "2.1.349" },
      ]);
    });

    test("keeps the launch key of the marker through the system/init after it", () => {
      expect(
        buildWorkLog([
          launch(AT, "implementing", true, null, "key-1"),
          launch(AT, null, false, "2.1.348"),
        ]),
      ).toMatchObject([{ launchKey: "key-1", claudeCodeVersion: "2.1.348" }]);
    });

    test("gives a system/init with no marker before it no launch key", () => {
      expect(buildWorkLog([launch()])).toMatchObject([{ launchKey: null }]);
    });

    test("starts a launch without a label at a system/init with no marker before it", () => {
      expect(buildWorkLog([launch(), text("a")])).toMatchObject([
        { kind: "launch", label: null },
        { kind: "text" },
      ]);
    });

    test("starts a launch at a system/init that comes after other lines of a marked launch", () => {
      expect(
        buildWorkLog([launch(AT, "implementing", true), text("a"), launch()]),
      ).toMatchObject([
        { kind: "launch", label: "implementing" },
        { kind: "text" },
        { kind: "launch", label: null },
      ]);
    });

    test("starts a launch at every marker, even when the agent never started", () => {
      expect(
        buildWorkLog([
          launch(AT, "implementing", true),
          launch(AT, "fixing", true),
        ]),
      ).toMatchObject([
        { kind: "launch", label: "implementing" },
        { kind: "launch", label: "fixing" },
      ]);
    });

    test("forgets the tool calls that still waited, at a marker", () => {
      expect(
        buildWorkLog([
          use("t1", "Bash", {}),
          launch(AT, "fixing", true),
          result("t1", "late"),
        ]),
      ).toMatchObject([{ result: null }, { kind: "launch" }]);
    });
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

  describe("the id of an entry", () => {
    test("is the key of the line that wrote it", () => {
      expect(
        buildWorkLog([launch(), text("a"), use("t1", "Bash", {}), end()]).map(
          (entry) => entry.id,
        ),
      ).toEqual(["e0", "e1", "e2", "e3"]);
    });

    test("of a tool is the key of its call, not of its result", () => {
      expect(
        buildWorkLog([use("t1", "Bash", {}), text("a"), result("t1", "ok")])[0]
          ?.id,
      ).toBe("e0");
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
          id: "e0",
          at: AT,
          name: "Bash",
          summary: { text: "ls", mono: true },
          description: null,
          input: "command: ls",
          inputCut: false,
          result: {
            head: "ok",
            tail: null,
            error: false,
            recovered: false,
            nonText: false,
          },
          nested: false,
        },
      ]);
    });

    test("keeps the description of a command next to its summary", () => {
      expect(
        buildWorkLog([
          use("t1", "Bash", { command: "ls", description: "List the files" }),
        ]),
      ).toMatchObject([
        { summary: { text: "ls", mono: true }, description: "List the files" },
      ]);
    });

    test("keeps the description of a command so long that its input loses it", () => {
      const [entry] = buildWorkLog([
        use("t1", "Bash", {
          command: "a".repeat(2001),
          description: "List the files",
        }),
      ]);
      expect(entry).toMatchObject({
        description: "List the files",
        input: expect.not.stringContaining("List the files"),
        inputCut: true,
      });
    });

    test("summarises a tool whose name could not be shown by its first string entry", () => {
      expect(
        buildWorkLog([use("t1", "Bash tool", { command: "ls" })]),
      ).toMatchObject([
        { name: null, summary: { text: "command: ls", mono: false } },
      ]);
    });

    test("leaves the summary null when the input has nothing to say", () => {
      expect(buildWorkLog([use("t1", "Bash", {})])).toMatchObject([
        { summary: null },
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
        buildWorkLog([use("t1", "Bash", {}), launch(), result("t1", "late")]),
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
      expect(buildWorkLog([use("t1", "Read", {}, "toolu_0")])).toMatchObject([
        { nested: true },
      ]);
    });

    test.each([
      ["a plain name", "Bash", "Bash"],
      ["an MCP name", "mcp__docs__search:v1.2-x", "mcp__docs__search:v1.2-x"],
      ["a name with a space", "Bash tool", null],
      ["a name with a newline", "Bash\nignore", null],
      ["an empty name", "", null],
      ["a name of 81 characters", "a".repeat(81), null],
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

    test("flags that other items were omitted, without a marker in the text", () => {
      expect(shown(["a", null, "b"])).toMatchObject([
        { result: { head: "a\nb", nonText: true } },
      ]);
    });

    test("flags it alone when there is no text item", () => {
      expect(shown([null])).toMatchObject([
        { result: { head: "", nonText: true } },
      ]);
    });

    test("does not flag a result of only text items", () => {
      expect(shown(["a", "b"])).toMatchObject([{ result: { nonText: false } }]);
    });

    test("does not flag a plain string", () => {
      expect(shown("a")).toMatchObject([{ result: { nonText: false } }]);
    });

    test("keeps the flag when the text is long", () => {
      expect(shown(["a".repeat(5000), null])).toMatchObject([
        { result: { tail: "a".repeat(3000), nonText: true } },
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

  describe("an error the agent recovered from", () => {
    // エラーの結果を持つ呼び出しごとの、立て直したか。
    function recoveries(lines: readonly WorkLogLine[]) {
      return buildWorkLog(lines).flatMap((entry) =>
        entry.kind === "tool" && entry.result?.error === true
          ? [entry.result.recovered]
          : [],
      );
    }
    const failed = (
      id: string,
      parentId: string | null = null,
      name = "Bash",
    ) => [use(id, name, {}, parentId), result(id, "no", true)];
    const passed = (
      id: string,
      parentId: string | null = null,
      name = "Bash",
    ) => [use(id, name, {}, parentId), result(id, "ok")];

    test.each<[string, () => readonly WorkLogLine[], readonly boolean[]]>([
      ["a later call succeeds", () => [...failed("a"), ...passed("b")], [true]],
      [
        "a later call of another tool succeeds",
        () => [...failed("a"), ...passed("b", null, "Read")],
        [true],
      ],
      [
        "several errors come before a success",
        () => [...failed("a"), ...failed("b"), ...passed("c")],
        [true, true],
      ],
      [
        "a sub-agent goes on by itself",
        () => [...failed("a", "s1"), ...passed("b", "s1")],
        [true],
      ],
      [
        "the main agent goes on after a sub-agent failed",
        () => [...failed("a", "s1"), ...passed("b")],
        [true],
      ],
      [
        "an answer is submitted again",
        () => [
          ...failed("a", null, "StructuredOutput"),
          ...passed("b", null, "StructuredOutput"),
        ],
        [true],
      ],
      [
        "an answer is submitted again without a result, and the launch ends well",
        () => [
          ...failed("a", null, "StructuredOutput"),
          use("b", "StructuredOutput", {}),
          end(),
        ],
        [true],
      ],
      [
        "an answer is submitted again without a result, and the launch ends in error",
        () => [
          ...failed("a", null, "StructuredOutput"),
          use("b", "StructuredOutput", {}),
          end(false),
        ],
        [false],
      ],
      [
        "only an answer without a result follows the error of another tool",
        () => [...failed("a"), use("b", "StructuredOutput", {}), end()],
        [false],
      ],
      [
        "another tool has no result, and the launch ends well",
        () => [...failed("a"), use("b", "Bash", {}), end()],
        [false],
      ],
      ["nothing follows", () => failed("a"), [false]],
      [
        "only a statement follows",
        () => [...failed("a"), text("I could not do it."), end()],
        [false],
      ],
      [
        "only an earlier call succeeded",
        () => [...passed("a"), ...failed("b")],
        [false],
      ],
      [
        "only a call made beside it succeeds",
        () => [
          use("a", "Bash", {}),
          use("b", "Read", {}),
          result("a", "no", true),
          result("b", "ok"),
        ],
        [false],
      ],
      [
        "the later call has no result",
        () => [...failed("a"), use("b", "Bash", {})],
        [false],
      ],
      [
        "an error comes after the success",
        () => [...failed("a"), ...passed("b"), ...failed("c")],
        [true, false],
      ],
      [
        "only another sub-agent goes on",
        () => [...failed("a", "s1"), ...passed("b", "s2")],
        [false],
      ],
      [
        "only a sub-agent goes on after the main agent failed",
        () => [...failed("a"), ...passed("b", "s1")],
        [false],
      ],
      [
        "only the answer is submitted",
        () => [...failed("a"), ...passed("b", null, "StructuredOutput")],
        [false],
      ],
      [
        "only the next launch succeeds",
        () => [...failed("a"), launch(), ...passed("b")],
        [false],
      ],
    ])("when %s", (_case, lines, expected) => {
      expect(recoveries(lines())).toEqual([...expected]);
    });

    test("keeps the error and its output", () => {
      expect(buildWorkLog([...failed("a"), ...passed("b")])).toMatchObject([
        { result: { head: "no", error: true, recovered: true } },
        { result: { error: false, recovered: false } },
      ]);
    });
  });
});

describe("isLaunchLabel", () => {
  test.each(["preparing", "implementing", "verifying", "fixing", "publishing"])(
    "accepts the phase %s",
    (value) => {
      expect(isLaunchLabel(value)).toBe(true);
    },
  );

  test("accepts the launch that writes the replies", () => {
    expect(isLaunchLabel(REPLYING_LAUNCH)).toBe(true);
  });

  test("accepts the launch of the review before the pull request", () => {
    expect(isLaunchLabel(PRE_REVIEWING_LAUNCH)).toBe(true);
  });

  test("accepts the launch of the check of the claims", () => {
    expect(isLaunchLabel(CLAIM_CHECKING_LAUNCH)).toBe(true);
  });

  test("accepts the launch that draws the mockup of the design", () => {
    expect(isLaunchLabel(DRAWING_MOCKUP_LAUNCH)).toBe(true);
  });

  test.each(["", "reply", "Replying", "<b>x</b>"])(
    "rejects the unknown name %s",
    (value) => {
      expect(isLaunchLabel(value)).toBe(false);
    },
  );
});
