import { dirname, join } from "node:path";

import type { ConfinedPaths } from "@/server/domain/run-place";

/** 囲いの決まりを作る材料。パスはどれも、シンボリックリンクをたどった後の絶対パス。 */
export type ConfinementScope = ConfinedPaths & {
  /** 利用者のホーム。 */
  readonly userHome: string;
  /** 認証と、個人の記録の置き場。ファイルのこともある。 */
  readonly privatePaths: readonly string[];
  /** ファクトリーのデータの置き場。DB、ログイン、鍵、ほかの実行がある。 */
  readonly dataFolders: readonly string[];
  /** ファクトリーの DB のファイル。置き場の外にも置けるので、別に受ける。リンクなら、リンクとその先の両方。 */
  readonly databaseFiles: readonly string[];
  /** 囲いの中のコマンドだけが使う、道具のキャッシュ。 */
  readonly cacheDir: string;
  /** ファクトリーの置き場の中で、読むだけならよいフォルダ。どの実行にも読ませるものと、この実行だけに読ませるもの(claude の会話)がある。 */
  readonly readableFolders: readonly string[];
  /** macOS が利用者ごとに決めた、一時フォルダとキャッシュのフォルダ。`mktemp` や `codesign` は、環境変数を見ずに、ここへ書く。 */
  readonly systemTempFolders: readonly string[];
  /** claude の一時フォルダ。claude が動かすコマンドは、終わりに、いまのフォルダを、ここのファイルに書く。ほかのコマンドでは null。 */
  readonly claudeTemp: string | null;
  /** つながせない、この Mac のポート。空の決まりは、通信をすべて断るので、1つ以上にする。 */
  readonly deniedPorts: readonly [number, ...number[]];
};

/** ホームの直下の、見えるフォルダのうち、道具が使うもの。ほか(書類、ほかのリポジトリなど)は読ませない。 */
export const TOOL_FOLDERS: readonly string[] = [
  "Applications",
  "Library",
  "go",
];

/** 共用の一時フォルダ。`/tmp` と書いたスクリプトが使う。 */
export const SHARED_TEMP = "/private/tmp";

/**
 * 共用の一時フォルダのうち、囲いの外で動くプログラムが使うもの。正規表現の文で、パスの先頭に当てる。
 *
 * 書き換えるか、ソケットにつなぐと、外でコマンドを動かせる(tmux、SSH のエージェント、Claude Code のセッションなど)。
 */
export const OUTSIDE_TEMP = String.raw`^/private/tmp/(\.|cc-socks|claude-|com\.apple\.|tmux-)`;

/** 囲いの外の git が、コマンドを動かす設定として読むもの。複製からの相対パス。書かせると、囲いの中から、外でコードを動かせる。 */
export const GIT_SETTINGS = [
  // 複製の設定の置き場を、丸ごと差し替えられる。
  "commondir",
  "config",
  "config.worktree",
  "info",
  "info/attributes",
  // ほかのリポジトリのオブジェクトを、囲いの外の git に読ませられる。
  "objects/info/alternates",
] as const;

/** `GIT_SETTINGS` と同じもの。作業のフォルダごとの git の置き場からの相対パス。 */
export const GIT_WORKTREE_SETTINGS = [
  "commondir",
  "config.worktree",
  "gitdir",
] as const;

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

// git の設定を、書かせない決まり。
// フックは断らない。ファクトリーとエージェントの git は、フックを動かさないため。
function gitSettings({ worktree, clone }: ConfinedPaths): string {
  const files = [
    join(worktree, ".git"),
    // 途中のフォルダも、差し替えさせない。
    ...[...GIT_SETTINGS, "objects", "objects/info"].map((name) =>
      join(clone, name),
    ),
  ];
  const names = GIT_WORKTREE_SETTINGS.map(inPattern).join("|");
  const pointers = `/worktrees(/[^/]+(/(${names}))?)?$`;
  return `${each("literal", files)} (regex #"^${inPattern(clone)}${pointers}")`;
}

