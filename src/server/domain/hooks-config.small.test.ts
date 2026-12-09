import { describe, expect, test } from "bun:test";

import {
  hooksConfigIssues,
  hookScriptIssues,
  hookScriptReferences,
} from "@/server/domain/hooks-config";

const FILE = "hooks/hooks.json";

const HANDLER = {
  type: "command",
  command: "${CLAUDE_PLUGIN_ROOT}/hooks/a.sh",
};

function configWith(
  event: string,
  groups: unknown,
): { hooks: Record<string, unknown> } {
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
      [
        "a status message",
        configWith("Stop", [
          { hooks: [{ ...HANDLER, statusMessage: "Checking..." }] },
        ]),
      ],
      [
        "an if condition",
        configWith("PreToolUse", [
          { hooks: [{ ...HANDLER, if: "Bash(git *)" }] },
        ]),
      ],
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
      ["a hooks without events", { hooks: {} }, `${FILE}:hooks`],
      [
        "a key it does not read",
        { ...configWith("Stop", [{ hooks: [HANDLER] }]), extra: 1 },
        `${FILE}:extra`,
      ],
      [
        "a description, which is not read",
        { ...configWith("Stop", [{ hooks: [HANDLER] }]), description: "x" },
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
        "async false, which would still be a silent hole when it is changed",
        { ...HANDLER, async: false },
        "hooks.Stop[0].hooks[0].async",
      ],
      [
        "a status message that is not a string",
        { ...HANDLER, statusMessage: 1 },
        "hooks.Stop[0].hooks[0].statusMessage",
      ],
      [
        "an if that is not a string",
        { ...HANDLER, if: true },
        "hooks.Stop[0].hooks[0].if",
      ],
      [
        "an if that is empty",
        { ...HANDLER, if: " " },
        "hooks.Stop[0].hooks[0].if",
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

describe("hookScriptReferences", () => {
  test.each<[string, string, string[]]>([
    [
      "a quoted braced reference",
      '"${CLAUDE_PLUGIN_ROOT}/hooks/guard.sh"',
      ["guard.sh"],
    ],
    [
      "an unquoted reference with an argument",
      "${CLAUDE_PLUGIN_ROOT}/hooks/guard.sh --strict",
      ["guard.sh"],
    ],
    [
      "a reference given to sh",
      'sh "${CLAUDE_PLUGIN_ROOT}/hooks/lib/run.sh" x',
      ["lib/run.sh"],
    ],
    [
      "a quoted path with a space",
      'sh "${CLAUDE_PLUGIN_ROOT}/hooks/my script.sh" x',
      ["my script.sh"],
    ],
    [
      "a single-quoted reference",
      "sh '${CLAUDE_PLUGIN_ROOT}/hooks/a.sh'",
      ["a.sh"],
    ],
    ["a reference without braces", "$CLAUDE_PLUGIN_ROOT/hooks/a.sh", []],
    [
      "a reference inside a longer quoted string",
      'sh -c "x ${CLAUDE_PLUGIN_ROOT}/hooks/a.sh | cat"',
      ["a.sh"],
    ],
    [
      "two references",
      '"${CLAUDE_PLUGIN_ROOT}/hooks/a.sh" && ${CLAUDE_PLUGIN_ROOT}/hooks/b.sh',
      ["a.sh", "b.sh"],
    ],
    [
      "a reference that ends at a semicolon",
      "${CLAUDE_PLUGIN_ROOT}/hooks/a.sh;echo",
      ["a.sh"],
    ],
    [
      "a reference to the folder itself",
      "ls ${CLAUDE_PLUGIN_ROOT}/hooks/",
      [""],
    ],
    [
      "a reference that climbs out",
      '"${CLAUDE_PLUGIN_ROOT}/hooks/../x.sh"',
      ["../x.sh"],
    ],
    ["no reference", "echo hi", []],
    ["a path of the work folder", "./local.sh", []],
    [
      "a reference to another folder of the plugin",
      "${CLAUDE_PLUGIN_ROOT}/skills/x/run.sh",
      [],
    ],
  ])("finds %s", (_case, command, expected) => {
    expect(hookScriptReferences(command)).toEqual(expected);
  });
});

describe("hookScriptIssues", () => {
  const files = new Set(["hooks/guard.sh", "hooks/lib/run.sh"]);
  const isFile = (path: string) => files.has(path);

  function issuesFor(command: string) {
    return hookScriptIssues(
      FILE,
      configWith("PreToolUse", [{ hooks: [{ type: "command", command }] }]),
      isFile,
    );
  }

  test.each([
    ["a script that is there", '"${CLAUDE_PLUGIN_ROOT}/hooks/guard.sh"'],
    [
      "a nested script that is there",
      'sh "${CLAUDE_PLUGIN_ROOT}/hooks/lib/run.sh"',
    ],
    [
      "a path with a dot segment",
      '"${CLAUDE_PLUGIN_ROOT}/hooks/./lib//run.sh"',
    ],
    ["a command without a reference", "echo hi"],
  ])("finds nothing wrong with %s", (_case, command) => {
    expect(issuesFor(command)).toEqual([]);
  });

  test.each([
    ["a script that is missing", '"${CLAUDE_PLUGIN_ROOT}/hooks/missing.sh"'],
    ["a folder", "ls ${CLAUDE_PLUGIN_ROOT}/hooks/lib"],
    ["the hooks folder itself", "ls ${CLAUDE_PLUGIN_ROOT}/hooks/"],
    [
      "a path that climbs out of hooks",
      '"${CLAUDE_PLUGIN_ROOT}/hooks/../hooks/guard.sh"',
    ],
    [
      "a path spelled in another case",
      '"${CLAUDE_PLUGIN_ROOT}/hooks/Guard.sh"',
    ],
  ])("points at the command for %s", (_case, command) => {
    expect(issuesFor(command)).toEqual([
      {
        file: `${FILE}:hooks.PreToolUse[0].hooks[0].command`,
        problem: "missing_hook_script",
      },
    ]);
  });

  test.each([
    [
      "a quoted root followed by a path",
      '"${CLAUDE_PLUGIN_ROOT}"/hooks/guard.sh',
    ],
    ["a doubled slash", "${CLAUDE_PLUGIN_ROOT}//hooks/guard.sh"],
    ["a cd to the root", "cd ${CLAUDE_PLUGIN_ROOT} && ./hooks/guard.sh"],
    [
      "a variable that holds the root",
      'R="${CLAUDE_PLUGIN_ROOT}"; "$R/hooks/guard.sh"',
    ],
    ["a reference without braces", "$CLAUDE_PLUGIN_ROOT/hooks/guard.sh"],
    ["a root without a path", "echo ${CLAUDE_PLUGIN_ROOT}"],
    [
      "a script of another folder of the plugin",
      "${CLAUDE_PLUGIN_ROOT}/skills/x/run.sh",
    ],
    [
      "a good reference beside one that cannot be read",
      '"${CLAUDE_PLUGIN_ROOT}/hooks/guard.sh" && "${CLAUDE_PLUGIN_ROOT}"/hooks/guard.sh',
    ],
  ])("points at the command for %s", (_case, command) => {
    expect(issuesFor(command)).toEqual([
      {
        file: `${FILE}:hooks.PreToolUse[0].hooks[0].command`,
        problem: "missing_hook_script",
      },
    ]);
  });

  test("points at the handler that is wrong", () => {
    const value = configWith("Stop", [
      {
        hooks: [
          {
            type: "command",
            command: '"${CLAUDE_PLUGIN_ROOT}/hooks/guard.sh"',
          },
          { type: "command", command: '"${CLAUDE_PLUGIN_ROOT}/hooks/gone.sh"' },
        ],
      },
    ]);

    expect(hookScriptIssues(FILE, value, isFile)).toEqual([
      {
        file: `${FILE}:hooks.Stop[0].hooks[1].command`,
        problem: "missing_hook_script",
      },
    ]);
  });

  test("reports each missing reference of a command", () => {
    expect(
      issuesFor(
        '"${CLAUDE_PLUGIN_ROOT}/hooks/a.sh" && "${CLAUDE_PLUGIN_ROOT}/hooks/b.sh"',
      ).length,
    ).toBe(2);
  });

  test.each([
    ["a value that is not an object", []],
    ["a hooks that is not an object", { hooks: [] }],
    ["groups that are not an array", { hooks: { Stop: {} } }],
    ["a group that is not an object", { hooks: { Stop: ["x"] } }],
    ["handlers that are not an array", { hooks: { Stop: [{ hooks: {} }] } }],
    [
      "a handler that is not an object",
      { hooks: { Stop: [{ hooks: ["x"] }] } },
    ],
    ["a handler without a command", { hooks: { Stop: [{ hooks: [{}] }] } }],
  ])("skips %s", (_case, value) => {
    expect(hookScriptIssues(FILE, value, isFile)).toEqual([]);
  });
});
