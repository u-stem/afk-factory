import { stat, statfs } from "node:fs/promises";

import type {
  DataLocation,
  DataLocationSource,
} from "@/server/application/ports/data-location";

const IN_MEMORY = ":memory:";

// WAL モードの DB が、本体のほかに持つファイル。DB の量は、3つの合計である。
const SIDE_FILE_SUFFIXES = ["-wal", "-shm"] as const;

function isNotFound(error: unknown): boolean {
  return error instanceof Error && "code" in error && error.code === "ENOENT";
}

// ファイルの大きさ。読めなければ null。`missingIsZero` が真なら、ないファイルは 0 とする(`-wal` と `-shm` は、ないことが普通である)。
async function sizeOf(
  path: string,
  missingIsZero: boolean,
): Promise<number | null> {
  try {
    return (await stat(path)).size;
  } catch (error) {
    return missingIsZero && isNotFound(error) ? 0 : null;
  }
}

// DB の本体と `-wal` と `-shm` の合計。どれか1つでも読めなければ、合計を言えないので null。
async function databaseBytes(path: string): Promise<number | null> {
  const sizes = await Promise.all([
    sizeOf(path, false),
    ...SIDE_FILE_SUFFIXES.map((suffix) => sizeOf(`${path}${suffix}`, true)),
  ]);
  let total = 0;
  for (const size of sizes) {
    if (size === null) return null;
    total += size;
  }
  return total;
}

// フォルダのあるディスクの、使える空き(バイト)。root でない利用者が使える分(`bavail`)を数える。読めなければ null。
async function freeBytesOf(path: string): Promise<number | null> {
  try {
    const { bavail, bsize } = await statfs(path);
    return bavail * bsize;
  } catch {
    return null;
  }
}

/**
 * データの場所を読む `DataLocationSource` を作る。
 *
 * 読むのは、3つのファイルの大きさ(`stat`)と、ディスクの空き(`statfs`)だけである。フォルダの中は辿らない。
 * 読むたびに測り直す。呼ぶ側が、使い回すかを決める。
 *
 * @param options `databasePath` は、DB のファイルの絶対パスか `:memory:`。`workspaceDir` は、`repos/` などを置くフォルダの絶対パス。
 * @returns データの場所を読む ports の実装。
 */
export function createDataLocationSource(options: {
  readonly databasePath: string;
  readonly workspaceDir: string;
}): DataLocationSource {
  return {
    async read(): Promise<DataLocation> {
      const inMemory = options.databasePath === IN_MEMORY;
      const [bytes, freeBytes] = await Promise.all([
        inMemory ? null : databaseBytes(options.databasePath),
        freeBytesOf(options.workspaceDir),
      ]);
      return {
        database: { path: inMemory ? null : options.databasePath, bytes },
        workspace: { path: options.workspaceDir },
        freeBytes,
      };
    },
  };
}
