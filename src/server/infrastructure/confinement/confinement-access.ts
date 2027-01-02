import { dirname, join } from "node:path";

import {
  type ConfinementScope,
  GIT_SETTINGS,
  GIT_WORKTREE_SETTINGS,
  OUTSIDE_TEMP,
  SHARED_TEMP,
  TOOL_FOLDERS,
} from "@/server/infrastructure/confinement/confinement-profile";

/** 1つの場所の権限。`write` は、読み書きできる。 */
export type FileAccess = "deny" | "read" | "write";

// DB の隣に作るファイルの名前の終わり。SQLite のものと、サーバーの錠(`database-lock.ts`)である。
const DATABASE_SUFFIXES = [
  "",
  "-wal",
  "-shm",
  "-journal",
  ".lock",
  ".lock.json",
];

/**
 * 囲いの決まり(`confinementProfile`)と同じ守りを、パスごとの権限で表す。
 *
 * 自分で囲いを持つエージェント(codex)に渡すため。codex が動かすコマンドは、`sandbox-exec` を重ねて使えない。
 * 細かいパスの権限が、広いパスの権限に勝つ前提である。書かない場所は、読むだけにする前提である。
 *
 * パスで表せないので、次の点が `confinementProfile` と違う。
 * - 名前の形で断る場所は、今あるものだけを断る。`scope` を作った後に増えたものは、断れない
 * - DB の隣のファイルは、知っている名前だけを断る
 * - 置き場の途中のフォルダは、名前の一覧も読めない
 *
 * @param scope 決まりを作る材料。`claudeTemp` と `deniedPorts` は使わない。
 * @param seen 今あるもの。`homeEntries` は利用者のホームの直下の名前、`tempEntries` は共用の一時フォルダの直下の名前。
 *   `gitDir` は、複製の中の、この作業のフォルダの git の置き場。
 * @returns パスごとの権限。
 */
export function confinementAccess(
  scope: ConfinementScope,
  seen: {
    readonly homeEntries: readonly string[];
    readonly tempEntries: readonly string[];
    readonly gitDir: string;
  },
): ReadonlyMap<string, FileAccess> {
  const { userHome, worktree, clone, databaseFiles } = scope;
  const { gitDir } = seen;
  const files = new Map<string, FileAccess>();
  const set = (access: FileAccess, paths: readonly string[]) => {
    for (const path of paths) files.set(path, access);
  };
  const outside = new RegExp(OUTSIDE_TEMP);
  set(
    "read",
    seen.tempEntries
      .map((name) => join(SHARED_TEMP, name))
      .filter((path) => outside.test(path)),
  );
  set(
    "deny",
    seen.homeEntries
      .filter((name) => !name.startsWith(".") && !TOOL_FOLDERS.includes(name))
      .map((name) => join(userHome, name)),
  );
  set("deny", [
    // 履歴などのファイルを、`/dev/null` へのリンクにする人がいる。たどった先を断ると、どのコマンドも動かない。
    ...scope.privatePaths.filter((path) => !path.startsWith("/dev/")),
    ...scope.dataFolders,
  ]);
  set("read", [...scope.runFolders, ...scope.readableFolders]);
  set("write", [
    ...scope.systemTempFolders,
    worktree,
    clone,
    scope.home,
    scope.outputs,
    scope.cacheDir,
  ]);
  set(
    "read",
    scope.systemTempFolders.map((folder) => join(folder, "xcrun_db")),
  );
  // この作業のフォルダの置き場だけに書かせる。codex は、名指ししない git の置き場に書かせないので、コミットもできない。
  set("read", [join(clone, "worktrees")]);
  set("write", [gitDir]);
  set("read", [
    join(worktree, ".git"),
    ...GIT_SETTINGS.map((name) => join(clone, name)),
    ...GIT_WORKTREE_SETTINGS.map((name) => join(gitDir, name)),
  ]);
  set(
    "deny",
    databaseFiles.flatMap((file) => [
      ...DATABASE_SUFFIXES.map((suffix) => `${file}${suffix}`),
      join(dirname(file), "backups"),
    ]),
  );
  return files;
}
