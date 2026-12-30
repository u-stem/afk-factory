import { realpathSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { basename, dirname, join } from "node:path";

import type { Confinement } from "@/server/application/ports/confinement";
import type { ConfinedPaths } from "@/server/domain/run-place";
import {
  confinementProfile,
  type ConfinementScope,
} from "@/server/infrastructure/confinement/confinement-profile";
import { runCommandResult } from "@/server/infrastructure/process/spawn-command";

const CHECK_TIMEOUT_MS = 10_000;

// 囲いの確かめの、目印のファイルの名前。データの置き場に書くので、囲いの中からは読めない。
const CANARY = "confinement-check";

// `$1` を読めたら、囲いが効いていない。`$2` に書けなければ、作業ができない。
const CHECK = `/bin/cat "$1" >/dev/null 2>&1 && exit 3
: > "$2" || exit 4
/bin/rm -f "$2"`;

const PROBLEMS: ReadonlyMap<number, string> = new Map([
  [3, "the commands could still read the data of the factory"],
  [4, "the commands could not write in their own folders"],
]);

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

// リンクをたどった後のパス。`sandbox-exec` は、たどった後のパスで比べる。なければ、そのまま使う。
function real(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    return path;
  }
}

// ファイルのパス。まだないこともあるので、フォルダだけをたどる。
function realFile(path: string): string {
  return join(real(dirname(path)), basename(path));
}

/** コマンドを、囲いの中で動かす形にするもの。 */
export type ConfinedCommands = {
  /**
   * コマンドを、囲いの中で起動する引数の並びに包む。
   *
   * `sandbox-exec` は、自分を指定のコマンドに置き換えるので、pid、プロセスグループ、終了コードは、包む前と同じである。
   *
   * @param paths コマンドが使う場所。
   * @param argv 実行するコマンドのパスか名前と、その引数。
   */
  wrap(paths: ConfinedPaths, argv: readonly string[]): string[];
  /** 足す環境変数。道具のキャッシュを利用者のものから分け、囲いの中でできない準備を、道具に省かせる。 */
  readonly env: Readonly<Record<string, string>>;
};

/**
 * リポジトリのコマンドを閉じ込める囲いを、macOS の `sandbox-exec` で作る。
 *
 * 道具のキャッシュは、ファクトリーの置き場に分ける。
 * 利用者のキャッシュに書かせると、そこに仕込まれたコードを、利用者とファクトリーが、囲いの外で動かしうるため。
 *
 * @param options `command` は `sandbox-exec` のパス。`home` は利用者のホーム。`dataFolders` は、ファクトリーのデータの置き場で、先頭に確かめの目印を書く。
 *   `databasePath` は、ファクトリーの DB のファイル。`readableFolders` は、置き場の中で、読むだけならよいフォルダ。`cacheDir` は、道具のキャッシュを置くフォルダ。
 *   `systemTempFolders` は、macOS が決めた一時フォルダとキャッシュのフォルダ。
 *   `deniedPorts` は、つながせないポート。待ち受けを始めた後に決まるので、使うときに読む。
 * @returns 囲いの確かめと、コマンドの包み方。
 */
export function createConfinement(options: {
  readonly command: string;
  readonly home: string;
  readonly dataFolders: readonly [string, ...string[]];
  readonly databasePath: string;
  readonly readableFolders: readonly string[];
  readonly cacheDir: string;
  readonly systemTempFolders: readonly string[];
  readonly deniedPorts: () => ConfinementScope["deniedPorts"];
}): Confinement & ConfinedCommands {
  const { cacheDir } = options;
  const wrap = (paths: ConfinedPaths, argv: readonly string[]) => [
    options.command,
    "-p",
    confinementProfile({
      home: real(options.home),
      privatePaths: PRIVATE_PATHS.map((name) => real(join(options.home, name))),
      dataFolders: options.dataFolders.map(real),
      worktree: real(paths.worktree),
      clone: real(paths.clone),
      outputs: paths.outputs.map(realFile),
      runFolders: paths.runFolders.map(real),
      cacheDir: real(cacheDir),
      databaseFiles: [
        realFile(options.databasePath),
        real(options.databasePath),
      ],
      readableFolders: options.readableFolders.map(real),
      systemTempFolders: options.systemTempFolders.map(real),
      deniedPorts: options.deniedPorts(),
    }),
    ...argv,
  ];
  return {
    wrap,
    env: {
      BUN_INSTALL_CACHE_DIR: join(cacheDir, "bun"),
      // husky は、複製の git の設定にフックの場所を書くので、囲いの中では失敗する。フックは動かさないので、省かせる。
      HUSKY: "0",
      MISE_CACHE_DIR: join(cacheDir, "mise"),
      MISE_STATE_DIR: join(cacheDir, "mise-state"),
      XDG_CACHE_HOME: join(cacheDir, "xdg"),
      npm_config_cache: join(cacheDir, "npm"),
    },
    async check(paths) {
      const canary = join(options.dataFolders[0], CANARY);
      await mkdir(cacheDir, { recursive: true });
      await writeFile(canary, "");
      const result = await runCommandResult(
        wrap(paths, [
          "/bin/sh",
          "-c",
          CHECK,
          "afk-check",
          canary,
          join(cacheDir, CANARY),
        ]),
        { cwd: paths.worktree, env: {}, timeoutMs: CHECK_TIMEOUT_MS },
      );
      if (typeof result === "string") {
        return `the check of the confinement was ${result}`;
      }
      if (result.exitCode === 0) return undefined;
      return (
        PROBLEMS.get(result.exitCode) ??
        `sandbox-exec failed with exit code ${result.exitCode}: ${result.stderr.trim()}`
      );
    },
  };
}
