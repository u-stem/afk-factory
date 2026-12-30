import { dirname, join } from "node:path";

import type { ConfinedPaths } from "@/server/domain/run-place";

/** 囲いの決まりを作る材料。パスはどれも、シンボリックリンクをたどった後の絶対パス。 */
export type ConfinementScope = ConfinedPaths & {
  /** 利用者のホーム。 */
  readonly home: string;
  /** ファクトリーのデータの置き場。DB、ログイン、鍵、ほかの実行がある。 */
  readonly dataFolders: readonly string[];
  /** ファクトリーの DB のファイル。置き場の外にも置けるので、別に受ける。 */
  readonly databasePath: string;
  /** 囲いの中のコマンドだけが使う、道具のキャッシュ。 */
  readonly cacheDir: string;
  /** ファクトリーの置き場の中で、どの実行にも読ませるフォルダ。 */
  readonly readableFolders: readonly string[];
  /** macOS が利用者ごとに決めた、一時フォルダとキャッシュのフォルダ。`mktemp` や `codesign` は、環境変数を見ずに、ここへ書く。 */
  readonly systemTempFolders: readonly string[];
  /** つながせない、この Mac のポート。空の決まりは、通信をすべて断るので、1つ以上にする。 */
  readonly deniedPorts: readonly [number, ...number[]];
};

// ホームの直下の、見えるフォルダのうち、道具が使うもの。ほか(書類、ほかのリポジトリなど)は読ませない。
const TOOL_FOLDERS = ["Applications", "Library", "go"];

// 認証と、個人の記録の置き場。ホームからの相対パス。
// ここにない秘密は守れない。新しい道具の置き場を知ったら足す。
const PRIVATE_PATHS = [
  ".aws",
  ".azure",
  ".bash_history",
  ".boto",
  ".cargo/credentials",
  ".cargo/credentials.toml",
  ".circleci",
  ".claude",
  ".claude.json",
  ".claude.json.backup",
  ".codex",
  ".config/1Password",
  ".config/gcloud",
  ".config/gh",
  ".config/op",
  ".copilot",
  ".cursor",
  ".docker",
  ".gemini",
  ".git-credentials",
  ".gnupg",
  ".gradle/gradle.properties",
  ".kube",
  ".local/share/atuin",
  ".m2/settings.xml",
  ".netrc",
  ".npmrc",
  ".orbstack",
  ".pgpass",
  ".pypirc",
  ".sbx",
  ".ssh",
  ".zsh_history",
  ".zsh_sessions",
  "Library/Application Support",
  "Library/Containers",
  "Library/Cookies",
  "Library/Group Containers",
  "Library/HTTPStorages",
  "Library/Keychains",
  "Library/Mail",
  "Library/Messages",
  "Library/Preferences/.wrangler",
  "Library/Preferences/netlify",
  "Library/Safari",
  "Library/WebKit",
];

// 共用の一時フォルダ。`/tmp` と書いたスクリプトが使う。
const SHARED_TEMP = "/private/tmp";

// 共用の一時フォルダのうち、囲いの外で動くプログラムが使うもの。
// 書き換えるか、ソケットにつなぐと、外でコマンドを動かせる(tmux、SSH のエージェント、Claude Code のセッションなど)。
const OUTSIDE_TEMP = String.raw`^/private/tmp/(\.|cc-socks|claude-|com\.apple\.|tmux-)`;

// 名前の解決と、システムの記録に要るソケット。
const SYSTEM_SOCKETS = [
  "/private/var/run/mDNSResponder",
  "/private/var/run/syslog",
];

// キーチェーンとクリップボードの窓口。
const PRIVATE_SERVICES = [
  "com.apple.SecurityServer",
  "com.apple.pboard",
  "com.apple.securityd.xpc",
];

// 囲いの外でプログラムを起こす道具。
const LAUNCHERS = ["/bin/launchctl", "/usr/bin/open", "/usr/bin/osascript"];

// 決まりの文字列。`"` と `\` のほかは、そのまま書ける。
function quoted(text: string): string {
  return `"${text.replace(/["\\]/g, String.raw`\$&`)}"`;
}

