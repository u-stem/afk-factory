/**
 * エージェントに渡す、GitHub を読む MCP サーバーの名前。
 *
 * エージェントからは、道具が `mcp__afk-github__<道具の名前>` として見える。
 * 本体が予約し、プロダクトの拡張とリポジトリの拡張は、同じ名前のサーバーを持てない。
 */
export const AGENT_GITHUB_SERVER_NAME = "afk-github";

/** GitHub を読む MCP の入口のパス。利用者の別の Claude が使う入口(`/mcp`)とは別にする。 */
export const AGENT_GITHUB_PATH = "/agent-mcp";

/**
 * GitHub を読む MCP サーバーが持つ道具の名前の一覧。
 *
 * エージェントからは `mcp__afk-github__<道具の名前>` として見える(`agentGithubToolName`)。
 * 読んだ場所の確かめが、この名前の呼び出しを、ファイルを読まない道具として受け入れる。一覧にない名前の呼び出しは、確かめられないものとして数える。
 */
export const AGENT_GITHUB_TOOLS = [
  "list_pull_requests",
  "get_pull_request",
  "get_pull_request_diff",
  "list_issues",
  "get_issue",
] as const;

/**
 * 書いた文を、エージェントに渡してよいとみなす、GitHub の立場(`authorAssociation`)の一覧。
 *
 * リポジトリに書き込める人の立場である。ほかの立場の人は、公開のリポジトリで、だれでもなれる(`CONTRIBUTOR`、`NONE` など)。
 * `MEMBER` は、リポジトリを持つ Organization の一員で、このリポジトリへの書き込みの権限があるとは限らない。許す範囲として受け入れる。
 * この一覧にない値は、GitHub が足した新しい値も含めて、渡さない。
 */
const TRUSTED_ASSOCIATIONS: readonly string[] = [
  "OWNER",
  "MEMBER",
  "COLLABORATOR",
];

// `gh` が、ボットのログイン名の前に付ける印。
const BOT_LOGIN_PREFIX = "app/";

/**
 * 立場が、書いた文を渡してよいものかを答える。
 *
 * @param association GitHub の `authorAssociation`。読めなかったときは null。
 * @returns `TRUSTED_ASSOCIATIONS` にあれば true。null と知らない値は false。
 */
export function isTrustedAssociation(association: string | null): boolean {
  return association !== null && TRUSTED_ASSOCIATIONS.includes(association);
}

/**
 * 書いた人の文を、エージェントに渡してよいかを答える。
 *
 * 渡してよいのは、ログインしているユーザーと、書き込める立場(`isTrustedAssociation`)の人である。
 * ユーザーかは、ログイン名で見分ける。大文字と小文字は区別しない。ログイン名は、GitHub で重複しない。
 * 書いた人が消えたなら、渡さない。ボットも、立場によらず渡さない。
 * ボットは、`gh` が `app/` を付けたログイン名で返す。人のログイン名は、`/` を含まない。
 * コメントとレビューの書いた人は、ボットでも `app/` が付かない。立場が、`CONTRIBUTOR` や `NONE` で返ることに頼る。
 *
 * @param post `author` は書いた人のログイン名で、アカウントが消えていれば null。`authorAssociation` はその人の立場。
 * @param viewerLogin ログインしているユーザーのログイン名。
 */
export function isTrustedAuthor(
  post: {
    readonly author: string | null;
    readonly authorAssociation: string | null;
  },
  viewerLogin: string,
): boolean {
  if (post.author === null || post.author.startsWith(BOT_LOGIN_PREFIX)) {
    return false;
  }
  if (post.author.toLowerCase() === viewerLogin.toLowerCase()) return true;
  return isTrustedAssociation(post.authorAssociation);
}

/**
 * GitHub を読む道具の、エージェントから見える名前を返す。
 *
 * @param tool `AGENT_GITHUB_TOOLS` の名前。
 */
export function agentGithubToolName(
  tool: (typeof AGENT_GITHUB_TOOLS)[number],
): string {
  return `mcp__${AGENT_GITHUB_SERVER_NAME}__${tool}`;
}
