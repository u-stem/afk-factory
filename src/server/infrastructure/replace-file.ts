import { rm, writeFile } from "node:fs/promises";

/**
 * ファイルを、新しく作り直す。
 *
 * 先に消し、ないときだけ作る。同じ場所にリンクが置かれていても、リンクの先を書き換えないためである。
 *
 * @param path ファイルの絶対パス。フォルダは先にあること。
 * @param text 書く文。
 */
export async function replaceFile(path: string, text: string): Promise<void> {
  await rm(path, { force: true });
  await writeFile(path, text, { flag: "wx" });
}
