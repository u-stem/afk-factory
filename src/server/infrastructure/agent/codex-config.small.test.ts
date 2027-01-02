import { describe, expect, test } from "bun:test";

import { z } from "zod";

import {
  type CodexAccess,
  codexConfigText,
  type CodexLaunchConfig,
} from "@/server/infrastructure/agent/codex-config";

const CONFIG: CodexLaunchConfig = {
  model: "gpt-6.2-sol",
  budgetUsd: 1,
  instructions: 'Say "hi"\n',
  access: {
    kind: "read",
    readable: ["/runs/r1/worktree"],
    denied: ["/home/me"],
  },
  mcpServers: {},
};
const WORK: CodexAccess = {
  kind: "work",
  files: new Map([
    ["/home/me/.ssh", "deny"],
    ["/runs/r1/worktree", "write"],
  ]),
  env: { HOME: "/runs/r1/home", GIT_TERMINAL_PROMPT: "0" },
  signature: "Co-Authored-By: Probe",
  skills: [],
};

const read = (config: Partial<CodexLaunchConfig> = {}): unknown =>
  Bun.TOML.parse(codexConfigText({ ...CONFIG, ...config }));
const instructionsOf = (access: CodexAccess): string =>
  z.object({ developer_instructions: z.string() }).parse(read({ access }))
    .developer_instructions;

describe("codexConfigText", () => {
  test("lets codex read only what the launch names", () => {
    expect(read()).toHaveProperty(["permissions", "afk", "filesystem"], {
      ":root": "deny",
      ":minimal": "read",
      ":slash_tmp": "deny",
      "/private/var/tmp": "deny",
      "/home/me": "deny",
      "/runs/r1/worktree": "read",
    });
  });

  test("writes a folder once when it is given twice", () => {
    expect(
      read({
        access: {
          kind: "read",
          denied: ["/home/me", "/data", "/data"],
          readable: ["/runs/r1/worktree", "/data/patch", "/data/patch"],
        },
      }),
    ).toHaveProperty(["permissions", "afk", "filesystem"], {
      ":root": "deny",
      ":minimal": "read",
      ":slash_tmp": "deny",
      "/private/var/tmp": "deny",
      "/home/me": "deny",
      "/data": "deny",
      "/runs/r1/worktree": "read",
      "/data/patch": "read",
    });
  });

  test("closes the network of the commands", () => {
    expect(read()).toHaveProperty(["permissions", "afk", "network"], {
      enabled: false,
    });
  });

  test("does not let codex search the Web", () => {
    expect(read()).toMatchObject({ web_search: "disabled" });
  });

  describe("for a launch that works", () => {
    test("lets codex search the Web without opening a page itself", () => {
      expect(read({ access: WORK })).toMatchObject({ web_search: "cached" });
    });

    test("lets codex write only what the launch names", () => {
      expect(read({ access: WORK })).toHaveProperty(
        ["permissions", "afk", "filesystem"],
        {
          ":root": "read",
          ":minimal": "read",
          ":slash_tmp": "write",
          "/private/var/tmp": "deny",
          "/home/me/.ssh": "deny",
          "/runs/r1/worktree": "write",
        },
      );
    });

    test("opens the network of the commands, and lets them listen on this Mac", () => {
      expect(read({ access: WORK })).toMatchObject({
        features: { network_proxy: true },
        permissions: {
          afk: {
            network: {
              enabled: true,
              allow_local_binding: true,
              domains: { "*": "allow" },
              // 外のプログラムのソケットがある場所は、名指ししない。
              unix_sockets: { "/runs/r1/worktree": "allow" },
            },
          },
        },
      });
    });

    test("hands the environment to the commands", () => {
      expect(read({ access: WORK })).toHaveProperty(
        ["shell_environment_policy", "set"],
        { HOME: "/runs/r1/home", GIT_TERMINAL_PROMPT: "0" },
      );
    });

    test("tells how to edit a file instead of that it can only read", () => {
      const text = instructionsOf(WORK);

      expect([
        text.includes("`apply_patch`"),
        text.includes("git は使えません"),
      ]).toEqual([true, false]);
    });

    test("ends the instructions with the signature of the commits", () => {
      expect(instructionsOf(WORK)).toEndWith(
        "ほかの署名は、書かないでください。\n\nCo-Authored-By: Probe\n",
      );
    });

    test("lists the skills at the end, with the place of each", () => {
      const skills = [
        { name: "deploy", description: "Deploys it.", path: "/ext/SKILL.md" },
      ];

      expect(instructionsOf({ ...WORK, skills })).toEndWith(
        "\n- `afk:deploy`（`/ext/SKILL.md`）: Deploys it.\n",
      );
    });

    test("does not speak of skills when there is none", () => {
      expect(instructionsOf(WORK)).not.toContain("# skill");
    });

    test("does not speak of a signature when there is none", () => {
      expect(instructionsOf({ ...WORK, signature: "" })).not.toContain("署名");
    });
  });

  test("selects the permissions", () => {
    expect(read()).toHaveProperty("default_permissions", "afk");
  });

  test("keeps the instructions as they are before the note on the tools", () => {
    expect(read()).toHaveProperty(
      "developer_instructions",
      expect.stringMatching(/^Say "hi"\n\n# ツールの読み替え\n/),
    );
  });

  test("escapes a character that TOML does not take as it is", () => {
    expect(codexConfigText({ ...CONFIG, instructions: "a\u007fb" })).toContain(
      "a\\u007fb",
    );
  });

  test("gives the budget in tokens", () => {
    expect(read()).toHaveProperty(["features", "rollout_budget"], {
      enabled: true,
      limit_tokens: 500_000,
      reminder_at_remaining_tokens: [50_000],
      sampling_token_weight: 5,
    });
  });

  test("keeps the reminder below the smallest limit", () => {
    expect(read({ budgetUsd: 0 })).toHaveProperty(
      ["features", "rollout_budget", "reminder_at_remaining_tokens"],
      [1],
    );
  });

  test("connects an MCP server without writing its token", () => {
    expect(
      read({ mcpServers: { "afk-github": "http://127.0.0.1:1/agent-mcp" } }),
    ).toHaveProperty(["mcp_servers", "afk-github"], {
      url: "http://127.0.0.1:1/agent-mcp",
      bearer_token_env_var: "AFK_MCP_TOKEN",
      default_tools_approval_mode: "approve",
      required: true,
    });
  });
});
