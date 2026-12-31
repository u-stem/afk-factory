import { lstat, mkdir } from "node:fs/promises";

/**
 * 囲いか VM の中から書かせるフォルダを作る。あれば、そのまま使う。
 *
 * リンクに替わっていれば断る。たどって見せると、リンクの先まで書かせてしまうため。
 *
 * @param path フォルダの絶対パス。
 * @throws 作れないか、本物のフォルダでなければ。
 */
export async function makeOwnFolder(path: string): Promise<void> {
  await mkdir(path, { recursive: true });
  if (!(await lstat(path)).isDirectory()) {
    throw new Error(`${path} is a link, not a folder`);
  }
}
