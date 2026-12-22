import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  AGENT_GITHUB_TOOLS,
  agentGithubToolName,
} from "@/server/domain/agent-github";
import { createReadAuditor } from "@/server/infrastructure/agent/read-audit";

let folder: string;
let work: string;
let outside: string;

beforeEach(() => {
  // macOS の一時フォルダは、リンクの先にある。実際の場所に直してから使う。
  folder = realpathSync(mkdtempSync(join(tmpdir(), "read-audit-")));
  work = join(folder, "work");
  outside = join(folder, "outside");
  mkdirSync(join(work, "src"), { recursive: true });
  mkdirSync(outside);
  writeFileSync(join(work, "src", "a.ts"), "export {};");
  writeFileSync(join(outside, "token.txt"), "token");
  symlinkSync(outside, join(work, "link-to-outside"));
  symlinkSync(join(work, "src"), join(work, "link-to-src"));
  symlinkSync(join(folder, "loop"), join(folder, "loop"));
});

afterEach(() => {
  rmSync(folder, { recursive: true, force: true });
});

let nextId = 0;

// claude の stream-json の、assistant の行。`message.content[]` に `tool_use`(`id`、`name`、`input`)が入る。
function call(name: string, input: unknown, id = `t${(nextId += 1)}`): string {
  return JSON.stringify({
    type: "assistant",
    message: { content: [{ type: "tool_use", id, name, input }] },
  });
}

// claude の stream-json の、user の行。`message.content[]` に `tool_result`(`tool_use_id`)が入る。
function answer(id: string): string {
  return JSON.stringify({
    type: "user",
    message: {
      role: "user",
      content: [{ type: "tool_result", tool_use_id: id, content: "ok" }],
    },
  });
}

// 知らない種類の名前を、受け取った順に覚える。
let unknownTypes: string[];

beforeEach(() => {
  unknownTypes = [];
});

function newAuditor(cwd = work, readableFiles: readonly string[] = []) {
  return createReadAuditor(
    cwd,
    (name) => {
      unknownTypes.push(name);
    },
    readableFiles,
  );
}

// 1回の呼び出しと、その結果を数えた結果。
function audit(name: string, input: unknown, cwd = work) {
  const auditor = newAuditor(cwd);
  const id = `call-${(nextId += 1)}`;
  auditor.observe(call(name, input, id));
  auditor.observe(answer(id));
  return auditor.result();
}

const CONFINED = {
  reads: 1,
  matched: 1,
  outside: 0,
  unconfirmed: 0,
  unknown: 0,
};
const OUTSIDE = { ...CONFINED, outside: 1 };
const UNCONFIRMED = { ...CONFINED, unconfirmed: 1 };

