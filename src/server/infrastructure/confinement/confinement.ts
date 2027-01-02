import {
  chmodSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { basename, dirname, join } from "node:path";

import type { Confinement } from "@/server/application/ports/confinement";
import type { ConfinedPaths } from "@/server/domain/run-place";
import { prepareHomeArgv } from "@/server/infrastructure/confinement/confined-home";
import {
  confinementAccess,
  type FileAccess,
} from "@/server/infrastructure/confinement/confinement-access";
import {
  confinementProfile,
  type ConfinementScope,
  SHARED_TEMP,
} from "@/server/infrastructure/confinement/confinement-profile";
import { makeOwnFolder } from "@/server/infrastructure/own-folder";
import { shellWord } from "@/server/infrastructure/process/shell-word";
import { runCommandResult } from "@/server/infrastructure/process/spawn-command";
import { realPath } from "@/server/infrastructure/real-path";

const CHECK_TIMEOUT_MS = 10_000;

// 囲いの確かめの、目印のファイルの名前。データの置き場に書くので、囲いの中からは読めない。
const CANARY = "confinement-check";

// claude が、シェルの設定の写しを置くフォルダ。ログインのフォルダからの相対パス。
const SHELL_SNAPSHOTS = "shell-snapshots";

// claude が、作業のフォルダごとの会話を置くフォルダ。ログインのフォルダからの相対パス。
// 長い出力の全文もここに残し、エージェントには、続きをここから読むよう伝える。
// 名前の作り方は、文書にない。変わると、続きを読めなくなる(`bun run contract:claude` が確かめる)。
function ownSessions(worktree: string): string {
  return join("projects", worktree.replaceAll(/[^a-zA-Z0-9]/g, "-"));
}

// `$1` を読めたら、囲いが効いていない。`$2` に書けなければ、作業ができない。残りは、専用のホームを用意するコマンドである。
const CHECK = `/bin/cat "$1" >/dev/null 2>&1 && exit 3
: > "$2" || exit 4
/bin/rm -f "$2"
shift 2
"$@" || exit 4`;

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

// ファイルのパス。まだないこともあるので、フォルダだけをたどる。
function realFile(path: string): string {
  return join(realPath(dirname(path)), basename(path));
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
  /**
   * 足す環境変数を作る。ホームを専用のものに替え、囲いの中でできない準備を、道具に省かせる。
   *
   * @param paths コマンドが使う場所。
   */
  env(paths: ConfinedPaths): Readonly<Record<string, string>>;
};

/** claude が自分で動かすコマンドを、囲いの中で動かさせるもの。 */
export type ConfinedAgent = {
  /**
   * claude が自分で動かすコマンド(Bash の道具、フック、MCP サーバー)を、囲いに通す前置きを書く。
   *
   * claude 自身は、囲いの外で動く。ログインが、囲いで閉じるキーチェーンにあるため。
   * 前置きは、起動のたびに書き直す。
   *
   * @param paths コマンドが使う場所。
   * @param launch `dir` は、前置きと、claude の一時フォルダを置くフォルダ。囲いの中から書けない場所にする。
   *   `loginDir` は、claude のログインのフォルダ。シェルの設定の写しと、この作業のフォルダの会話を、コマンドがここから読む。
   *   `env` は、囲いの中のコマンドだけに足す環境変数。null は、消す変数。
   * @returns claude の起動に足す環境変数。
   */
  wrapAgent(
    paths: ConfinedPaths,
    launch: {
      readonly dir: string;
      readonly loginDir: string;
      readonly env: Readonly<Record<string, string | null>>;
    },
  ): Record<string, string>;
};

/** 自分で囲いを持つエージェント(codex)に、同じ守りを、パスごとの権限で渡すもの。 */
export type ConfinedAccess = {
  /**
   * コマンドが触れてよい場所を答える。今あるファイルを見て決めるので、起動のたびに呼ぶ。
   *
   * @param paths コマンドが使う場所。
   * @returns `files` は、パスごとの権限(`confinementAccess`)。`env` は、コマンドに足す環境変数。
   */
  access(paths: ConfinedPaths): {
    readonly files: ReadonlyMap<string, FileAccess>;
    readonly env: Readonly<Record<string, string>>;
  };
};

// 作業のフォルダの `.git` が指す、複製の中の git の置き場。`.git` は、囲いの中からは書けない。
function gitDirOf(worktree: string): string {
  const pointer = readFileSync(join(worktree, ".git"), "utf8");
  return realPath(pointer.replace(/^gitdir:/, "").trim());
}

// claude の `CLAUDE_CODE_SHELL_PREFIX` に渡すスクリプト。claude は、コマンドの文を、1つの引数で渡す。
// 文を書いたシェルに合わせて動かす。フックと MCP サーバーは `/bin/sh` の文で、claude は、この2つにだけ `CLAUDE_PROJECT_DIR` を渡す。
// 残りは Bash の道具の文で、`/bin/zsh` のものである(`agentShellEnv`)。利用者の設定は、外側のシェルがもう読んだので、`-f` で飛ばす。
function prefixScript(
  argv: readonly string[],
  env: Readonly<Record<string, string | null>>,
): string {
  const variables = Object.entries(env).map(([name, value]) =>
    value === null ? `unset ${name}` : `export ${name}=${shellWord(value)}`,
  );
  return `#!/bin/sh
${variables.join("\n")}
if [ -n "\${CLAUDE_PROJECT_DIR:-}" ]; then
  set -- /bin/sh -c "$1"
else
  set -- /bin/zsh -f -c "$1"
fi
exec ${argv.map(shellWord).join(" ")} "$@"
`;
}

/**
 * リポジトリのコマンドを閉じ込める囲いを、macOS の `sandbox-exec` で作る。
 *
 * コマンドには、作業のフォルダごとの専用のホームを使わせる。多くの道具は、ホームの下にキャッシュと記録を書くので、道具ごとに書く場所を許さずに済む。
 * 利用者のホームに書かせると、そこに仕込まれたコードを、利用者とファクトリーが、囲いの外で動かしうる。
 * よく使う道具のキャッシュだけは、実行をまたいで `cacheDir` に置く。取り直す時間を省くためで、なくても動く。
 *
 * @param options `command` は `sandbox-exec` のパス。`home` は利用者のホーム。`dataFolders` は、ファクトリーのデータの置き場で、先頭に確かめの目印を書く。
 *   `databasePath` は、ファクトリーの DB のファイル。`readableFolders` は、置き場の中で、読むだけならよいフォルダ。`cacheDir` は、道具のキャッシュを置くフォルダ。
 *   `systemTempFolders` は、macOS が決めた一時フォルダとキャッシュのフォルダ。
 *   `sharedTemp` は、共用の一時フォルダに今あるものの名前を読む場所。省くと、本物(`/private/tmp`)で、テストだけが替える。macOS でない CI には、本物がないため。
 *   `deniedPorts` は、つながせないポート。待ち受けを始めた後に決まるので、使うときに読む。
 * @returns 囲いの確かめと、コマンドの包み方と、claude が動かすコマンドの包ませ方と、codex に渡す権限。
 */
export function createConfinement(options: {
  readonly command: string;
  readonly home: string;
  readonly dataFolders: readonly [string, ...string[]];
  readonly databasePath: string;
  readonly readableFolders: readonly string[];
  readonly cacheDir: string;
  readonly systemTempFolders: readonly string[];
  readonly sharedTemp?: string;
  readonly deniedPorts: () => ConfinementScope["deniedPorts"];
}): Confinement & ConfinedCommands & ConfinedAgent & ConfinedAccess {
  const { cacheDir, sharedTemp = SHARED_TEMP } = options;
  const canary = join(options.dataFolders[0], CANARY);
  const scopeOf = (
    paths: ConfinedPaths,
    claude: Pick<ConfinementScope, "claudeTemp" | "readableFolders">,
  ): ConfinementScope => ({
    userHome: realPath(options.home),
    privatePaths: PRIVATE_PATHS.map((name) =>
      realPath(join(options.home, name)),
    ),
    dataFolders: options.dataFolders.map(realPath),
    worktree: realPath(paths.worktree),
    clone: realPath(paths.clone),
    home: realPath(paths.home),
    outputs: realPath(paths.outputs),
    runFolders: paths.runFolders.map(realPath),
    cacheDir: realPath(cacheDir),
    databaseFiles: [
      realFile(options.databasePath),
      realPath(options.databasePath),
    ],
    readableFolders: [
      ...options.readableFolders.map(realPath),
      ...claude.readableFolders,
    ],
    systemTempFolders: options.systemTempFolders.map(realPath),
    claudeTemp: claude.claudeTemp,
    deniedPorts: options.deniedPorts(),
  });
  const enter = (scope: ConfinementScope) => [
    options.command,
    "-p",
    confinementProfile(scope),
  ];
  const withoutClaude = { claudeTemp: null, readableFolders: [] };
  const wrap = (paths: ConfinedPaths, argv: readonly string[]) => [
    ...enter(scopeOf(paths, withoutClaude)),
    ...argv,
  ];
  const env = ({ home }: ConfinedPaths) => ({
    HOME: home,
    BUN_INSTALL_CACHE_DIR: join(cacheDir, "bun"),
    // husky は、複製の git の設定にフックの場所を書くので、囲いの中では失敗する。フックは動かさないので、省かせる。
    HUSKY: "0",
    MISE_CACHE_DIR: join(cacheDir, "mise"),
    MISE_STATE_DIR: join(cacheDir, "mise-state"),
    XDG_CACHE_HOME: join(cacheDir, "xdg"),
    npm_config_cache: join(cacheDir, "npm"),
  });
  return {
    wrap,
    env,
    access(paths) {
      const scope = scopeOf(paths, withoutClaude);
      return {
        files: confinementAccess(scope, {
          homeEntries: readdirSync(scope.userHome),
          tempEntries: readdirSync(sharedTemp),
          gitDir: gitDirOf(scope.worktree),
        }),
        env: env(paths),
      };
    },
    wrapAgent(paths, launch) {
      const temp = join(launch.dir, "tmp");
      const prefix = join(launch.dir, "confine.sh");
      mkdirSync(temp, { recursive: true });
      const argv = enter(
        scopeOf(paths, {
          claudeTemp: realPath(temp),
          readableFolders: [
            SHELL_SNAPSHOTS,
            ownSessions(realPath(paths.worktree)),
          ].map((name) => join(realPath(launch.loginDir), name)),
        }),
      );
      writeFileSync(
        prefix,
        prefixScript(argv, { ...env(paths), ...launch.env }),
      );
      chmodSync(prefix, 0o700);
      return {
        CLAUDE_CODE_SHELL_PREFIX: prefix,
        CLAUDE_CODE_TMPDIR: temp,
        AFK_CONFINEMENT_CANARY: canary,
      };
    },
    async prepare(paths, author) {
      await mkdir(cacheDir, { recursive: true });
      await mkdir(paths.home, { recursive: true });
      await makeOwnFolder(paths.outputs);
      await writeFile(canary, "");
      const result = await runCommandResult(
        wrap(paths, [
          "/bin/sh",
          "-c",
          CHECK,
          "afk-check",
          canary,
          join(cacheDir, CANARY),
          ...prepareHomeArgv(options.home, author),
        ]),
        {
          cwd: paths.worktree,
          env: { HOME: paths.home },
          timeoutMs: CHECK_TIMEOUT_MS,
        },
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
