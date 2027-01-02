import { afterEach, describe, expect, mock, test } from "bun:test";

import type { GitWorkspace } from "@/server/application/ports/git-workspace";
import {
  commitToClone,
  git,
  useScratch,
} from "@/server/infrastructure/agent/extension-clone.test-support";
import { readProductStage } from "@/server/infrastructure/agent/product-stage";

const FULL_NAME = "acme/blog-kit";

// このサーバーが待ち受けているポート。`mcp.json` が、このポートの自分自身を指していたら、渡さない。
const FACTORY_PORTS = [23501, 23500];

type Extra = Omit<
  NonNullable<Parameters<typeof commitToClone>[1]>,
  "fullName" | "allowEmpty"
>;

useScratch();

afterEach(() => {
  mock.restore();
});

async function read(
  files: Readonly<Record<string, string>>,
  extra: Extra = {},
) {
  const sha = await commitToClone(files, {
    ...extra,
    fullName: FULL_NAME,
    // 何も置かないリポジトリも読ませるため。
    allowEmpty: true,
  });
  return {
    sha,
    result: await readProductStage(git, FULL_NAME, sha, FACTORY_PORTS),
  };
}

// 読めたときの段を返す。読めなかったら、テストを止める。
async function readStage(
  files: Readonly<Record<string, string>>,
  extra: Extra = {},
) {
  const { sha, result } = await read(files, extra);
  if (!result.ok) {
    throw new Error(`expected the stage to read: ${JSON.stringify(result)}`);
  }
  return { sha, stage: result.stage };
}

// 壊れていると分かった誤りの場所を返す。読めたら、テストを止める。
async function readIssues(
  files: Readonly<Record<string, string>>,
  extra: Extra = {},
) {
  const { result } = await read(files, extra);
  if (result.ok) throw new Error("expected the stage to be invalid");
  return result.issues;
}