// claude の一時フォルダのうち、claude が動かすコマンドが書くファイルだけを許す決まり。
// フォルダごと許すと、claude が囲いの外で使うファイルを、差し替えられる。
function claudeFiles(claudeTemp: string | null): string {
  return claudeTemp === null
    ? ""
    : `(allow file-write* (regex #"^${inPattern(claudeTemp)}/claude-[^/]+-cwd$"))\n`;
}

/**
 * リポジトリのコマンドを閉じ込める、`sandbox-exec` の決まりを作る。
 *
 * 依存のコードが、利用者の認証を盗み、囲いの外で動くものを植え込むのを防ぐ。
 * 後に書いた決まりが勝つ。全部を許すところから始め、次を断る。
 *
 * - 書き込み: 作業のフォルダ、複製、専用のホーム、道具のキャッシュ、一時フォルダ、報告と録画と撮影の画像のほか
 *   - claude が動かすコマンドには、claude の一時フォルダの、いまのフォルダを伝えるファイルも許す
 *   - 書いてよいフォルダも、根そのものは断る。リンクに差し替えて、次のコマンドの囲いを広げられるため
 *   - 複製と作業のフォルダの、git の設定は断る(`gitSettings`)
 *   - `xcrun_db` も断る。`/usr/bin/git` などが、囲いの外で動かす道具の場所を、そこから読むため
 *   - `~/.cache` も断る。シェルが起動のときに読むファイル(テーマのキャッシュなど)を、置く道具があるため
 * - 読み取り: 認証と個人の記録、ホームの見えるフォルダ、ファクトリーの置き場と DB
 *   - `/dev` は、読み取りを許し直す。履歴などのファイルを、`/dev/null` へのリンクにする人がいるため
 *   - DB は、名前の先頭で断る。隣に、`-wal` などのファイルができるため
 *   - DB の決まりは、読み取りを許す決まりの後に書く。許すフォルダ(`~/Library` など)の中にも、置けるため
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
  const { userHome, worktree, clone, home, cacheDir, systemTempFolders } =
    scope;
  const ownFolders = [worktree, clone, home, scope.outputs, cacheDir];
  const own = each("subpath", ownFolders);
  const readable = [
    ...ownFolders,
    ...scope.runFolders,
    ...scope.readableFolders,
  ];
  const temp = each("subpath", systemTempFolders);
  const roots = [...ownFolders, ...systemTempFolders, SHARED_TEMP];
  const { databaseFiles } = scope;
  const backups = databaseFiles.map((file) => join(dirname(file), "backups"));
  const toolPlaces = systemTempFolders.map((folder) =>
    join(folder, "xcrun_db"),
  );
  const above = [...new Set(readable.flatMap(ancestorsOf))];
  const tools = TOOL_FOLDERS.map((name) => join(userHome, name));
  const ports = scope.deniedPorts.map((port) => `localhost:${port}`);
  return `(version 1)
(allow default)
(deny file-write*)
(allow file-write* ${temp} (subpath "${SHARED_TEMP}") (subpath "/dev"))
(deny file-write* (regex #"${OUTSIDE_TEMP}"))
(allow file-write* ${own})
${claudeFiles(scope.claudeTemp)}(deny file-write* ${each("literal", roots)} ${each("prefix", toolPlaces)} ${gitSettings(scope)})
(deny user-preference-write)
(deny file-read* (regex #"^${inPattern(userHome)}/[^.]"))
(allow file-read* ${each("subpath", tools)})
(deny file-read* ${each("subpath", scope.privatePaths)} ${each("subpath", scope.dataFolders)})
(allow file-read* (subpath "/dev") ${each("subpath", readable)})
(allow file-read-data file-read-metadata ${each("literal", above)})
(deny file-read* file-write* ${each("prefix", databaseFiles)} ${each("subpath", backups)})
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
