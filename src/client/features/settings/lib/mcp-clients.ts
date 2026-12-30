import { code, plain, type TextPart } from "@/client/lib/text-parts";
import { APP_NAME } from "@/shared/app-name";

// MCP の入口に付ける名前。docs/reference/mcp.md の登録の例と揃える。
const SERVER_NAME = APP_NAME;

/** 登録の形を出すエージェント。設定の画面の選択欄に、この順で並べる。 */
export const MCP_CLIENT_IDS = [
  "claude-code",
  "codex",
  "cursor",
  "github-copilot",
  "gemini-cli",
  "opencode",
  "cline",
] as const;

export type McpClientId = (typeof MCP_CLIENT_IDS)[number];

/** 選んでいないときのエージェント。 */
export const DEFAULT_MCP_CLIENT: McpClientId = "claude-code";

/** 1つのエージェントの、登録の形。`where` は `code` の置き場の一文、`replace` は登録し直すときの一文。 */
export type McpClientEntry = {
  readonly id: McpClientId;
  readonly label: string;
  readonly where: readonly TextPart[];
  readonly replace: readonly TextPart[];
  readonly code: string;
};

/** 画面に見せる形で、アクセスキーの代わりに置く文字。 */
export const MASKED_ACCESS_KEY = "••••••••";

/** このブラウザに鍵がないとき(鍵を求めない見本の画面)に、写す形に置く文字。 */
export const MISSING_ACCESS_KEY = "YOUR_ACCESS_KEY";

/**
 * 画面を開いている origin から、MCP の入口の URL を作る。
 *
 * ポートは `bun start` と `bun dev` で違うので、画面と同じ origin を使う。
 * サーバーは 127.0.0.1 だけで待ち受けるので、`localhost` は 127.0.0.1 に替える。
 * `localhost` が IPv6 の `::1` に解決されると、つながらないクライアントがあるため。
 *
 * @param origin 画面の origin(`window.location.origin`)。
 * @returns `/mcp` までの URL。
 */
export function mcpEndpoint(origin: string): string {
  const url = new URL("/mcp", origin);
  if (url.hostname === "localhost") url.hostname = "127.0.0.1";
  return url.toString();
}

/**
 * 保存した値を、エージェントに解釈する。
 *
 * @param saved 保存した文字列。なければ null。
 * @returns 一覧にあるエージェント。なければ、一覧から外れた値なら、`DEFAULT_MCP_CLIENT`。
 */
export function parseMcpClientId(saved: string | null): McpClientId {
  return MCP_CLIENT_IDS.find((id) => id === saved) ?? DEFAULT_MCP_CLIENT;
}

const RUN_IN_TERMINAL: readonly TextPart[] = [
  plain("ターミナルで実行します。"),
];

/** 設定のファイルへ書く形の、置き場の一文。ファイルがあるときは、`key` の中身に足す。 */
function writeToFile(path: string, key: string): readonly TextPart[] {
  return [
    code(path),
    plain(" に書きます。ファイルがあるときは"),
    code(key),
    plain(" の中身に追加します。"),
  ];
}

/** 同じ名前の登録を足せないコマンドは、先に消す。 */
function removeFirst(command: string): readonly TextPart[] {
  return [
    plain("登録済みなら、先に "),
    code(command),
    plain(" を実行します。"),
  ];
}

const REPLACE_ENTRY: readonly TextPart[] = [
  plain("登録済みなら、"),
  code(SERVER_NAME),
  plain(" の項目を置き換えます。"),
];

// 各エージェントの形は、公式の文書で確かめた書き方をそのまま使う。
// 並べ方と、入れない相手(Windsurf、Antigravity CLI、Claude Desktop、VS Code 自身の形式)は、docs/ui/settings.md にある。
const BUILDERS: Readonly<
  Record<
    McpClientId,
    (url: string, authorization: string) => Omit<McpClientEntry, "id">
  >
