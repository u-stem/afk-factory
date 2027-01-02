import { codexBudget, type CodexModel } from "@/server/domain/codex-model";
import { AGENT_PLUGIN_NAME } from "@/server/domain/extension";
import type { CodexSkill } from "@/server/infrastructure/agent/codex-skills";
import type { FileAccess } from "@/server/infrastructure/confinement/confinement-access";

// 起動ごとの設定の中の、権限プロファイルの名前。
const CODEX_PERMISSIONS = "afk";

/** MCP の接続の値を渡す環境変数。codex だけが読み、codex が動かすコマンドには渡さない。 */
export const CODEX_MCP_TOKEN_ENV = "AFK_MCP_TOKEN";

// ホームの代わりに使わせるフォルダ。macOS が置く、空で、だれも書けない場所である。
// zsh は、起動のたびにホームの設定を読む。利用者の設定も、PR が持つ設定も、読ませないため。
const EMPTY_HOME = "/var/empty";

// 理由: 指示と頼みの文は、claude の道具の名前で書いてある。読み替えを渡さないと、ない道具を探して、読まずに終わることがあるため。
// 消してよい条件: 読み替えを外したレビューで、ファイルと差分を今と同じだけ読むことを確かめたとき。
const READ_TOOLS_NOTE = `# ツールの読み替え

- 指示と依頼の文にあるツールの名前は、次のように読み替えてください。
  - \`Read\`: シェルの \`cat\` か \`sed -n\`。画像を開くときは \`view_image\`
  - \`Grep\`: シェルの \`rg\`
  - \`Glob\`: シェルの \`rg --files\`
  - \`mcp__afk-github__\` で始まるツール: \`mcp__afk_github__\` で始まる同じ名前のツール`;

const READ_NOTE = `${READ_TOOLS_NOTE}
- 読めるのは、作業のフォルダと、依頼の文が場所を示したファイルだけです。git は使えません。
- 依頼の文に、\`Bash\` は使えないと書いてあっても、読むためのシェルは使えます。書き込みと通信は拒否されます。`;

// 道具の読み替えの理由と消してよい条件は、`READ_TOOLS_NOTE` と同じ。書ける場所は、書かないと、断られてから別の書き方を探すため。
// Chromium の起動の引数の理由: 子のプロセスとのやりとりを、codex の囲いが断り、決まりを足す設定もないため(0.180.0 で確かめた)。画面を変えた作業で、見た目を確かめられなくなる。
// 消してよい条件: 引数なしの起動が、書き込む起動の囲いの中で、画面を撮れたとき。
// コミットの2つは、claude では、Claude Code 自身が伝えている。
// 理由: 書かないと、署名のないコミットを直す起動が1回増え、件名が、リポジトリの言語と形に合わないため(GPT-6.2 Sol で確かめた)。PR の題も、件名に揃えて作る。
// 消してよい条件: この2つを外した実行で、署名と、履歴に合う件名が付くことを確かめたとき。
function workNote(signature: string): string {
  return `${READ_TOOLS_NOTE}
  - \`Bash\`: シェル
  - \`Edit\` と \`Write\`: \`apply_patch\`
- 書けるのは、作業のフォルダ、一時フォルダ、ホームと、依頼の文が書くよう示した場所だけです。
- Chromium は、\`--single-process\` と \`--no-zygote\` を付けて起動してください。付けないと、この囲いの中では起動できません。

# コミットのメッセージ

- 件名の言語と形（種類の付け方など）は、リポジトリの決まりに従ってください。決まりがなければ、\`git log\` の最近のコミットに揃えてください。${
    signature === ""
      ? ""
      : `
- 末尾に、空行を1つ空けて、次の署名をそのまま書いてください。ほかの署名は、書かないでください。

${signature}`
  }`;
}

