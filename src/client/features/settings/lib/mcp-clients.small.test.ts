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
const KEY = "test-key";

const entryOf = (id: McpClientId) => mcpClientEntry(ENDPOINT, id, KEY);
const entries = (url = ENDPOINT) => mcpClientEntries(url, KEY);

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
    expect(entries().map((entry) => entry.id)).toEqual([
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
    expect(entries().map((entry) => entry.label)).toEqual([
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
    expect(entries().map((entry) => entry.id)).toEqual([...MCP_CLIENT_IDS]);
  });

  test.each<[McpClientId, string]>([
    [
      "claude-code",
      'claude mcp add --transport http --scope user afk-factory http://127.0.0.1:23500/mcp --header "Authorization: Bearer test-key"',
    ],
    [
      "codex",
      [
        "[mcp_servers.afk-factory]",
        'url = "http://127.0.0.1:23500/mcp"',
        'http_headers = { "Authorization" = "Bearer test-key" }',
      ].join("\n"),
    ],
    [
      "cursor",
      [
        "{",
        '  "mcpServers": {',
        '    "afk-factory": {',
        '      "url": "http://127.0.0.1:23500/mcp",',
        '      "headers": {',
        '        "Authorization": "Bearer test-key"',
        "      }",
        "    }",
        "  }",
        "}",
      ].join("\n"),
    ],
    [
      "github-copilot",
      'copilot mcp add --transport http --header "Authorization: Bearer test-key" afk-factory http://127.0.0.1:23500/mcp',
    ],
    [
      "gemini-cli",
      [
        "{",
        '  "mcpServers": {',
        '    "afk-factory": {',
        '      "httpUrl": "http://127.0.0.1:23500/mcp",',
        '      "headers": {',
        '        "Authorization": "Bearer test-key"',
        "      }",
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
        '        "oauth": false,',
        '        "headers": {',
        '          "Authorization": "Bearer test-key"',
        "        }",
        "      }",
        "    }",
        "  }",
        "}",
      ].join("\n"),
    ],
    [
      "cline",
      'cline mcp add afk-factory http://127.0.0.1:23500/mcp --transport http --header "Authorization: Bearer test-key" --yes',
    ],
  ])("writes the snippet for %s", (id, expected) => {
    expect(entryOf(id).code).toBe(expected);
  });

  test("puts the given ENDPOINT into every snippet", () => {
    const other = "http://127.0.0.1:23502/mcp";

    expect(entries(other).every((entry) => entry.code.includes(other))).toBe(
      true,
    );
  });

  test.each<[McpClientId, string]>([
    ["claude-code", "ターミナルで実行します。"],
    [
      "codex",
      "~/.codex/config.toml に追加します。ファイルがなければ作ります。",
    ],
    [
      "cursor",
      "~/.cursor/mcp.json に書きます。ファイルがあるときはmcpServers の中身に追加します。",
    ],
    [
      "github-copilot",
      "ターミナルで実行します。VS Code の Copilot もこの設定を読みます。",
    ],
    [
      "gemini-cli",
      "~/.gemini/settings.json に書きます。ファイルがあるときはmcpServers の中身に追加します。",
    ],
    [
      "opencode",
      "~/.config/opencode/opencode.json に書きます。ファイルがあるときはmcp の中身に追加します。",
    ],
    ["cline", "ターミナルで実行します。"],
  ])("tells where to put the snippet for %s", (id, expected) => {
    const entry = entryOf(id);

    expect(entry.where.map((part) => part.text).join("")).toBe(expected);
  });

  test.each<[McpClientId, string]>([
    [
      "claude-code",
      "登録済みなら、先に claude mcp remove afk-factory --scope user を実行します。",
    ],
    ["codex", "登録済みなら、afk-factory の項目を置き換えます。"],
    ["cursor", "登録済みなら、afk-factory の項目を置き換えます。"],
    [
      "github-copilot",
      "登録済みなら、先に copilot mcp remove afk-factory を実行します。",
    ],
    ["gemini-cli", "登録済みなら、afk-factory の項目を置き換えます。"],
    ["opencode", "登録済みなら、afk-factory の項目を置き換えます。"],
    ["cline", "登録済みなら、先に cline mcp remove afk-factory を実行します。"],
  ])("tells how to replace a registration of %s", (id, expected) => {
    const { replace } = entryOf(id);

    expect(replace.map((part) => part.text).join("")).toBe(expected);
  });

  test("shows file paths and keys in the code font", () => {
    const entry = entryOf("cursor");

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
