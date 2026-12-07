import { describe, expect, test } from "bun:test";

import {
  DEFAULT_MCP_CLIENT,
  MCP_CLIENT_IDS,
  mcpClientEntries,
  mcpClientEntry,
  type McpClientId,
  mcpEndpoint,
  parseMcpClientId,
} from "@/client/features/settings/lib/mcp-clients";

const ENDPOINT = "http://127.0.0.1:23500/mcp";

describe("mcpEndpoint", () => {
  test.each([
    ["an IP address origin", "http://127.0.0.1:23500", ENDPOINT],
    [
      "a dev server port",
      "http://127.0.0.1:23502",
      "http://127.0.0.1:23502/mcp",
    ],
    // サーバーは 127.0.0.1 だけで待ち受ける。localhost は IPv6 に解決され、つながらないクライアントがある。
    ["localhost", "http://localhost:23500", ENDPOINT],
    ["another host", "http://mac.local:23500", "http://mac.local:23500/mcp"],
  ])(
    "builds the endpoint from the page origin (%s)",
    (_case, origin, expected) => {
      expect(mcpEndpoint(origin)).toBe(expected);
    },
  );
});

describe("mcpClientEntries", () => {
  test("lists the agents in the documented order", () => {
    expect(mcpClientEntries(ENDPOINT).map((entry) => entry.id)).toEqual([
      "claude-code",
      "codex",
      "cursor",
      "github-copilot",
      "gemini-cli",
      "opencode",
      "cline",
    ]);
  });

  test("labels each agent", () => {
    expect(mcpClientEntries(ENDPOINT).map((entry) => entry.label)).toEqual([
      "Claude Code",
      "Codex",
      "Cursor",
      "GitHub Copilot",
      "Gemini CLI",
      "opencode",
      "Cline",
    ]);
  });

  test("lists the same agents as the ids", () => {
    expect(mcpClientEntries(ENDPOINT).map((entry) => entry.id)).toEqual([
      ...MCP_CLIENT_IDS,
    ]);
  });

  test.each<[McpClientId, string]>([
    [
      "claude-code",
      "claude mcp add --transport http --scope user afk-factory http://127.0.0.1:23500/mcp",
    ],
    ["codex", '[mcp_servers.afk-factory]\nurl = "http://127.0.0.1:23500/mcp"'],
    [
      "cursor",
      [
        "{",
        '  "mcpServers": {',
        '    "afk-factory": {',
        '      "url": "http://127.0.0.1:23500/mcp"',
        "    }",
        "  }",
        "}",
      ].join("\n"),
    ],
    [
      "github-copilot",
      "copilot mcp add --transport http afk-factory http://127.0.0.1:23500/mcp",
    ],
    [
      "gemini-cli",
      [
        "{",
        '  "mcpServers": {',
        '    "afk-factory": {',
        '      "httpUrl": "http://127.0.0.1:23500/mcp"',
        "    }",
        "  }",
        "}",
      ].join("\n"),
    ],
    [
      "opencode",
      [
        "{",
        '  "mcp": {',
        '    "servers": {',
        '      "afk-factory": {',
        '        "type": "remote",',
        '        "url": "http://127.0.0.1:23500/mcp",',
        '        "oauth": false',
        "      }",
        "    }",
        "  }",
        "}",
      ].join("\n"),
    ],
    [
      "cline",
      "cline mcp add afk-factory http://127.0.0.1:23500/mcp --transport http --yes",
    ],
  ])("writes the snippet for %s", (id, expected) => {
    expect(mcpClientEntry(ENDPOINT, id).code).toBe(expected);
  });

  test("puts the given ENDPOINT into every snippet", () => {
    const other = "http://127.0.0.1:23502/mcp";

    expect(
      mcpClientEntries(other).every((entry) => entry.code.includes(other)),
    ).toBe(true);
  });

  test.each<[McpClientId, string]>([
    ["claude-code", "ターミナルで実行します。"],
    [
      "codex",
      "~/.codex/config.toml に足します。ファイルがなければ、作ります。",
    ],
    [
      "cursor",
      "~/.cursor/mcp.json に書きます。ファイルがあるときは、mcpServers の中身に足します。",
    ],
    [
      "github-copilot",
      "ターミナルで実行します。VS Code の Copilot も、この設定を読みます。",
    ],
    [
      "gemini-cli",
      "~/.gemini/settings.json に書きます。ファイルがあるときは、mcpServers の中身に足します。",
    ],
    [
      "opencode",
      "~/.config/opencode/opencode.json に書きます。ファイルがあるときは、mcp の中身に足します。",
    ],
    ["cline", "ターミナルで実行します。"],
  ])("tells where to put the snippet for %s", (id, expected) => {
    const entry = mcpClientEntry(ENDPOINT, id);

    expect(entry.where.map((part) => part.text).join("")).toBe(expected);
  });

  test("shows file paths and keys in the code font", () => {
    const entry = mcpClientEntry(ENDPOINT, "cursor");

    expect(
      entry.where.filter((part) => part.code).map((part) => part.text),
    ).toEqual(["~/.cursor/mcp.json", "mcpServers"]);
  });
});

describe("parseMcpClientId", () => {
  test.each(MCP_CLIENT_IDS)("accepts a saved %s", (id) => {
    expect(parseMcpClientId(id)).toBe(id);
  });

  test.each([
    ["nothing saved", null],
    ["an agent that is not listed", "windsurf"],
    ["an empty string", ""],
  ])("falls back to the default (%s)", (_case, saved) => {
    expect(parseMcpClientId(saved)).toBe(DEFAULT_MCP_CLIENT);
  });
});