// 理由: codex は、渡した skill の一覧を自分では見つけられず、依頼の文の「Skill ツール」も持たないため。
// 消してよい条件: codex が、`CODEX_HOME` の外のフォルダから skill を読めるようになり、そちらで渡すようにしたとき。
function skillsNote(skills: readonly CodexSkill[]): string {
  if (skills.length === 0) return "";
  return `

# skill

- 依頼の文が名前を挙げた skill と、説明が作業に当てはまる skill は、始める前に \`SKILL.md\` を読み、その手順に従ってください。
- 「Skill ツールで呼び出す」は、下のパスの \`SKILL.md\` を読むことです。
- \`SKILL.md\` が指すほかのファイルは、同じフォルダにあります。
- 手順の中の \`\${CLAUDE_SKILL_DIR}\` は、その \`SKILL.md\` のあるフォルダに読み替えてください。
- 手順の中の \`\${CLAUDE_PLUGIN_ROOT}\` は、その2つ上のフォルダに読み替えてください。

${skills
  .map(
    ({ name, description, path }) =>
      `- \`${AGENT_PLUGIN_NAME}:${name}\`（\`${path}\`）: ${description}`,
  )
  .join("\n")}`;
}

/** コマンドと、codex の画像を開く道具とファイルを書き換える道具が、触れてよい場所。 */
export type CodexAccess =
  | {
      /** 読むだけの起動。書かない場所は、読ませない。 */
      readonly kind: "read";
      /** 読ませるフォルダとファイルの絶対パス。リンクをたどった後のもの。 */
      readonly readable: readonly string[];
      /** 読ませないフォルダの絶対パス。リンクをたどった後のもの。中にある `readable` は読める。`/private/var/tmp` は、渡さなくても断る。 */
      readonly denied: readonly string[];
    }
  | {
      /** 作業の起動。書かない場所は、読むだけにする。 */
      readonly kind: "work";
      /** パスごとの権限(`confinementAccess`)。 */
      readonly files: ReadonlyMap<string, FileAccess>;
      /** コマンドに足す環境変数。専用のホーム(`HOME`)を含む。 */
      readonly env: Readonly<Record<string, string>>;
      /** コミットのメッセージの末尾に付けさせる署名。付けさせないなら空。 */
      readonly signature: string;
      /** 使わせる skill。コマンドが `SKILL.md` を読める場所にあること。 */
      readonly skills: readonly CodexSkill[];
    };

/** 起動ごとの設定を作るための値。 */
export type CodexLaunchConfig = {
  readonly model: CodexModel;
  /** この起動で使ってよい金額(米ドル)。 */
  readonly budgetUsd: number;
  /** 届け先の指示のファイルの中身。 */
  readonly instructions: string;
  readonly access: CodexAccess;
  /** つなぐ MCP サーバー。名前ごとの URL。つながないなら空。 */
  readonly mcpServers: Readonly<Record<string, string>>;
};

// TOML の文字列にする。JSON の文字列と同じ形だが、TOML は DEL もエスケープを求める。
function text(value: string): string {
  return JSON.stringify(value).replaceAll("\u007f", "\\u007f");
}

// 権限プロファイルの、場所の決まり。広いパスの規則より、細かいパスの規則が勝つ。
// 同じパスは1行にする。TOML は同じキーを2回書けず、codex が設定をまるごと断る。置き場の決め方によって、同じフォルダが2回渡る。
function filesOf(access: CodexAccess): ReadonlyMap<string, FileAccess> {
  const works = access.kind === "work";
  return new Map<string, FileAccess>([
    [":root", works ? "read" : "deny"],
    [":minimal", "read"],
    [":slash_tmp", works ? "write" : "deny"],
    ["/private/var/tmp", "deny"],
    ...(works
      ? access.files
      : [
          ...access.denied.map((path) => [path, "deny"] as const),
          ...access.readable.map((path) => [path, "read"] as const),
        ]),
  ]);
}

// 権限プロファイルの、通信の決まり。
// 作業の起動は、依存を入れ、自分で起こしたサーバーにつなぐ。`allow_local_binding` がないと、この Mac の中で待ち受けることもできない。
// 代わりに、ファクトリーのポートにもつながる(0.180.0 で確かめた)。ポートは、アクセスキーが守る。鍵のファイルは、読ませない。
// ソケットは、名指ししたフォルダの中にだけ作れ、つながる。共有の一時フォルダは、tmux など外のプログラムのソケットもあり、除けないので、名指ししない。
function networkOf(access: CodexAccess): string {
  const name = `permissions.${CODEX_PERMISSIONS}.network`;
  if (access.kind === "read") return `[${name}]\nenabled = false`;
  const sockets = [...access.files].flatMap(([path, allowed]) =>
    allowed === "write" ? [`${text(path)} = "allow"`] : [],
  );
  return `[${name}]
