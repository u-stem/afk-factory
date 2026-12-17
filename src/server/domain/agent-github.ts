import { isOneOf } from "@/server/domain/is-one-of";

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
 * GitHub が、リポジトリの持ち主、メンバー、協力者と記す人の立場である。ほかの立場の人は、公開のリポジトリで、だれでもなれる(`CONTRIBUTOR`、`NONE` など)。
 * この立場は、書き込みの権限を保証しない。
 * `MEMBER` は、リポジトリを持つ Organization の一員で、読む権限しか持たないことがある。
 * `COLLABORATOR` は、読む権限や triage の権限だけの人も含む。
 * ユーザーの種類のアカウントで動く機械(ボットではないもの)も、この立場で返ることがある。
 * 許す範囲として受け入れる。権限の問い合わせは、しない。
 * この一覧にない値は、GitHub が足した新しい値も含めて、渡さない。
 */
const TRUSTED_ASSOCIATIONS = ["OWNER", "MEMBER", "COLLABORATOR"] as const;

/**
 * 渡してよい立場を、エージェントへの文に書く形にする。例: `OWNER, MEMBER or COLLABORATOR`。
 *
 * 道具の指示文と、返さなかったことを伝える文が、同じ一覧を書くための1か所である。
 */
export function trustedAssociationsText(): string {
  const last = TRUSTED_ASSOCIATIONS.at(-1);
  return `${TRUSTED_ASSOCIATIONS.slice(0, -1).join(", ")} or ${last}`;
}

// GitHub が、人のアカウントに付ける種類の名前。ボットなどは、別の名前である。
const USER_ACCOUNT_TYPE = "User";

// `gh` が、ボットのログイン名の前に付ける印。
const BOT_LOGIN_PREFIX = "app/";

/**
 * 立場が、書いた文を渡してよいものかを答える。
 *
 * @param association GitHub の `authorAssociation`。読めなかったときは null。
 * @returns `TRUSTED_ASSOCIATIONS` にあれば true。null と知らない値は false。
 */
export function isTrustedAssociation(association: string | null): boolean {
  return association !== null && isOneOf(TRUSTED_ASSOCIATIONS, association);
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
 * PR か Issue 自体を書いた人の文を、エージェントに渡してよいかを答える。
 *
 * 会話のコメントとレビューの `isTrustedAuthor` と違い、GraphQL が返す、アカウントの種類と、ユーザー自身が書いたかを使う。
 * ログインしているユーザーが書いたなら、渡す。`viewerDidAuthor` は GitHub が決めるので、ログイン名の比べ合いは使わない。
 * ほかの人は、アカウントの種類が `User` で、書き込める立場(`isTrustedAssociation`)のときだけ渡す。
 * 種類が `User` であることを求めるので、ボットや、知らない種類は、立場によらず渡さない。
 *
 * @param item `author` は書いた人のログイン名(消えていれば null)。`authorType` は、アカウントの種類。読めなければ null。
 *   `authorAssociation` はその人の立場。`viewerDidAuthor` は、ログインしているユーザーが書いたか。
 */
export function isTrustedItemAuthor(item: {
  readonly author: string | null;
  readonly authorType: string | null;
  readonly authorAssociation: string | null;
  readonly viewerDidAuthor: boolean;
}): boolean {
  if (item.viewerDidAuthor) return true;
  return (
    item.author !== null &&
    item.authorType === USER_ACCOUNT_TYPE &&
    isTrustedAssociation(item.authorAssociation)
  );
}

/**
 * PR か Issue の本文を最後に編集した人が、人のアカウント以外かを答える。
 *
 * ボットや App が書き換えた本文は、書いた人が信頼できても、渡さない。
 * 編集の日時があるのに、編集した人が読めないときも、人のアカウント以外として扱う。
 * 編集した人の種類だけがあって、日時がないときも、同じである。
 * 人が編集したときは、渡す。他人の文を編集できるのは、書き込める人だけとみなす(確かめていない)。
 * 見えるのは、最後に編集した人だけである。ボットの後に人が編集し直したときは、人の編集になる。
 *
 * @param edit `bodyEdited` は、本文が編集されたことがあるか(`lastEditedAt` がある)。
 *   `editorType` は、最後に編集した人のアカウントの種類。いなければ null。
 */
export function isEditedByNonUser(edit: {
  readonly bodyEdited: boolean;
  readonly editorType: string | null;
}): boolean {
  if (edit.editorType === null) return edit.bodyEdited;
  return edit.editorType !== USER_ACCOUNT_TYPE;
}

/**
 * PR か Issue のタイトルを最後に変えた人が、人のアカウント以外かを答える。
 *
 * タイトルの変更は、本文の編集者(`isEditedByNonUser`)には現れない。変更の出来事を、別に読む。
 * 変更の出来事があるのに、変えた人が読めないときは、人のアカウント以外として扱う。
 * 変更がなければ、false。
 *
 * @param rename `titleRenamed` は、タイトルが変えられたことがあるか。
 *   `titleRenamerType` は、最後に変えた人のアカウントの種類。読めなければ null。
 */
export function isRenamedByNonUser(rename: {
  readonly titleRenamed: boolean;
  readonly titleRenamerType: string | null;
}): boolean {
  return rename.titleRenamed && rename.titleRenamerType !== USER_ACCOUNT_TYPE;
}

/**
 * PR のブランチが、ユーザーも書いた人も持たないリポジトリにあるかを答える。
 *
 * ブランチのあるリポジトリが、PR の先のリポジトリと違い(フォーク)、持ち主が、ログインしているユーザーでも、書いた人でもなければ、true。
 * その場合、ブランチ、変えたファイル、CI の結果、差分は、書いた人が信頼できても、渡さない。
 * ブランチの持ち主が分からないとき(リポジトリが消えたなど)も、フォークなら true。
 * ログイン名は、大文字と小文字を区別しない。
 *
 * @param head `isCrossRepository` は、フォークか。`headOwner` は、ブランチのあるリポジトリの持ち主のログイン名。読めなければ null。
 * @param owners `author` は PR を書いた人のログイン名。`viewerLogin` はログインしているユーザーのログイン名。
 */
export function isForeignHead(
  head: {
    readonly isCrossRepository: boolean;
    readonly headOwner: string | null;
  },
  owners: { readonly author: string | null; readonly viewerLogin: string },
): boolean {
  if (!head.isCrossRepository) return false;
  if (head.headOwner === null) return true;
  const owner = head.headOwner.toLowerCase();
  return (
    owner !== owners.viewerLogin.toLowerCase() &&
    owner !== owners.author?.toLowerCase()
  );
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