> = {
  "claude-code": (url, authorization) => ({
    label: "Claude Code",
    where: RUN_IN_TERMINAL,
    replace: removeFirst(`claude mcp remove ${SERVER_NAME} --scope user`),
    code: `claude mcp add --transport http --scope user ${SERVER_NAME} ${url} --header "Authorization: ${authorization}"`,
  }),
  codex: (url, authorization) => ({
    label: "Codex",
    where: [
      code("~/.codex/config.toml"),
      plain(" に追加します。ファイルがなければ作ります。"),
    ],
    replace: REPLACE_ENTRY,
    code: [
      `[mcp_servers.${SERVER_NAME}]`,
      `url = ${JSON.stringify(url)}`,
      `http_headers = { "Authorization" = ${JSON.stringify(authorization)} }`,
    ].join("\n"),
  }),
  cursor: (url, authorization) => ({
    label: "Cursor",
    where: writeToFile("~/.cursor/mcp.json", "mcpServers"),
    replace: REPLACE_ENTRY,
    code: JSON.stringify(
      {
        mcpServers: {
          [SERVER_NAME]: { url, headers: { Authorization: authorization } },
        },
      },
      null,
      2,
    ),
  }),
  "github-copilot": (url, authorization) => ({
    label: "GitHub Copilot",
    where: [
      plain(
        "ターミナルで実行します。VS Code の Copilot もこの設定を読みます。",
      ),
    ],
    replace: removeFirst(`copilot mcp remove ${SERVER_NAME}`),
    code: `copilot mcp add --transport http --header "Authorization: ${authorization}" ${SERVER_NAME} ${url}`,
  }),
  "gemini-cli": (url, authorization) => ({
    label: "Gemini CLI",
    where: writeToFile("~/.gemini/settings.json", "mcpServers"),
    replace: REPLACE_ENTRY,
    // 値のキーは `url` ではなく `httpUrl`。
    code: JSON.stringify(
      {
        mcpServers: {
          [SERVER_NAME]: {
            httpUrl: url,
            headers: { Authorization: authorization },
          },
        },
      },
      null,
      2,
    ),
  }),
  opencode: (url, authorization) => ({
    label: "opencode",
    where: writeToFile("~/.config/opencode/opencode.json", "mcp"),
    replace: REPLACE_ENTRY,
    code: JSON.stringify(
      {
        mcp: {
          servers: {
            [SERVER_NAME]: {
              type: "remote",
              url,
              oauth: false,
              headers: { Authorization: authorization },
            },
          },
        },
      },
      null,
      2,
    ),
  }),
  cline: (url, authorization) => ({
    label: "Cline",
    where: RUN_IN_TERMINAL,
    replace: removeFirst(`cline mcp remove ${SERVER_NAME}`),
    code: `cline mcp add ${SERVER_NAME} ${url} --transport http --header "Authorization: ${authorization}" --yes`,
  }),
};

/**
 * 1つのエージェントの、登録の形を作る。
 *
 * @param url MCP の入口の URL(`mcpEndpoint`)。
 * @param id エージェント。
 * @param accessKey 形に入れるアクセスキー。見せる形には `MASKED_ACCESS_KEY` を渡す。
 */
export function mcpClientEntry(
  url: string,
  id: McpClientId,
  accessKey: string,
): McpClientEntry {
  return { id, ...BUILDERS[id](url, `Bearer ${accessKey}`) };
}

/**
 * すべてのエージェントの、登録の形を作る。
 *
 * @param url MCP の入口の URL(`mcpEndpoint`)。
 * @param accessKey 形に入れるアクセスキー。
 * @returns `MCP_CLIENT_IDS` の順に並べた形。
 */
export function mcpClientEntries(
  url: string,
  accessKey: string,
): readonly McpClientEntry[] {
  return MCP_CLIENT_IDS.map((id) => mcpClientEntry(url, id, accessKey));
}
