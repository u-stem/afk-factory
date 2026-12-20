import { describe, expect, test } from "bun:test";

import type { WorkLogLine } from "@/server/domain/work-log";
import { parseWorkLogLine } from "@/server/infrastructure/agent/work-log-lines";

const TIME = "2026-12-05T08:25:24.287Z";

// 行の先頭の位置。テストでは決まった値にする。
const OFFSET = 120;

function parse(value: unknown): readonly WorkLogLine[] {
  return parseWorkLogLine(JSON.stringify(value), OFFSET);
}

function assistant(content: unknown, extra: object = {}) {
  return {
    type: "assistant",
    timestamp: TIME,
    parent_tool_use_id: null,
    message: { role: "assistant", content },
    ...extra,
  };
}

function user(content: unknown) {
  return {
    type: "user",
    timestamp: TIME,
    parent_tool_use_id: null,
    message: { role: "user", content },
  };
}

describe("parseWorkLogLine", () => {
  describe("a launch and its end", () => {
    test("reads system/init as a launch", () => {
      expect(
        parse({
          type: "system",
          subtype: "init",
          written_at: TIME,
          session_id: "s",
        }),
      ).toEqual([
        {
          kind: "launch",
          entryId: "120:0",
          at: TIME,
          label: null,
          marked: false,
          claudeCodeVersion: null,
          launchKey: null,
        },
      ]);
    });

    describe("the version of claude", () => {
      function versionOf(claude_code_version: unknown) {
        return parse({
          type: "system",
          subtype: "init",
          written_at: TIME,
          claude_code_version,
        });
      }

      test("is read from system/init", () => {
        expect(versionOf("2.1.348")).toMatchObject([
          { claudeCodeVersion: "2.1.348" },
        ]);
      });

      test.each<[string, unknown]>([
        ["a missing version", undefined],
        ["a number", 2],
        ["an empty string", ""],
        ["a string with a space", "2.1.348 beta"],
        ["a string with a control character", "2.1.348\u001b[31m"],
        ["a string that is too long", "1".repeat(41)],
      ])("is null for %s", (_case, value) => {
        expect(versionOf(value)).toMatchObject([{ claudeCodeVersion: null }]);
      });

      test("is null on a marker", () => {
        expect(
          parse({ type: "afk_factory_launch", phase: "fixing", at: TIME }),
        ).toMatchObject([{ claudeCodeVersion: null }]);
      });
    });

    describe("the launch marker of the factory", () => {
      const MARKER = {
        type: "afk_factory_launch",
        phase: "fixing",
        at: TIME,
      };

      test("reads a marker as a marked launch with its label and time", () => {
        expect(parse(MARKER)).toEqual([
          {
            kind: "launch",
            entryId: "120:0",
            at: TIME,
            label: "fixing",
            marked: true,
            claudeCodeVersion: null,
            launchKey: null,
          },
        ]);
      });

      test("reads the launch key of a marker", () => {
        expect(
          parse({ ...MARKER, key: "00000000-0000-4000-8000-000000000001" }),
        ).toMatchObject([
          { kind: "launch", launchKey: "00000000-0000-4000-8000-000000000001" },
        ]);
      });

      test("reads a launch key that is not the shape of a key as no key", () => {
        expect(parse({ ...MARKER, key: "../x" })).toMatchObject([
          { kind: "launch", marked: true, launchKey: null },
        ]);
      });

      test("reads the launch that writes the replies as a marked launch with that name", () => {
        expect(parse({ ...MARKER, phase: "replying" })).toMatchObject([
          { kind: "launch", label: "replying", marked: true },
        ]);
      });

      test("reads an unknown name as no label", () => {
        expect(parse({ ...MARKER, phase: "<script>" })).toMatchObject([
          { kind: "launch", label: null, marked: true },
        ]);
      });

      test("reads a time that is not a time as no time", () => {
        expect(parse({ ...MARKER, at: "soon" })).toMatchObject([
          { kind: "launch", at: null },
        ]);
      });

      test.each<[string, object]>([
        ["an extra item", { ...MARKER, more: 1 }],
        ["no time", { type: MARKER.type, phase: MARKER.phase }],
        ["a phase that is not a string", { ...MARKER, phase: 3 }],
      ])("does not read a line with %s as a marker", (_case, line) => {
        expect(parse(line)).toEqual([]);
      });

      test("does not read a marker that sits inside the text of the agent", () => {
        expect(
          parse({
            type: "assistant",
            message: {
              content: [{ type: "text", text: JSON.stringify(MARKER) }],
            },
          }),
        ).toMatchObject([{ kind: "text" }]);
      });
    });

    test.each(["success", "error_max_turns"])(
      "reads a result as an end (%s)",
      (subtype) => {
        expect(
          parse({ type: "result", subtype, is_error: false, written_at: TIME }),
        ).toEqual([
          {
            kind: "end",
            entryId: "120:0",
            at: TIME,
            ok: subtype === "success",
          },
        ]);
      },
    );

    test("reads a result with is_error as a failed end", () => {
      expect(
        parse({
          type: "result",
          subtype: "success",
          is_error: true,
          written_at: TIME,
        }),
      ).toEqual([{ kind: "end", entryId: "120:0", at: TIME, ok: false }]);
    });

    test("reads a result that lacks its fields as an end that is ok", () => {
      expect(parse({ type: "result" })).toEqual([
        { kind: "end", entryId: "120:0", at: null, ok: true },
      ]);
    });
  });

  describe("a time", () => {
    test.each<[string, unknown, string | null]>([
      ["a time with an offset", "2026-12-05T17:25:24.287+09:00", TIME],
      ["a missing time", undefined, null],
      ["a number", 1_800_000_000, null],
      ["a string that is not a time", "yesterday", null],
      ["a short number string", "1", null],
      ["a date with an impossible month", "2026-13-05T00:00:00Z", null],
    ])("reads %s", (_case, written_at, expected) => {
      expect(parse({ type: "system", subtype: "init", written_at })).toEqual([
        {
          kind: "launch",
          entryId: "120:0",
          at: expected,
          label: null,
          marked: false,
          claudeCodeVersion: null,
          launchKey: null,
        },
      ]);
    });
  });

  describe("an assistant line", () => {
    test("reads a text, a thinking and a tool use in order", () => {
      expect(
        parse(
          assistant([
            { type: "text", text: "hello" },
            { type: "thinking", thinking: "hmm", signature: "x" },
            { type: "tool_use", id: "t1", name: "Bash", input: { c: 1 } },
          ]),
        ),
      ).toEqual([
        {
          kind: "text",
          entryId: "120:0",
          at: TIME,
          text: "hello",
          nested: false,
        },
        {
          kind: "thinking",
          entryId: "120:1",
          at: TIME,
          text: "hmm",
          nested: false,
        },
        {
          kind: "tool_use",
          entryId: "120:2",
          at: TIME,
          id: "t1",
          name: "Bash",
          input: { c: 1 },
          parentId: null,
        },
      ]);
    });

    test("marks the lines of a sub-agent as nested", () => {
      expect(
        parse(
          assistant([{ type: "text", text: "a" }], {
            parent_tool_use_id: "toolu_1",
          }),
        ),
      ).toMatchObject([{ nested: true }]);
    });

    test("gives a tool use of a sub-agent the call that started it", () => {
      expect(
        parse(
          assistant([{ type: "tool_use", id: "t1", name: "Bash", input: {} }], {
            parent_tool_use_id: "toolu_1",
          }),
        ),
      ).toMatchObject([{ parentId: "toolu_1" }]);
    });

    test.each<[string, unknown]>([
      ["an empty string", ""],
      ["null", null],
      ["a missing field", undefined],
      ["a number", 3],
    ])("does not mark the line nested for %s", (_case, parent) => {
      expect(
        parse(
          assistant([{ type: "text", text: "a" }], {
            parent_tool_use_id: parent,
          }),
        ),
      ).toMatchObject([{ nested: false }]);
    });

    test.each<[string, unknown]>([
      ["an unknown type", { type: "image", source: {} }],
      ["a redacted thinking", { type: "redacted_thinking", data: "x" }],
      ["a text without text", { type: "text" }],
      ["a tool use without an id", { type: "tool_use", name: "Bash" }],
      ["a tool use with an empty id", { type: "tool_use", id: "", name: "B" }],
      ["a string", "text"],
      ["null", null],
    ])("skips an item that is %s", (_case, item) => {
      expect(parse(assistant([item]))).toEqual([]);
    });

    test("keeps the items it can read next to one it cannot", () => {
      expect(
        parse(assistant([{ type: "image" }, { type: "text", text: "a" }])),
      ).toHaveLength(1);
    });

    test("keys an item by its position in the line, counting the ones it skipped", () => {
      expect(
        parse(assistant([{ type: "image" }, { type: "text", text: "a" }])),
      ).toMatchObject([{ entryId: "120:1" }]);
    });

    test("keys the lines at different offsets differently", () => {
      expect(
        parseWorkLogLine(
          JSON.stringify(assistant([{ type: "text", text: "a" }])),
          7,
        ),
      ).toMatchObject([{ entryId: "7:0" }]);
    });

    test("skips a line whose content is not an array", () => {
      expect(parse(assistant("text"))).toEqual([]);
    });
  });

  describe("a user line", () => {
    test("reads a tool result with a string", () => {
      expect(
        parse(
          user([{ type: "tool_result", tool_use_id: "t1", content: "done" }]),
        ),
      ).toEqual([
        { kind: "tool_result", id: "t1", content: "done", error: false },
      ]);
    });

    test("reads a tool result with items, and null for an item that is not text", () => {
      expect(
        parse(
          user([
            {
              type: "tool_result",
              tool_use_id: "t1",
              content: [
                { type: "text", text: "a" },
                { type: "image", source: {} },
                { type: "text" },
              ],
            },
          ]),
        ),
      ).toMatchObject([{ content: ["a", null, null] }]);
    });

    test("reads is_error", () => {
      expect(
        parse(
          user([
            {
              type: "tool_result",
              tool_use_id: "t1",
              content: "x",
              is_error: true,
            },
          ]),
        ),
      ).toMatchObject([{ error: true }]);
    });

    test.each<[string, object]>([
      ["a missing content", {}],
      ["a content that is an object", { content: { a: 1 } }],
    ])("reads an empty result for %s", (_case, extra) => {
      expect(
        parse(user([{ type: "tool_result", tool_use_id: "t1", ...extra }])),
      ).toMatchObject([{ content: "" }]);
    });

    test("treats an is_error that is not a boolean as false", () => {
      expect(
        parse(
          user([
            {
              type: "tool_result",
              tool_use_id: "t1",
              content: "x",
              is_error: "yes",
            },
          ]),
        ),
      ).toMatchObject([{ error: false }]);
    });

    test("ignores a user line whose content is a string", () => {
      expect(parse(user("a prompt"))).toEqual([]);
    });

    test.each<[string, unknown]>([
      ["a text item", { type: "text", text: "a" }],
      ["a result without an id", { type: "tool_result", content: "x" }],
    ])("skips an item that is %s", (_case, item) => {
      expect(parse(user([item]))).toEqual([]);
    });
  });

  describe("a line that is not read", () => {
    test.each<[string, string]>([
      ["a broken line", "{"],
      ["an empty line", ""],
      ["a JSON value that is not an object", "[1]"],
      ["null", "null"],
      ["a line without a type", "{}"],
      ["an unknown type", '{"type":"tool_progress"}'],
      ["rate_limit_event", '{"type":"rate_limit_event"}'],
      ["another system subtype", '{"type":"system","subtype":"task_started"}'],
      ["a system line without a subtype", '{"type":"system"}'],
    ])("skips %s", (_case, line) => {
      expect(parseWorkLogLine(line, OFFSET)).toEqual([]);
    });
  });
});