// 正規表現の中の、文字どおりのパス。生の文字列には `"` を書けないので、どの文字にも当たる `.` にする。
function inPattern(path: string): string {
  return path
    .replace(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`)
    .replaceAll(`"`, ".");
}

function each(filter: string, values: readonly string[]): string {
  return values.map((value) => `(${filter} ${quoted(value)})`).join(" ");
}

// フォルダの、上のフォルダのすべて。近い順。
function ancestorsOf(folder: string): readonly string[] {
  const parent = dirname(folder);
  return parent === folder ? [] : [parent, ...ancestorsOf(parent)];
}

// 囲いの外の git が、コマンドを動かす設定として読むもの。書かせると、囲いの中から、外でコードを動かせる。
// フックは断らない。ファクトリーとエージェントの git は、フックを動かさないため。
function gitSettings({ worktree, clone }: ConfinedPaths): string {
  const files = [
    join(worktree, ".git"),
    ...[
      // 複製の設定の置き場を、丸ごと差し替えられる。
      "commondir",
      "config",
      "config.worktree",
      "info",
      "info/attributes",
    ].map((name) => join(clone, name)),
  ];
  const pointers = String.raw`/worktrees(/[^/]+(/(commondir|config\.worktree|gitdir))?)?$`;
  return `${each("literal", files)} (regex #"^${inPattern(clone)}${pointers}")`;
}

/**
 * リポジトリのコマンドを閉じ込める、`sandbox-exec` の決まりを作る。
 *
 * 依存のコードが、利用者の認証を盗み、囲いの外で動くものを植え込むのを防ぐ。
 * 後に書いた決まりが勝つ。全部を許すところから始め、次を断る。
 *
 * - 書き込み: 作業のフォルダ、複製、道具のキャッシュ、一時フォルダ、報告と録画のほか
 *   - 書いてよいフォルダも、根そのものは断る。リンクに差し替えて、次のコマンドの囲いを広げられるため
 *   - 複製と作業のフォルダの、git の設定は断る(`gitSettings`)
 *   - `xcrun_db` も断る。`/usr/bin/git` などが、囲いの外で動かす道具の場所を、そこから読むため
 *   - `~/.cache` も断る。シェルが起動のときに読むファイル(テーマのキャッシュなど)を、置く道具があるため
 * - 読み取り: 認証と個人の記録、ホームの見えるフォルダ、ファクトリーの置き場と DB
 *   - DB は、名前の先頭で断る。隣に、`-wal` などのファイルができるため
 *   - 置き場の途中のフォルダは、名前の一覧だけを読ませる。たどれないと、設定のファイルを黙って読み落とす道具があるため(knip)
 * - 通信: ファクトリーのポートと、書いてよいフォルダの外のソケット(Docker など)
 *   - 外の Web は断らない。断ると、依存を入れられないため
 * - 囲いの外でプログラムを起こすこと
 *
 * `ps` だけは、囲いの外で動かす。管理者の権限で動くプログラムは、囲いの中で起動できず、テストの道具が使うため。
 *
 * @param scope 決まりを作る材料。
 * @returns `sandbox-exec -p` に渡す文。
 */
export function confinementProfile(scope: ConfinementScope): string {
  const { home, worktree, clone, cacheDir, systemTempFolders } = scope;
  const ownFolders = [worktree, clone, cacheDir];
  const own = each("subpath", ownFolders);
  const readable = [
    ...ownFolders,
    ...scope.runFolders,
    ...scope.readableFolders,
  ];
  const temp = each("subpath", systemTempFolders);
  const roots = [...ownFolders, ...systemTempFolders, SHARED_TEMP];
  const { databasePath } = scope;
  const backups = join(dirname(databasePath), "backups");
  const toolPlaces = systemTempFolders.map((folder) =>
    join(folder, "xcrun_db"),
  );
  const above = [...new Set(readable.flatMap(ancestorsOf))];
  const inHome = (names: readonly string[]) =>
    names.map((name) => join(home, name));
  const ports = scope.deniedPorts.map((port) => `localhost:${port}`);
  return `(version 1)
(allow default)
(deny file-write*)
(allow file-write* ${temp} (subpath "${SHARED_TEMP}") (subpath "/dev"))
(deny file-write* (regex #"${OUTSIDE_TEMP}"))
(allow file-write* ${own} ${each("prefix", scope.outputs)})
(deny file-write* ${each("literal", roots)} ${each("prefix", toolPlaces)} ${gitSettings(scope)})
(deny file-read* file-write* ${each("prefix", [databasePath])} ${each("subpath", [backups])})
(deny user-preference-write)
(deny file-read* (regex #"^${inPattern(home)}/[^.]"))
(allow file-read* ${each("subpath", inHome(TOOL_FOLDERS))})
(deny file-read* ${each("subpath", inHome(PRIVATE_PATHS))} ${each("subpath", scope.dataFolders)})
(allow file-read* ${each("subpath", readable)})
(allow file-read-data file-read-metadata ${each("literal", above)})
(deny network-outbound ${each("remote ip", ports)})
(deny network-outbound (remote unix-socket))
(allow network-outbound ${temp} (subpath "${SHARED_TEMP}") ${each("literal", SYSTEM_SOCKETS)})
(deny network-outbound (regex #"${OUTSIDE_TEMP}"))
(allow network-outbound ${own})
(deny mach-lookup ${each("global-name", PRIVATE_SERVICES)})
(deny lsopen)
(deny appleevent-send)
(deny job-creation)
(deny process-exec ${each("literal", LAUNCHERS)})
(allow process-exec (literal "/bin/ps") (with no-sandbox))
`;
}
