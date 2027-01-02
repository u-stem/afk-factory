import { describe, expect, test } from "bun:test";

import {
  codexConfigText,
  type CodexLaunchConfig,
} from "@/server/infrastructure/agent/codex-config";

const CONFIG: CodexLaunchConfig = {
  model: "gpt-6.2-sol",
  budgetUsd: 1,
  instructions: 'Say "hi"\n',
  readable: ["/runs/r1/worktree"],
  denied: ["/home/me"],
  mcpServers: {},
};

const read = (config: Partial<CodexLaunchConfig> = {}): unknown =>
  Bun.TOML.parse(codexConfigText({ ...CONFIG, ...config }));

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
        denied: ["/home/me", "/data", "/data"],
        readable: ["/runs/r1/worktree", "/data/patch", "/data/patch"],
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