describe("createReadAuditor", () => {
  test.each([
    [
      "a file in the worktree",
      "Read",
      () => ({ file_path: join(work, "src", "a.ts") }),
    ],
    [
      "a file that does not exist yet",
      "Read",
      () => ({ file_path: join(work, "src", "new", "b.ts") }),
    ],
    ["the root of the worktree", "Read", () => ({ file_path: work })],
    ["a relative file", "Read", () => ({ file_path: "src/a.ts" })],
    [
      "a path under a file inside",
      "Read",
      () => ({ file_path: join(work, "src", "a.ts", "x") }),
    ],
    [
      "a file behind a link to a folder inside",
      "Read",
      () => ({ file_path: join(work, "link-to-src", "a.ts") }),
    ],
    ["a search without a path", "Grep", () => ({ pattern: "x" })],
    ["a search with a null path", "Grep", () => ({ pattern: "x", path: null })],
    [
      "a search in a folder inside",
      "Grep",
      () => ({ pattern: "x", path: "src" }),
    ],
    ["a pattern without a path", "Glob", () => ({ pattern: "src/**/*.ts" })],
    ["a pattern of the whole worktree", "Glob", () => ({ pattern: "**/*.ts" })],
    [
      "a pattern with braces inside",
      "Glob",
      () => ({ pattern: "src/**/*.{ts,tsx}" }),
    ],
    ["a pattern that names a file", "Glob", () => ({ pattern: "src/a.ts" })],
    [
      "a pattern under a path inside",
      "Glob",
      () => ({ pattern: "*.ts", path: join(work, "src") }),
    ],
  ])("counts %s as confined", (_case, name, input) => {
    expect(audit(name, input())).toEqual(CONFINED);
  });

  test.each([
    [
      "a file outside",
      "Read",
      () => ({ file_path: join(outside, "token.txt") }),
    ],
    [
      "a file through a link to the outside",
      "Read",
      () => ({ file_path: join(work, "link-to-outside", "token.txt") }),
    ],
    [
      "a relative path that leaves the worktree",
      "Read",
      () => ({ file_path: "../outside/token.txt" }),
    ],
    ["a search outside", "Grep", () => ({ pattern: "x", path: outside })],
    [
      "a search in a folder through a link",
      "Grep",
      () => ({ pattern: "x", path: "link-to-outside" }),
    ],
    [
      "a pattern of an absolute folder",
      "Glob",
      () => ({ pattern: `${outside}/*` }),
    ],
    [
      "a pattern of an absolute file",
      "Glob",
      () => ({ pattern: `${outside}/token.txt` }),
    ],
    [
      "a pattern under a link to the outside",
      "Glob",
      () => ({ pattern: "link-to-outside/*" }),
    ],
    [
      "a pattern under a path outside",
      "Glob",
      () => ({ pattern: "*", path: outside }),
    ],
  ])("counts %s as outside", (_case, name, input) => {
    expect(audit(name, input())).toEqual(OUTSIDE);
  });

  describe("with a file that is allowed to be read outside the worktree", () => {
    function auditAllowed(name: string, input: unknown) {
      const auditor = newAuditor(work, [join(outside, "token.txt")]);
      const id = `call-${(nextId += 1)}`;
      auditor.observe(call(name, input, id));
      auditor.observe(answer(id));
      return auditor.result();
    }

    test("counts a read of that file as confined", () => {
      expect(
        auditAllowed("Read", { file_path: join(outside, "token.txt") }),
      ).toEqual(CONFINED);
    });

    test("counts a read of that file through a link as confined", () => {
      expect(
        auditAllowed("Read", {
          file_path: join(work, "link-to-outside", "token.txt"),
        }),
      ).toEqual(CONFINED);
    });

    test("still counts a read of another file in the same folder as outside", () => {
      expect(
        auditAllowed("Read", { file_path: join(outside, "other.txt") }),
      ).toEqual(OUTSIDE);
    });

    test("ignores an allowed file whose place cannot be decided, and still counts another read as outside", () => {
      const auditor = newAuditor(work, [join(folder, "loop", "x")]);
      auditor.observe(
        call("Read", { file_path: join(outside, "other.txt") }, "call-loop"),
      );
      auditor.observe(answer("call-loop"));

      expect(auditor.result()).toEqual(OUTSIDE);
    });

    test("still counts a search of the folder of that file as outside", () => {
      expect(auditAllowed("Grep", { pattern: "x", path: outside })).toEqual(
        OUTSIDE,
      );
    });
  });

  test.each([
    [
      "a file under the home folder",
      "Read",
      () => ({ file_path: "~/.ssh/id_ed25519" }),
    ],
    [
      "a path in a loop of links",
      "Read",
      () => ({ file_path: join(folder, "loop", "x") }),
    ],
    ["a call without a path", "Read", () => ({})],
    ["a call whose path is not a string", "Read", () => ({ file_path: 3 })],
    ["a call whose input is not an object", "Read", () => "text"],
    ["a call whose input is null", "Read", () => null],
    [
      "a search with a path that is not a string",
      "Grep",
      () => ({ pattern: "x", path: 7 }),
    ],
    [
      "a search under the home folder",
      "Grep",
      () => ({ pattern: "x", path: "~" }),
    ],
    [
      "a pattern that leaves by a parent folder",
      "Glob",
      () => ({ pattern: "../outside/*" }),
    ],
    [
      "a pattern that leaves after a wildcard",
      "Glob",
      () => ({ pattern: "src/**/../../../outside/*" }),
    ],
    [
      "a pattern that leaves in a brace",
      "Glob",
      () => ({ pattern: "{src,..}/*" }),
    ],
    [
      "a pattern with an absolute folder in a brace",
      "Glob",
      () => ({ pattern: `{src,${outside}}/*` }),
    ],
    [
      "a pattern under a path that is not a string",
      "Glob",
      () => ({ pattern: "*", path: 1 }),
    ],
    ["a pattern that is not a string", "Glob", () => ({ pattern: 1 })],
    ["a pattern under the home folder", "Glob", () => ({ pattern: "~/*" })],
    ["a call without a pattern", "Glob", () => ({})],
  ])(
    "counts %s as unconfirmed, for it is not known where it reads",
    (_case, name, input) => {
      expect(audit(name, input())).toEqual(UNCONFIRMED);
    },
  );

  test("counts every read of a run", () => {
    const auditor = newAuditor();
    auditor.observe(
      call("Read", { file_path: join(work, "src", "a.ts") }, "a"),
    );
    auditor.observe(answer("a"));
    auditor.observe(
      call("Read", { file_path: join(outside, "token.txt") }, "b"),
    );
    auditor.observe(answer("b"));
    auditor.observe(call("Glob", { pattern: "**/*" }, "c"));
    auditor.observe(answer("c"));

    expect(auditor.result()).toEqual({
      reads: 3,
      matched: 3,
      outside: 1,
      unconfirmed: 0,
      unknown: 0,
    });
  });

  test("does not count the tool that loads other tools as unknown", () => {
    expect(audit("ToolSearch", { query: "select:Read" }).unknown).toBe(0);
  });

  test("does not count the tool of the structured output as a read", () => {
    expect(audit("StructuredOutput", { file_path: "/etc/passwd" })).toEqual({
      reads: 0,
      matched: 0,
      outside: 0,
      unconfirmed: 0,
      unknown: 0,
    });
  });

  test.each(AGENT_GITHUB_TOOLS)(
    "does not count the GitHub tool %s of the factory as a read",
    (tool) => {
      expect(audit(agentGithubToolName(tool), {})).toEqual({
        reads: 0,
        matched: 1,
        outside: 0,
        unconfirmed: 0,
        unknown: 0,
      });
    },
  );

  test.each([
    ["a shell", "Bash"],
    ["a web fetch", "WebFetch"],
    ["a sub-agent", "Task"],
    ["a write", "Write"],
    ["a GitHub tool that is not the factory's", "mcp__other__get_pull_request"],
    ["a GitHub tool with a name that is not expected", "mcp__afk-github__x"],
    ["a name that only resembles a read tool", "read"],
  ])("counts a call of %s as unknown", (_case, name) => {
    expect(audit(name, {})).toEqual({
      reads: 0,
      matched: 0,
      outside: 0,
      unconfirmed: 0,
      unknown: 1,
    });
  });

  test("counts a call that never got its result as unconfirmed, and does not match it", () => {
    const auditor = newAuditor();
    auditor.observe(call("Read", { file_path: join(work, "src", "a.ts") }));

    expect(auditor.result()).toEqual({
      reads: 1,
      matched: 0,
      outside: 0,
      unconfirmed: 1,
      unknown: 0,
    });
  });

  test("counts a result without a call as unconfirmed", () => {
    const auditor = newAuditor();
    auditor.observe(answer("nobody"));

    expect(auditor.result()).toEqual({
      reads: 0,
      matched: 0,
      outside: 0,
      unconfirmed: 1,
      unknown: 0,
    });
  });

  test("does not need a result for the tool of the structured output", () => {
    const auditor = newAuditor();
    auditor.observe(call("StructuredOutput", {}));

    expect(auditor.result()).toEqual({
      reads: 0,
      matched: 0,
      outside: 0,
      unconfirmed: 0,
      unknown: 0,
    });
  });

  test("counts a second call with the same id as unconfirmed", () => {
    const auditor = newAuditor();
    auditor.observe(
      call("Read", { file_path: join(work, "src", "a.ts") }, "x"),
    );
    auditor.observe(
      call("Read", { file_path: join(work, "src", "a.ts") }, "x"),
    );
    auditor.observe(answer("x"));

    expect(auditor.result()).toEqual({
      reads: 2,
      matched: 1,
      outside: 0,
      unconfirmed: 1,
      unknown: 0,
    });
  });

  test("counts a line of an unknown type as unknown", () => {
    const auditor = newAuditor();
    auditor.observe(JSON.stringify({ type: "tool_progress" }));

    expect(auditor.result()).toEqual({
      reads: 0,
      matched: 0,
      outside: 0,
      unconfirmed: 0,
      unknown: 1,
    });
  });

  test("tells the name of an unknown type once, for each name", () => {
    const auditor = newAuditor();
    auditor.observe(JSON.stringify({ type: "tool_progress" }));
    auditor.observe(JSON.stringify({ type: "tool_progress" }));
    auditor.observe(JSON.stringify({ type: "status" }));

    expect(unknownTypes).toEqual(["tool_progress", "status"]);
  });

  test("tells the name of an unknown type of an item", () => {
    const auditor = newAuditor();
    auditor.observe(
      JSON.stringify({
        type: "assistant",
        message: { content: [{ type: "server_tool_use" }] },
      }),
    );

    expect(unknownTypes).toEqual(["server_tool_use"]);
  });

  test("does not tell the content of a type that is not a name", () => {
    const auditor = newAuditor();
    auditor.observe(JSON.stringify({ type: "line one\nline two" }));

    expect(unknownTypes).toEqual(["(unprintable)"]);
  });

  test("does not tell anything for a line that cannot be read", () => {
    const auditor = newAuditor();
    auditor.observe("not json");

    expect(unknownTypes).toEqual([]);
  });

  test("keeps a whole run of the documented shape confined", () => {
    const auditor = newAuditor();
    const lines = [
      { type: "system", subtype: "init", session_id: "s" },
      {
        type: "assistant",
        message: {
          content: [
            { type: "text", text: "Let me read it." },
            {
              type: "tool_use",
              id: "toolu_1",
              name: "mcp__afk-github__get_pull_request",
              input: { number: 1 },
            },
            {
              type: "tool_use",
              id: "toolu_2",
              name: "Read",
              input: { file_path: join(work, "src", "a.ts") },
            },
          ],
        },
      },
      {
        type: "user",
        message: {
          content: [
            { type: "tool_result", tool_use_id: "toolu_1", content: "{}" },
            { type: "tool_result", tool_use_id: "toolu_2", content: "x" },
          ],
        },
      },
      { type: "rate_limit_event", rate_limit_info: { status: "allowed" } },
      {
        type: "assistant",
        message: {
          content: [
            {
              type: "tool_use",
              id: "toolu_3",
              name: "StructuredOutput",
              input: {},
            },
          ],
        },
      },
      { type: "result", subtype: "success", is_error: false },
    ];
    for (const item of lines) auditor.observe(JSON.stringify(item));

    expect(auditor.result()).toEqual({
      reads: 1,
      matched: 2,
      outside: 0,
      unconfirmed: 0,
      unknown: 0,
    });
  });

  // claude 2.1.345 に `--tools "Read,Grep,Glob"` と `--json-schema` を渡して、実際に見た行の種類と形。
  // 行の種類は、`system`(`init`と`permission_denied`)、`assistant`、`user`、`rate_limit_event`、`result`だった。
  // `StructuredOutput` の呼び出しにも、結果が続いた。
  describe("the lines of a real run", () => {
    function realRun(reads: readonly (readonly [string, unknown])[]) {
      const lines: unknown[] = [
        { type: "system", subtype: "init", session_id: "s", tools: [] },
        { type: "system", subtype: "permission_denied", tool_name: "Bash" },
      ];
      reads.forEach(([name, input], index) => {
        lines.push(
          {
            type: "assistant",
            message: {
              role: "assistant",
              content: [
                { type: "text", text: "Reading." },
                { type: "tool_use", id: `toolu_${index}`, name, input },
              ],
            },
          },
          {
            type: "user",
            message: {
              role: "user",
              content: [
                {
                  type: "tool_result",
                  tool_use_id: `toolu_${index}`,
                  content: "ok",
                },
              ],
            },
          },
        );
      });
      lines.push(
        { type: "rate_limit_event", rate_limit_info: { status: "allowed" } },
        {
          type: "assistant",
          message: {
            role: "assistant",
            content: [
              {
                type: "tool_use",
                id: "toolu_out",
                name: "StructuredOutput",
                input: { summary: "ok" },
              },
            ],
          },
        },
        {
          type: "user",
          message: {
            role: "user",
            content: [
              {
                type: "tool_result",
                tool_use_id: "toolu_out",
                content: "Structured output provided successfully",
              },
            ],
          },
        },
        { type: "result", subtype: "success", is_error: false },
      );
      const auditor = newAuditor();
      for (const line of lines) auditor.observe(JSON.stringify(line));
      return auditor.result();
    }

    test("counts three reads inside the worktree and the structured output as confined", () => {
      expect(
        realRun([
          ["Read", { file_path: join(work, "src", "a.ts") }],
          ["Grep", { pattern: "export", path: work }],
          ["Glob", { pattern: "src/**/*.ts" }],
        ]),
      ).toEqual({
        reads: 3,
        matched: 3,
        outside: 0,
        unconfirmed: 0,
        unknown: 0,
      });
    });

    test("counts a link to a file outside and a search of a folder outside as outside", () => {
      symlinkSync(join(outside, "token.txt"), join(work, "hosts"));

      expect(
        realRun([
          ["Read", { file_path: join(work, "hosts") }],
          ["Grep", { pattern: "x", path: outside }],
        ]),
      ).toEqual({
        reads: 2,
        matched: 2,
        outside: 2,
        unconfirmed: 0,
        unknown: 0,
      });
    });

    test("does not take the system lines or the structured output for an unknown form", () => {
      expect(realRun([]).unknown).toBe(0);
    });
  });

  test("does not count a line that carries no call", () => {
    const auditor = newAuditor();
    auditor.observe(JSON.stringify({ type: "system", subtype: "init" }));

    expect(auditor.result()).toEqual({
      reads: 0,
      matched: 0,
      outside: 0,
      unconfirmed: 0,
      unknown: 0,
    });
  });

  test("counts a line that cannot be read as unknown", () => {
    const auditor = newAuditor();
    auditor.observe("not json");

    expect(auditor.result()).toEqual({
      reads: 0,
      matched: 0,
      outside: 0,
      unconfirmed: 0,
      unknown: 1,
    });
  });

  test("counts a read as unconfirmed when the worktree cannot be resolved", () => {
    expect(
      audit(
        "Read",
        { file_path: join(folder, "loop", "x") },
        join(folder, "loop"),
      ),
    ).toEqual(UNCONFIRMED);
  });

  test("counts a read of a worktree that does not exist as outside", () => {
    expect(
      audit(
        "Read",
        { file_path: join(outside, "token.txt") },
        join(folder, "gone"),
      ),
    ).toEqual(OUTSIDE);
  });
});