enabled = true
allow_local_binding = true

[${name}.domains]
"*" = "allow"

[${name}.unix_sockets]
${sockets.join("\n")}`;
}

/**
 * 起動に渡す、codex の設定の中身を作る。
 *
 * - コマンドと、codex の道具が触れてよい場所は、`access` が決める
 *   - 読むだけの起動は、どこにも書けず、ネットワークにもつながらない
 *   - `:minimal` は、OS の道具の場所である。OS のログと設定も含み、断る規則を足しても読めたままである(0.180.0 で確かめた)
 *   - 共有の一時フォルダ(`/private/tmp` と `/private/var/tmp`)には、codex が黙って書かせるので、読むだけの起動では、別に断る
 * - 利用者とリポジトリの指示(`AGENTS.md`)、skill、フック、plugin は読ませない
 * - Web の検索は、書き込む起動だけに渡す。`cached` は、OpenAI の索引だけを使い、選んだ URL を開きに行かない
 * - 環境変数は、シェルに要るものだけを、コマンドに渡す
 * - 使ってよい量は、トークン数で渡す(`codexBudget`)
 *
 * 権限プロファイルは Codex のベータの機能で、上限は開発中の機能である。
 * 効いていることは、起動のたびの確かめ(`codex-runner.ts`)と、`bun run contract:codex` が見る。
 *
 * @param config 起動ごとの値。
 * @returns 設定のファイル(TOML)の中身。
 */
export function codexConfigText(config: CodexLaunchConfig): string {
  const { limitTokens, outputWeight } = codexBudget(
    config.model,
    config.budgetUsd,
  );
  const { access } = config;
  const note =
    access.kind === "work"
      ? `${workNote(access.signature)}${skillsNote(access.skills)}`
      : READ_NOTE;
  const env = access.kind === "work" ? access.env : { HOME: EMPTY_HOME };
  const servers = Object.entries(config.mcpServers).flatMap(([name, url]) => [
    `[mcp_servers.${text(name)}]`,
    `url = ${text(url)}`,
    `bearer_token_env_var = "${CODEX_MCP_TOKEN_ENV}"`,
    // 渡さないと、呼び出しのたびに人の承認を求め、答えられずに断られる。
    'default_tools_approval_mode = "approve"',
    "required = true",
  ]);
  return `default_permissions = "${CODEX_PERMISSIONS}"
approval_policy = "never"
web_search = "${access.kind === "work" ? "cached" : "disabled"}"
project_doc_max_bytes = 0
allow_login_shell = false
check_for_update_on_startup = false
developer_instructions = ${text(`${config.instructions.trimEnd()}\n\n${note}\n`)}

[history]
persistence = "none"

[analytics]
enabled = false

[skills]
include_instructions = false

[skills.bundled]
enabled = false

[agents]
enabled = false

[shell_environment_policy]
inherit = "core"

[shell_environment_policy.set]
${Object.entries(env)
  .map(([name, value]) => `${name} = ${text(value)}`)
  .join("\n")}

[features]
apps = false
browser_use = false
computer_use = false
goals = false
hooks = false
image_generation = false
memories = false
multi_agent = false
network_proxy = ${access.kind === "work"}
plugins = false
shell_snapshot = false

[features.rollout_budget]
enabled = true
limit_tokens = ${limitTokens}
reminder_at_remaining_tokens = [${Math.max(1, Math.floor(limitTokens / 10))}]
sampling_token_weight = ${outputWeight.toFixed(4)}

[permissions.${CODEX_PERMISSIONS}.filesystem]
${Array.from(filesOf(access), ([path, allowed]) => `${text(path)} = "${allowed}"`).join("\n")}

${networkOf(access)}

${servers.join("\n")}
`;
}
