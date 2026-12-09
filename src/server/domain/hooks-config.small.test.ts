import { describe, expect, test } from "bun:test";

import { hooksConfigIssues } from "@/server/domain/hooks-config";

const FILE = "hooks/hooks.json";

const HANDLER = {
  type: "command",
  command: "${CLAUDE_PLUGIN_ROOT}/hooks/a.sh",
};

function configWith(event: string, groups: unknown): unknown {
  return { hooks: { [event]: groups } };
}

describe("hooksConfigIssues", () => {
  describe("a valid file", () => {
    test.each([
      [
        "a handler with only the required keys",
        configWith("Stop", [{ hooks: [HANDLER] }]),
      ],
      [
        "a matcher",
        configWith("PreToolUse", [{ matcher: "Bash", hooks: [HANDLER] }]),
      ],
      [
        "an empty matcher",
        configWith("PreToolUse", [{ matcher: "", hooks: [HANDLER] }]),
      ],
      [
        "a timeout",
        configWith("Stop", [{ hooks: [{ ...HANDLER, timeout: 5.5 }] }]),
      ],
      ["a description", { description: "guards", hooks: {} }],
      ["no event at all", { hooks: {} }],
      [
        "an event the factory does not know",
        configWith("SomethingNew", [{ hooks: [HANDLER] }]),
      ],
      [
        "several groups and handlers",
        configWith("Stop", [
          { hooks: [HANDLER, HANDLER] },
          { matcher: "x", hooks: [HANDLER] },
        ]),
      ],
    ])("accepts %s", (_case, value) => {
      expect(hooksConfigIssues(FILE, value)).toEqual([]);
    });
  });

  describe("the top level", () => {
    test.each<[string, unknown, string]>([
      ["an array", [], FILE],
      ["a string", "hooks", FILE],
      ["null", null, FILE],
      ["an object without hooks", {}, `${FILE}:hooks`],
      ["a hooks that is an array", { hooks: [] }, `${FILE}:hooks`],
      ["a hooks that is a string", { hooks: "x" }, `${FILE}:hooks`],
      ["a key it does not read", { hooks: {}, extra: 1 }, `${FILE}:extra`],
      [
        "a description that is not a string",
        { hooks: {}, description: 1 },
        `${FILE}:description`,
      ],
    ])("rejects %s", (_case, value, file) => {
      expect(hooksConfigIssues(FILE, value)).toEqual([
        { file, problem: "invalid_shape" },
      ]);
    });

    test.each([["Hooks"], ["hook"], ["HOOKS"], ["hooks_"]])(
      "calls %s a misspelled hooks key and still asks for hooks",
      (key) => {
        expect(hooksConfigIssues(FILE, { [key]: {} })).toEqual([
          { file: `${FILE}:${key}`, problem: "misspelled_name" },
          { file: `${FILE}:hooks`, problem: "invalid_shape" },
        ]);
      },
    );
  });

  describe("event names", () => {
    test.each([
      ["pretooluse"],
      ["PRETOOLUSE"],
      ["Pre_Tool_Use"],
      ["pre-tool-use"],
      ["postToolUse"],
      ["userpromptsubmit"],
      ["stop"],
      ["SUBAGENTSTOP"],
      ["sessionStart"],
      ["session_end"],
    ])("rejects %s as a misspelling of a common event", (event) => {
      expect(
        hooksConfigIssues(FILE, configWith(event, [{ hooks: [HANDLER] }])),
      ).toEqual([
        { file: `${FILE}:hooks.${event}`, problem: "misspelled_name" },
      ]);
    });

    test.each([
      ["PreToolUse"],
      ["PostToolUse"],
      ["UserPromptSubmit"],
      ["Stop"],
      ["SubagentStop"],
      ["SessionStart"],
      ["SessionEnd"],
    ])("accepts %s as it is spelled", (event) => {
      expect(
        hooksConfigIssues(FILE, configWith(event, [{ hooks: [HANDLER] }])),
      ).toEqual([]);
    });

    test("rejects an empty event name", () => {
      expect(
        hooksConfigIssues(FILE, configWith("", [{ hooks: [HANDLER] }])),
      ).toEqual([{ file: `${FILE}:hooks.`, problem: "invalid_shape" }]);
    });
  });

  describe("the groups of an event", () => {
    test.each<[string, unknown, string]>([
      ["an object", {}, "hooks.Stop"],
      ["an empty array", [], "hooks.Stop"],
      ["a string", "x", "hooks.Stop"],
      ["a group that is a string", ["x"], "hooks.Stop[0]"],
      ["a group that is null", [null], "hooks.Stop[0]"],
      ["a group that is an array", [[]], "hooks.Stop[0]"],
      ["a group without hooks", [{ matcher: "x" }], "hooks.Stop[0].hooks"],
      ["a group with empty hooks", [{ hooks: [] }], "hooks.Stop[0].hooks"],
      [
        "a group with hooks that is an object",
        [{ hooks: {} }],
        "hooks.Stop[0].hooks",
      ],
      [
        "a matcher that is not a string",
        [{ matcher: 1, hooks: [HANDLER] }],
        "hooks.Stop[0].matcher",
      ],
      [
        "a key it does not read",
        [{ matchers: "x", hooks: [HANDLER] }],
        "hooks.Stop[0].matchers",
      ],
      [
        "the second group when it is the one that is wrong",
        [{ hooks: [HANDLER] }, "x"],
        "hooks.Stop[1]",
      ],
    ])("rejects %s", (_case, groups, path) => {
      expect(hooksConfigIssues(FILE, configWith("Stop", groups))).toEqual([
        { file: `${FILE}:${path}`, problem: "invalid_shape" },
      ]);
    });

    test("calls a hooks key spelled in another case misspelled", () => {
      expect(
        hooksConfigIssues(FILE, configWith("Stop", [{ Hooks: [HANDLER] }])),
      ).toEqual([
        { file: `${FILE}:hooks.Stop[0].Hooks`, problem: "misspelled_name" },
        { file: `${FILE}:hooks.Stop[0].hooks`, problem: "invalid_shape" },
      ]);
    });
  });

  describe("a handler", () => {
    function handlerIssues(handler: unknown) {
      return hooksConfigIssues(
        FILE,
        configWith("Stop", [{ hooks: [handler] }]),
      );
    }

    test.each<[string, unknown, string]>([
      ["a string", "x", "hooks.Stop[0].hooks[0]"],
      ["null", null, "hooks.Stop[0].hooks[0]"],
      [
        "a prompt handler",
        { type: "prompt", prompt: "x" },
        "hooks.Stop[0].hooks[0].type",
      ],
      ["an agent handler", { type: "agent" }, "hooks.Stop[0].hooks[0].type"],
      [
        "a handler of a type that calls a server",
        { type: "webhook", url: "x" },
        "hooks.Stop[0].hooks[0].type",
      ],
      ["a missing type", { command: "x" }, "hooks.Stop[0].hooks[0].type"],
      [
        "a type spelled in another case",
        { type: "Command", command: "x" },
        "hooks.Stop[0].hooks[0].type",
      ],
      [
        "a missing command",
        { type: "command" },
        "hooks.Stop[0].hooks[0].command",
      ],
      [
        "an empty command",
        { type: "command", command: "" },
        "hooks.Stop[0].hooks[0].command",
      ],
      [
        "a blank command",
        { type: "command", command: "  " },
        "hooks.Stop[0].hooks[0].command",
      ],
      [
        "a command that is not a string",
        { type: "command", command: ["x"] },
        "hooks.Stop[0].hooks[0].command",
      ],
      [
        "a zero timeout",
        { ...HANDLER, timeout: 0 },
        "hooks.Stop[0].hooks[0].timeout",
      ],
      [
        "a negative timeout",
        { ...HANDLER, timeout: -1 },
        "hooks.Stop[0].hooks[0].timeout",
      ],
      [
        "a timeout that is a string",
        { ...HANDLER, timeout: "5" },
        "hooks.Stop[0].hooks[0].timeout",
      ],
      [
        "a key it does not read",
        { ...HANDLER, async: true },
        "hooks.Stop[0].hooks[0].async",
      ],
      [
        "a misspelled timeout key",
        { ...HANDLER, Timeout: 5 },
        "hooks.Stop[0].hooks[0].Timeout",
      ],
    ])("rejects %s", (_case, handler, path) => {
      expect(handlerIssues(handler)).toEqual([
        { file: `${FILE}:${path}`, problem: "invalid_shape" },
      ]);
    });

    test("names the handler that is wrong among several", () => {
      expect(
        hooksConfigIssues(
          FILE,
          configWith("Stop", [{ hooks: [HANDLER, { type: "prompt" }] }]),
        ),
      ).toEqual([
        {
          file: `${FILE}:hooks.Stop[0].hooks[1].type`,
          problem: "invalid_shape",
        },
      ]);
    });
  });

  test("reports every problem, in the order of the file", () => {
    const value = {
      hooks: {
        stop: [{ hooks: [HANDLER] }],
        Stop: [{ hooks: [{ type: "prompt" }, { type: "command" }] }],
      },
      extra: 1,
    };

    expect(hooksConfigIssues(FILE, value)).toEqual([
      { file: `${FILE}:hooks.stop`, problem: "misspelled_name" },
      { file: `${FILE}:hooks.Stop[0].hooks[0].type`, problem: "invalid_shape" },
      {
        file: `${FILE}:hooks.Stop[0].hooks[1].command`,
        problem: "invalid_shape",
      },
      { file: `${FILE}:extra`, problem: "invalid_shape" },
    ]);
  });
});
