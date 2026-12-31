import { constants } from "node:fs";
import {
  type FileHandle,
  lstat,
  mkdir,
  open,
  readdir,
  realpath,
  rename,
  rm,
} from "node:fs/promises";
import { basename, dirname, join } from "node:path";

import { z } from "zod";

import type { ScreenshotFiles } from "@/server/application/ports/screenshot-files";
import {
  isUsableScreenshot,
  SCREENSHOT_LIMITS,
} from "@/server/domain/screenshots";

// コマンドが、画像より先に書く、画面の一覧。
const LIST_NAME = "screens.json";

const listSchema = z.object({
  screens: z.array(z.object({ name: z.string() })),
});

// 開いたファイルが、本物のフォルダの中の、その名前のファイルかを答える。
// 開くときに断れるのは、ファイルそのもののリンクだけである。フォルダが、よその場所へのリンクに替わっていることがあるので、実際のパスで確かめる。
async function isInPlace(
  file: FileHandle,
  folder: string,
  name: string,
): Promise<boolean> {
  const place = join(await realpath(dirname(folder)), basename(folder), name);
  if ((await realpath(join(folder, name))) !== place) return false;
  const [opened, there] = await Promise.all([file.stat(), lstat(place)]);
  return opened.dev === there.dev && opened.ino === there.ino;
}

// 上限までの、普通のファイルを読む。確かめられなければ undefined。
async function readInPlace(
  folder: string,
  name: string,
  maxBytes: number,
): Promise<Uint8Array<ArrayBuffer> | undefined> {
  let file: FileHandle | undefined;
  try {
    file = await open(
      join(folder, name),
      constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
    );
    const stats = await file.stat();
    if (!stats.isFile() || stats.size > maxBytes) return undefined;
    if (!(await isInPlace(file, folder, name))) return undefined;
    // 確かめた大きさだけを読む。読む間に伸びても、上限を超えて読まない。短くなれば、中身の確かめで断る。
    const buffer = new Uint8Array(stats.size);
    const { bytesRead } = await file.read(buffer, 0, stats.size, 0);
    return buffer.subarray(0, bytesRead);
  } catch {
    return undefined;
  } finally {
    await file?.close();
  }
}

async function remove(path: string): Promise<void> {
  await rm(path, { recursive: true, force: true });
}

// フォルダの中の、挙げた名前のほかを消す。消せないものがあっても、残りを消してから、例外を投げる。
async function removeOthers(
  folder: string,
  names: readonly string[],
): Promise<void> {
  const failures: unknown[] = [];
  for (const entry of await readdir(folder)) {
    if (names.includes(entry)) continue;
    try {
      await remove(join(folder, entry));
    } catch (error) {
      failures.push(error);
    }
  }
  if (failures.length > 0) {
    throw new AggregateError(
      failures,
      `Could not remove ${failures.length} of the files`,
    );
  }
}

/**
 * 残す画像を選ぶ間だけ、画像のフォルダを移しておく場所を決める。
 *
 * 実行の場所の外の、すぐ隣である。撮影のコマンドは、囲いでも VM でも、ここに書けない。
 *
 * @param runFolder 実行の場所の絶対パス。
 */
export function screenshotsAsidePath(runFolder: string): string {
  return `${runFolder}.screenshots`;
}

// 移したまま止まった残りも、一緒に消す。
async function clear(folder: string): Promise<void> {
  await remove(folder);
  await remove(screenshotsAsidePath(dirname(folder)));
}

/**
 * 撮影のコマンドが書いた画像を、確かめ、消し、読む口を作る。
 *
 * @returns 画像のファイルの ports。
 */
export function createScreenshotFiles(): ScreenshotFiles {
  return {
    async prepare(folder) {
      await clear(folder);
      await mkdir(folder, { mode: 0o700 });
    },
    clear,
    async keepOnly(folder, names) {
      // 残ったコマンドが、消す途中でフォルダをリンクに差し替えると、リンクの先のファイルを消してしまう。
      // 差し替えられない場所へ移してから、確かめて消す。
      const aside = screenshotsAsidePath(dirname(folder));
      await remove(aside);
      await rename(folder, aside);
      try {
        if (!(await lstat(aside)).isDirectory()) return;
        try {
          await removeOthers(aside, names);
        } finally {
          // 消せないものがあっても、残す画像は失わない。
          await remove(folder);
          await rename(aside, folder);
        }
      } finally {
        await remove(aside);
      }
    },
    async readNames(folder) {
      const data = await readInPlace(
        folder,
        LIST_NAME,
        SCREENSHOT_LIMITS.listBytes,
      );
      if (data === undefined) return undefined;
      try {
        const list = listSchema.safeParse(
          JSON.parse(new TextDecoder().decode(data)),
        );
        return list.data?.screens.map(({ name }) => name);
      } catch {
        return undefined;
      }
    },
    async readImage(folder, name) {
      const data = await readInPlace(
        folder,
        name,
        SCREENSHOT_LIMITS.imageBytes,
      );
      return data !== undefined && isUsableScreenshot(data) ? data : undefined;
    },
  };
}
