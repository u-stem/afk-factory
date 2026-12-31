import { existsSync, readdirSync, renameSync } from "node:fs";
import { chmod, readdir, rm } from "node:fs/promises";
import { dirname, join } from "node:path";

import type { RunFolders } from "@/server/application/ports/run-folders";
import {
  confinedHomePath,
  outputsPath,
  workTreePath,
} from "@/server/application/run-paths";
import { makeOwnFolder } from "@/server/infrastructure/own-folder";
import { screenshotsAsidePath } from "@/server/infrastructure/screenshot-files";

// 実行の ID は UUID。ほかの形の値で、実行の場所の外を消さないよう確かめる。
const RUN_ID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// フォルダと、その中のフォルダを、中身を消せるようにする。リンクの先には触れない。
async function openFolders(folder: string): Promise<void> {
  await chmod(folder, 0o700);
  for (const entry of await readdir(folder, { withFileTypes: true })) {
    if (entry.isDirectory()) await openFolders(join(folder, entry.name));
  }
}

// フォルダを、中身ごと消す。Go は、取り寄せたモジュールのフォルダを書けないようにするので、消せなければ、書けるようにしてからもう1度消す。
async function removeTree(folder: string): Promise<void> {
  const options = { recursive: true, force: true };
  try {
    await rm(folder, options);
  } catch {
    await openFolders(folder);
    await rm(folder, options);
  }
}

// 外したホームの名前の、先頭。消せずに残っても、次のホームを外せるよう、後ろに毎回違う値を付ける。
const HOME_ASIDE = "home.removing-";

// ホームの名前を替えて、使われないようにする。すぐ終わるので、着手を待たせない。
// 囲いの中で動き続けているコマンドがあっても、替えた名前の下には書けない。
function setAside(home: string): void {
  if (!existsSync(home)) return;
  renameSync(home, join(dirname(home), `${HOME_ASIDE}${crypto.randomUUID()}`));
}

/**
 * 実行の場所を `rm` で消す `RunFolders` を作る。
 *
 * @param options `runsDir` は、実行の場所を置くフォルダの絶対パス。
 * @returns 実行の場所の ports。UUID の形でない ID には、パスを返さず、何も消さずに例外を投げる。
 */
export function createRunFolders(options: {
  readonly runsDir: string;
}): RunFolders {
  const dirs = { runs: options.runsDir };
  const path = (runId: string) => {
    if (!RUN_ID.test(runId)) throw new Error(`Invalid run id: ${runId}`);
    return join(options.runsDir, runId);
  };
  return {
    path,
    async create(runId) {
      const folder = path(runId);
      await makeOwnFolder(outputsPath(dirs, runId));
      return folder;
    },
    async remove(runId) {
      const folder = path(runId);
      setAside(confinedHomePath(dirs, runId));
      await removeTree(folder);
      // 画像を選ぶ途中で止まり、再開もされなかった実行は、画像が隣に残っている。
      await rm(screenshotsAsidePath(folder), { recursive: true, force: true });
    },
    dropHome(ownerId) {
      path(ownerId);
      setAside(confinedHomePath(dirs, ownerId));
    },
    async removeUnusedHomes() {
      if (!existsSync(dirs.runs)) return;
      const failures: unknown[] = [];
      for (const runId of readdirSync(dirs.runs)) {
        if (!RUN_ID.test(runId)) continue;
        // 確かめてから名前を替えるまで、待ちを挟まない。その間に同じ実行が始まると、新しいホームを消してしまうため。
        if (!existsSync(workTreePath(dirs, runId))) {
          setAside(confinedHomePath(dirs, runId));
        }
        for (const name of readdirSync(path(runId))) {
          if (!name.startsWith(HOME_ASIDE)) continue;
          try {
            await removeTree(join(path(runId), name));
          } catch (error) {
            failures.push(error);
          }
        }
      }
      if (failures.length > 0) {
        throw new AggregateError(
          failures,
          `${failures.length} home(s) could not be removed`,
        );
      }
    },
  };
}