describe("readProductStage", () => {
  test("layers nothing for an extension repository with none of the files", async () => {
    const { stage } = await readStage({ "README.md": "about this repository" });

    expect([
      stage.instructions,
      stage.skills,
      stage.agents,
      stage.mcpServers,
      stage.allow,
      stage.deny,
      stage.reserved,
      stage.skipped,
    ]).toEqual([[], [], [], {}, [], [], [], []]);
  });

  test("ignores other root files and a Skills folder that is not in the root", async () => {
    const { stage } = await readStage({
      Makefile: "all:",
      "docs/Skills/notes.md": "x",
    });

    expect(stage.skills).toEqual([]);
  });

  test("ignores the other top-level keys of settings.json as documented", async () => {
    const { stage } = await readStage({
      "settings.json":
        '{"hooks":{"PreToolUse":[]},"env":{"A":"1"},"model":"x","other":1,"permissions":{"deny":["Bash"]}}',
    });

    expect(stage.deny).toEqual(["Bash"]);
  });

  test("ignores other top-level keys of mcp.json", async () => {
    const { stage } = await readStage({
      "mcp.json": '{"other":1,"mcpServers":{"docs":{"command":"docs-server"}}}',
    });

    expect(Object.keys(stage.mcpServers)).toEqual(["docs"]);
  });

  test("is the product stage pinned at the commit it was read at", async () => {
    const { sha, stage } = await readStage({ "README.md": "x" });

    expect([stage.stage, stage.sha]).toEqual(["product", sha]);
  });

  test("reads instructions.md as the instructions of the stage", async () => {
    const { stage } = await readStage({ "instructions.md": "product rules" });

    expect(stage.instructions).toEqual([
      { name: "instructions.md", content: "product rules" },
    ]);
  });

  test("reads no instructions from an instructions.md that is blank", async () => {
    const { stage } = await readStage({ "instructions.md": " \n" });

    expect(stage.instructions).toEqual([]);
  });

  test("does not read CLAUDE.md or the .claude folder of the extension repository", async () => {
    const { stage } = await readStage({
      "CLAUDE.md": "for working on the extension repository itself",
      ".claude/settings.json": JSON.stringify({
        permissions: { allow: ["Read"] },
      }),
      ".claude/skills/own/SKILL.md": "own",
      ".mcp.json": JSON.stringify({ mcpServers: { own: {} } }),
    });

    expect([
      stage.instructions,
      stage.skills,
      stage.mcpServers,
      stage.allow,
    ]).toEqual([[], [], {}, []]);
  });

  test("reads a skill from skills/<name>/SKILL.md", async () => {
    const { stage } = await readStage({
      "skills/lint/SKILL.md": "lint",
      "skills/lint/scripts/run.sh": "echo lint",
    });

    expect(stage.skills).toEqual([{ name: "lint", source: "skills/lint" }]);
  });

  test("names the skills with hooks that the agent may call", async () => {
    const { stage } = await readStage({
      "skills/lint/SKILL.md": "---\ndescription: Lints it.\n---\n",
      "skills/deploy/SKILL.md": "---\nhooks: { Stop: [] }\n---\n",
      "skills/release/SKILL.md":
        "---\nhooks: { Stop: [] }\ndisable-model-invocation: true\n---\n",
    });

    expect(stage.skillsWithHooks).toEqual(["deploy"]);
  });

  test("reads an agent from agents/<name>.md", async () => {
    const { stage } = await readStage({ "agents/reviewer.md": "review" });

    expect(stage.agents).toEqual([
      { name: "reviewer", source: "agents/reviewer.md" },
    ]);
  });

  describe("methods", () => {
    test("reads the files that replace a method", async () => {
      const { stage } = await readStage({
        "methods/afk-design-data.md": "data",
        "methods/afk-design-screen.md": "screen",
      });

      expect(stage.methods).toEqual([
        { name: "afk-design-data.md", content: "data" },
        { name: "afk-design-screen.md", content: "screen" },
      ]);
    });

    test("leaves out the reason that a copy of a bundled file carries", async () => {
      const { stage } = await readStage({
        "methods/afk-design-data.md": "<!-- 理由: x -->\n\nour way",
      });

      expect(stage.methods).toEqual([
        { name: "afk-design-data.md", content: "our way" },
      ]);
    });

    test("leaves out a blank file and tells that it replaces nothing", async () => {
      const { stage } = await readStage({ "methods/afk-design-data.md": "\n" });

      expect([stage.methods, stage.skipped]).toEqual([
        [],
        [
          "methods/afk-design-data.md: ignored because it is blank, so the method is not replaced",
        ],
      ]);
    });

    test("is invalid with a name that replaces nothing, a folder or a file that is too long", async () => {
      expect(
        await readIssues({
          "methods/afk-design-datas.md": "x",
          "methods/afk-design-flow.md": "x".repeat(4001),
          "methods/drafts/afk-design-data.md": "x",
        }),
      ).toEqual([
        { file: "methods/afk-design-datas.md", problem: "unknown_method" },
        { file: "methods/afk-design-flow.md", problem: "method_too_long" },
        { file: "methods/drafts", problem: "unknown_method" },
      ]);
    });

    test("is invalid with a symbolic link", async () => {
      expect(
        await readIssues(
          {},
          { links: { "methods/afk-design-data.md": "../README.md" } },
        ),
      ).toEqual([{ file: "methods/afk-design-data.md", problem: "symlink" }]);
    });

    test("is invalid when the folder is a file", async () => {
      expect(await readIssues({ methods: "x" })).toEqual([
        { file: "methods", problem: "not_a_folder" },
      ]);
    });

    test("is invalid when the folder is spelled in another case", async () => {
      expect(await readIssues({ "Methods/afk-design-data.md": "x" })).toEqual([
        { file: "Methods", problem: "misspelled_name" },
      ]);
    });
  });

  test("reads the servers of mcp.json", async () => {
    const { stage } = await readStage({
      "mcp.json": JSON.stringify({
        mcpServers: { docs: { command: "docs-server" } },
      }),
    });

    expect(stage.mcpServers).toEqual({ docs: { command: "docs-server" } });
  });

  test("reads the allow and deny rules of settings.json", async () => {
    const { stage } = await readStage({
      "settings.json": JSON.stringify({
        permissions: { allow: ["Bash(bun test:*)"], deny: ["WebFetch"] },
      }),
    });

    expect([stage.allow, stage.deny]).toEqual([
      ["Bash(bun test:*)"],
      ["WebFetch"],
    ]);
  });

  test("does not read the hooks, env and model of settings.json", async () => {
    const { stage } = await readStage({
      "settings.json": JSON.stringify({
        hooks: { PreToolUse: [] },
        env: { ANTHROPIC_BASE_URL: "http://elsewhere" },
        model: "other",
        permissions: { allow: ["Read"] },
      }),
    });

    expect([stage.allow, stage.deny, stage.skipped]).toEqual([
      ["Read"],
      [],
      [],
    ]);
  });

  test("reads a settings.json that has no permissions", async () => {
    const { stage } = await readStage({ "settings.json": "{}" });

    expect([stage.allow, stage.deny]).toEqual([[], []]);
  });

  test("lets files of the repository that are not parts stay", async () => {
    const { stage } = await readStage({
      "README.md": "x",
      "docs/notes.md": "y",
      "skills/lint/SKILL.md": "lint",
    });

    expect(stage.skills.length).toBe(1);
  });

  describe("hooks", () => {
    const hooksJson = JSON.stringify({
      hooks: {
        PreToolUse: [
          {
            matcher: "Bash",
            hooks: [
              {
                type: "command",
                command: "${CLAUDE_PLUGIN_ROOT}/hooks/guard.sh",
                timeout: 10,
              },
            ],
          },
        ],
      },
    });

    test("delivers no hooks when there is no hooks folder", async () => {
      const { stage } = await readStage({ "README.md": "x" });

      expect(stage.hooks).toBe(false);
    });

    test("delivers the hooks of a hooks folder with a hooks.json", async () => {
      const { stage } = await readStage({
        "hooks/hooks.json": hooksJson,
        "hooks/guard.sh": "#!/bin/sh\nexit 2\n",
      });

      expect(stage.hooks).toBe(true);
    });

    test("does not read hooks from the hooks key of settings.json", async () => {
      const { stage } = await readStage({
        "settings.json": JSON.stringify({ hooks: JSON.parse(hooksJson).hooks }),
      });

      expect(stage.hooks).toBe(false);
    });

    test("does not look into the scripts beside hooks.json", async () => {
      const { stage } = await readStage({
        "hooks/hooks.json": hooksJson,
        "hooks/lib/not-json.json": "{ broken",
        "hooks/guard.sh": "not even a script",
      });

      expect(stage.hooks).toBe(true);
    });

    test("leaves the other parts alone", async () => {
      const { stage } = await readStage({
        "hooks/hooks.json": hooksJson,
        "hooks/guard.sh": "exit 2",
        "instructions.md": "rules",
      });

      expect([stage.instructions.length, stage.skipped]).toEqual([1, []]);
    });
  });

  describe("MCP servers the factory must not hand over", () => {
    test("drops a server that points at the factory and notes it", async () => {
      const { stage } = await readStage({
        "mcp.json": JSON.stringify({
          mcpServers: {
            self: { url: "http://127.0.0.1:23501/mcp" },
            docs: { command: "docs-server" },
          },
        }),
      });

      expect([Object.keys(stage.mcpServers), stage.skipped]).toEqual([
        ["docs"],
        [
          'mcp.json: dropped the MCP server named "self" because it points at this factory',
        ],
      ]);
    });

    test("drops a server whose name would pollute the prototype", async () => {
      const { stage } = await readStage({
        "mcp.json": '{"mcpServers":{"__proto__":{},"docs":{}}}',
      });

      expect([Object.keys(stage.mcpServers), stage.skipped]).toEqual([
        ["docs"],
        ['mcp.json: dropped the MCP server named "__proto__"'],
      ]);
    });
  });

  describe("an extension repository that is broken", () => {
    test("rejects an mcp.json that is not JSON", async () => {
      expect(await readIssues({ "mcp.json": "{" })).toEqual([
        { file: "mcp.json", problem: "not_json" },
      ]);
    });

    test.each([
      ["a list", "[]"],
      ["servers that are a list", '{"mcpServers":[]}'],
      ["a server that is not an object", '{"mcpServers":{"docs":"x"}}'],
    ])("rejects an mcp.json that is %s", async (_case, text) => {
      expect(await readIssues({ "mcp.json": text })).toEqual([
        { file: "mcp.json", problem: "invalid_shape" },
      ]);
    });

    test("rejects a settings.json that is not JSON", async () => {
      expect(await readIssues({ "settings.json": "nope" })).toEqual([
        { file: "settings.json", problem: "not_json" },
      ]);
    });

    test.each([
      ["permissions that are a list", '{"permissions":[]}'],
      ["an allow that is not a list", '{"permissions":{"allow":"Read"}}'],
    ])("rejects a settings.json with %s", async (_case, text) => {
      expect(await readIssues({ "settings.json": text })).toEqual([
        { file: "settings.json", problem: "invalid_shape" },
      ]);
    });

    test("rejects a rule the agent would refuse, instead of dropping it", async () => {
      expect(
        await readIssues({
          "settings.json": JSON.stringify({
            permissions: { allow: ["Read"], deny: ["Bash(", 3] },
          }),
        }),
      ).toEqual([{ file: "settings.json", problem: "invalid_rule" }]);
    });

    test("rejects an instructions.md that is a symbolic link", async () => {
      expect(
        await readIssues({}, { links: { "instructions.md": "README.md" } }),
      ).toEqual([{ file: "instructions.md", problem: "symlink" }]);
    });

    test("rejects an instructions.md that is a submodule", async () => {
      expect(
        await readIssues(
          {},
          { gitlinks: { "instructions.md": "1".repeat(40) } },
        ),
      ).toEqual([{ file: "instructions.md", problem: "submodule" }]);
    });

    test("rejects a pr-template.md that is a symbolic link", async () => {
      expect(
        await readIssues({}, { links: { "pr-template.md": "README.md" } }),
      ).toEqual([{ file: "pr-template.md", problem: "symlink" }]);
    });

    test("accepts a pr-template.md that can be read", async () => {
      const { result } = await read({ "pr-template.md": "## Summary" });

      expect(result.ok).toBe(true);
    });

    test("rejects a skill folder that is a symbolic link", async () => {
      expect(
        await readIssues({}, { links: { "skills/lint": "../elsewhere" } }),
      ).toEqual([{ file: "skills/lint", problem: "symlink" }]);
    });

    test("rejects a skill folder that is a submodule", async () => {
      expect(
        await readIssues({}, { gitlinks: { "skills/lint": "1".repeat(40) } }),
      ).toEqual([{ file: "skills/lint", problem: "submodule" }]);
    });

    test("rejects a SKILL.md that is a symbolic link", async () => {
      expect(
        await readIssues(
          { "skills/lint/other.md": "x" },
          { links: { "skills/lint/SKILL.md": "other.md" } },
        ),
      ).toEqual([{ file: "skills/lint/SKILL.md", problem: "symlink" }]);
    });

    test("rejects a SKILL.md that is a submodule", async () => {
      expect(
        await readIssues(
          {},
          { gitlinks: { "skills/lint/SKILL.md": "1".repeat(40) } },
        ),
      ).toEqual([{ file: "skills/lint/SKILL.md", problem: "submodule" }]);
    });

    test("rejects a skill folder without a SKILL.md", async () => {
      expect(await readIssues({ "skills/lint/notes.md": "x" })).toEqual([
        { file: "skills/lint", problem: "missing_skill_file" },
      ]);
    });

    test("rejects a file that sits directly in skills/", async () => {
      expect(await readIssues({ "skills/README.md": "x" })).toEqual([
        { file: "skills/README.md", problem: "unexpected_entry" },
      ]);
    });

    test("rejects a file named skills", async () => {
      expect(await readIssues({ skills: "x" })).toEqual([
        { file: "skills", problem: "not_a_folder" },
      ]);
    });

    test("rejects a file named agents", async () => {
      expect(await readIssues({ agents: "x" })).toEqual([
        { file: "agents", problem: "not_a_folder" },
      ]);
    });

    test("rejects a symbolic link named skills", async () => {
      expect(await readIssues({}, { links: { skills: "elsewhere" } })).toEqual([
        { file: "skills", problem: "symlink" },
      ]);
    });

    test("rejects a submodule named agents", async () => {
      expect(
        await readIssues({}, { gitlinks: { agents: "1".repeat(40) } }),
      ).toEqual([{ file: "agents", problem: "submodule" }]);
    });

    test("rejects a symbolic link beside the SKILL.md of a skill", async () => {
      expect(
        await readIssues(
          { "skills/lint/SKILL.md": "x" },
          { links: { "skills/lint/helper.sh": "../../../outside" } },
        ),
      ).toEqual([{ file: "skills/lint/helper.sh", problem: "symlink" }]);
    });

    test("rejects a symbolic link deep inside a skill", async () => {
      expect(
        await readIssues(
          { "skills/lint/SKILL.md": "x", "skills/lint/lib/a.md": "y" },
          { links: { "skills/lint/lib/deep/link": "/etc/passwd" } },
        ),
      ).toEqual([{ file: "skills/lint/lib/deep/link", problem: "symlink" }]);
    });

    test("rejects a submodule inside a skill", async () => {
      expect(
        await readIssues(
          { "skills/lint/SKILL.md": "x" },
          { gitlinks: { "skills/lint/vendor": "1".repeat(40) } },
        ),
      ).toEqual([{ file: "skills/lint/vendor", problem: "submodule" }]);
    });

    test.each([
      ["Settings.json", "settings.json"],
      ["INSTRUCTIONS.md", "instructions.md"],
      ["MCP.json", "mcp.json"],
      ["Pr-Template.md", "pr-template.md"],
    ])("rejects %s, spelled differently from %s", async (name) => {
      expect(await readIssues({ [name]: "x" })).toEqual([
        { file: name, problem: "misspelled_name" },
      ]);
    });

    test("rejects a folder Skills/, spelled differently from skills/", async () => {
      expect(await readIssues({ "Skills/lint/SKILL.md": "x" })).toEqual([
        { file: "Skills", problem: "misspelled_name" },
      ]);
    });

    test("reports a misspelled folder once, not once per file", async () => {
      expect(
        await readIssues({ "Agents/a.md": "x", "Agents/b.md": "y" }),
      ).toEqual([{ file: "Agents", problem: "misspelled_name" }]);
    });

    test.each([
      ["permission", '{"permission":{"deny":["Bash"]}}'],
      ["Permissions", '{"Permissions":{"deny":["Bash"]}}'],
      ["PERMISSIONS", '{"PERMISSIONS":{"deny":["Bash"]}}'],
    ])(
      "rejects a settings.json key %s that stands in for permissions",
      async (key, text) => {
        expect(await readIssues({ "settings.json": text })).toEqual([
          { file: `settings.json:${key}`, problem: "misspelled_name" },
        ]);
      },
    );

    test.each([
      ["Deny", '{"permissions":{"Deny":["Bash"]}}'],
      ["ask", '{"permissions":{"ask":["Bash"]}}'],
      ["defaultMode", '{"permissions":{"deny":[],"defaultMode":"x"}}'],
    ])("rejects the key %s under permissions", async (key, text) => {
      expect(await readIssues({ "settings.json": text })).toEqual([
        { file: `settings.json:permissions.${key}`, problem: "invalid_shape" },
      ]);
    });

    test.each([
      ["mcpservers", '{"mcpservers":{}}'],
      ["MCPServers", '{"MCPServers":{}}'],
      ["mcpServer", '{"mcpServer":{}}'],
      ["mcp_servers", '{"mcp_servers":{}}'],
      ["mcp-servers", '{"mcp-servers":{}}'],
    ])(
      "rejects an mcp.json key %s that stands in for mcpServers",
      async (key, text) => {
        expect(await readIssues({ "mcp.json": text })).toEqual([
          { file: `mcp.json:${key}`, problem: "misspelled_name" },
        ]);
      },
    );

    test("reports every misspelled key, not only the first", async () => {
      expect(
        await readIssues({
          "settings.json": '{"permission":{},"Permissions":{}}',
        }),
      ).toEqual([
        { file: "settings.json:permission", problem: "misspelled_name" },
        { file: "settings.json:Permissions", problem: "misspelled_name" },
      ]);
    });

    test("rejects an agent that is a symbolic link", async () => {
      expect(
        await readIssues({}, { links: { "agents/reviewer.md": "../x.md" } }),
      ).toEqual([{ file: "agents/reviewer.md", problem: "symlink" }]);
    });

    test("rejects an agent that is a submodule", async () => {
      expect(
        await readIssues(
          {},
          { gitlinks: { "agents/reviewer.md": "1".repeat(40) } },
        ),
      ).toEqual([{ file: "agents/reviewer.md", problem: "submodule" }]);
    });

    test("rejects a file in agents/ that is not a Markdown file", async () => {
      expect(await readIssues({ "agents/reviewer.txt": "x" })).toEqual([
        { file: "agents/reviewer.txt", problem: "unexpected_entry" },
      ]);
    });

    test("reports a folder in agents/ once, not once per file", async () => {
      expect(
        await readIssues({
          "agents/team/a.md": "x",
          "agents/team/b.md": "y",
        }),
      ).toEqual([{ file: "agents/team", problem: "unexpected_entry" }]);
    });

    describe("with hooks", () => {
      const good = JSON.stringify({
        hooks: { Stop: [{ hooks: [{ type: "command", command: "./x.sh" }] }] },
      });

      test("rejects a hooks folder without a hooks.json", async () => {
        expect(await readIssues({ "hooks/guard.sh": "x" })).toEqual([
          { file: "hooks/hooks.json", problem: "missing_hooks_file" },
        ]);
      });

      test("rejects a hooks.json that is not JSON", async () => {
        expect(await readIssues({ "hooks/hooks.json": "{" })).toEqual([
          { file: "hooks/hooks.json", problem: "not_json" },
        ]);
      });

      test("rejects a hooks.json of the wrong shape, naming the place", async () => {
        const wrong = JSON.stringify({
          hooks: { Stop: [{ hooks: [{ type: "prompt" }] }] },
        });

        expect(await readIssues({ "hooks/hooks.json": wrong })).toEqual([
          {
            file: "hooks/hooks.json:hooks.Stop[0].hooks[0].type",
            problem: "invalid_shape",
          },
        ]);
      });

      test("rejects an event spelled in another case", async () => {
        const wrong = JSON.stringify({
          hooks: {
            pretooluse: [{ hooks: [{ type: "command", command: "./x.sh" }] }],
          },
        });

        expect(await readIssues({ "hooks/hooks.json": wrong })).toEqual([
          {
            file: "hooks/hooks.json:hooks.pretooluse",
            problem: "misspelled_name",
          },
        ]);
      });

      test("rejects a hooks.json that is a symbolic link", async () => {
        expect(
          await readIssues(
            { "hooks/real.json": good },
            { links: { "hooks/hooks.json": "real.json" } },
          ),
        ).toEqual([{ file: "hooks/hooks.json", problem: "symlink" }]);
      });

      test("rejects a symbolic link beside the hooks.json", async () => {
        expect(
          await readIssues(
            { "hooks/hooks.json": good },
            { links: { "hooks/guard.sh": "/usr/bin/true" } },
          ),
        ).toEqual([{ file: "hooks/guard.sh", problem: "symlink" }]);
      });

      test("rejects a symbolic link deep inside the hooks folder", async () => {
        expect(
          await readIssues(
            { "hooks/hooks.json": good },
            { links: { "hooks/lib/deep/run.sh": "../x" } },
          ),
        ).toEqual([{ file: "hooks/lib/deep/run.sh", problem: "symlink" }]);
      });

      test("rejects a submodule inside the hooks folder", async () => {
        expect(
          await readIssues(
            { "hooks/hooks.json": good },
            { gitlinks: { "hooks/vendor": "a".repeat(40) } },
          ),
        ).toEqual([{ file: "hooks/vendor", problem: "submodule" }]);
      });

      test.each([
        ["hooks/.gitattributes"],
        ["hooks/lib/deep/.gitattributes"],
        ["hooks/.GitAttributes"],
      ])(
        "rejects %s, which can change the files of the export",
        async (path) => {
          expect(
            await readIssues({
              "hooks/hooks.json": good,
              [path]: "*.sh export-ignore\n",
            }),
          ).toEqual([{ file: path, problem: "unexpected_entry" }]);
        },
      );

      test("accepts a .gitattributes outside the hooks folder", async () => {
        const { stage } = await readStage({
          "hooks/hooks.json": good,
          ".gitattributes": "* text=auto\n",
        });

        expect(stage.hooks).toBe(true);
      });

      describe("with a hook command that calls a script", () => {
        function withCommand(command: string) {
          return JSON.stringify({
            hooks: {
              PreToolUse: [{ hooks: [{ type: "command", command }] }],
            },
          });
        }
        const LOCATION =
          "hooks/hooks.json:hooks.PreToolUse[0].hooks[0].command";

        test("rejects a script that is not in the tree", async () => {
          expect(
            await readIssues({
              "hooks/hooks.json": withCommand(
                '"${CLAUDE_PLUGIN_ROOT}/hooks/gone.sh"',
              ),
            }),
          ).toEqual([{ file: LOCATION, problem: "missing_hook_script" }]);
        });

        test("rejects a script that climbs out of hooks", async () => {
          expect(
            await readIssues({
              "run.sh": "echo",
              "hooks/hooks.json": withCommand(
                '"${CLAUDE_PLUGIN_ROOT}/hooks/../run.sh"',
              ),
            }),
          ).toEqual([{ file: LOCATION, problem: "missing_hook_script" }]);
        });

        test("rejects a command that uses the plugin root in a form that cannot be checked", async () => {
          expect(
            await readIssues({
              "hooks/guard.sh": "exit 2",
              "hooks/hooks.json": withCommand(
                'cd "${CLAUDE_PLUGIN_ROOT}" && ./hooks/guard.sh',
              ),
            }),
          ).toEqual([{ file: LOCATION, problem: "missing_hook_script" }]);
        });

        test("rejects a folder in place of a script", async () => {
          expect(
            await readIssues({
              "hooks/lib/run.sh": "echo",
              "hooks/hooks.json": withCommand(
                '"${CLAUDE_PLUGIN_ROOT}/hooks/lib"',
              ),
            }),
          ).toEqual([{ file: LOCATION, problem: "missing_hook_script" }]);
        });

        test("accepts a script without the executable bit when it is called through sh", async () => {
          const { stage } = await readStage({
            "hooks/lib/run.sh": "echo",
            "hooks/hooks.json": withCommand(
              'sh "${CLAUDE_PLUGIN_ROOT}/hooks/lib/run.sh"',
            ),
          });

          expect(stage.hooks).toBe(true);
        });

        test("does not check the scripts when the shape is already wrong", async () => {
          expect(
            await readIssues({
              "hooks/hooks.json": JSON.stringify({
                hooks: {
                  Stop: [
                    {
                      hooks: [
                        {
                          type: "command",
                          command: '"${CLAUDE_PLUGIN_ROOT}/hooks/gone.sh"',
                          async: true,
                        },
                      ],
                    },
                  ],
                },
              }),
            }),
          ).toEqual([
            {
              file: "hooks/hooks.json:hooks.Stop[0].hooks[0].async",
              problem: "invalid_shape",
            },
          ]);
        });
      });

      test("rejects a file named hooks", async () => {
        expect(await readIssues({ hooks: "x" })).toEqual([
          { file: "hooks", problem: "not_a_folder" },
        ]);
      });

      test("rejects a symbolic link named hooks", async () => {
        expect(
          await readIssues(
            { "elsewhere/hooks.json": good },
            { links: { hooks: "elsewhere" } },
          ),
        ).toEqual([{ file: "hooks", problem: "symlink" }]);
      });

      test("rejects a submodule named hooks", async () => {
        expect(
          await readIssues({}, { gitlinks: { hooks: "a".repeat(40) } }),
        ).toEqual([{ file: "hooks", problem: "submodule" }]);
      });

      test("rejects a folder Hooks/, spelled differently from hooks/", async () => {
        expect(await readIssues({ "Hooks/hooks.json": good })).toEqual([
          { file: "Hooks", problem: "misspelled_name" },
        ]);
      });

      test("rejects a Hooks.json spelled differently from hooks.json", async () => {
        expect(await readIssues({ "hooks/Hooks.json": good })).toEqual([
          { file: "hooks/Hooks.json", problem: "misspelled_name" },
          { file: "hooks/hooks.json", problem: "missing_hooks_file" },
        ]);
      });

      test("rejects a hooks.json whose content cannot be read", async () => {
        const sha = await commitToClone(
          { "hooks/hooks.json": good },
          { fullName: FULL_NAME },
        );
        const failing: GitWorkspace = {
          ...git,
          readFile: async () => undefined,
        };

        expect(
          await readProductStage(failing, FULL_NAME, sha, FACTORY_PORTS),
        ).toEqual({
          ok: false,
          issues: [{ file: "hooks/hooks.json", problem: "unreadable" }],
        });
      });

      test("reports the hooks in the order of the parts, after settings.json", async () => {
        expect(
          await readIssues({
            "settings.json": "{",
            "hooks/hooks.json": "{",
            "pr-template.md": "x",
          }),
        ).toEqual([
          { file: "settings.json", problem: "not_json" },
          { file: "hooks/hooks.json", problem: "not_json" },
        ]);
      });
    });

    test("reports every broken file, in the order of the parts", async () => {
      expect(
        await readIssues({
          "mcp.json": "{",
          "settings.json": "{",
          "skills/lint/notes.md": "x",
        }),
      ).toEqual([
        { file: "skills/lint", problem: "missing_skill_file" },
        { file: "mcp.json", problem: "not_json" },
        { file: "settings.json", problem: "not_json" },
      ]);
    });
  });

  describe("a file that is in the tree but cannot be read", () => {
    test("rejects it as unreadable", async () => {
      const sha = await commitToClone(
        { "instructions.md": "rules" },
        { fullName: FULL_NAME },
      );
      const failing: GitWorkspace = {
        ...git,
        readFile: async () => undefined,
      };

      const result = await readProductStage(
        failing,
        FULL_NAME,
        sha,
        FACTORY_PORTS,
      );

      expect(result).toEqual({
        ok: false,
        issues: [{ file: "instructions.md", problem: "unreadable" }],
      });
    });

    test("rejects an agent whose content cannot be read", async () => {
      const sha = await commitToClone(
        { "agents/reviewer.md": "review" },
        { fullName: FULL_NAME },
      );
      const failing: GitWorkspace = {
        ...git,
        readFile: async () => undefined,
      };

      const result = await readProductStage(
        failing,
        FULL_NAME,
        sha,
        FACTORY_PORTS,
      );

      expect(result).toEqual({
        ok: false,
        issues: [{ file: "agents/reviewer.md", problem: "unreadable" }],
      });
    });

    test("rejects a SKILL.md whose content cannot be read", async () => {
      const sha = await commitToClone(
        { "skills/lint/SKILL.md": "lint" },
        { fullName: FULL_NAME },
      );
      const failing: GitWorkspace = {
        ...git,
        readFile: async () => undefined,
      };

      const result = await readProductStage(
        failing,
        FULL_NAME,
        sha,
        FACTORY_PORTS,
      );

      expect(result).toEqual({
        ok: false,
        issues: [{ file: "skills/lint/SKILL.md", problem: "unreadable" }],
      });
    });
  });
});
