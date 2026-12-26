import { mkdir, rm, writeFile } from "node:fs/promises";
import { dirname } from "node:path";

import type { RunImageFiles } from "@/server/application/ports/run-image-files";

/**
 * 作業項目の画像を、実行のフォルダに書き、消す口を作る。
 *
 * @returns 画像のファイルの ports。
 */
export function createRunImageFiles(): RunImageFiles {
  return {
    async write(path, data) {
      await mkdir(dirname(path), { recursive: true, mode: 0o700 });
      // ないときだけ作る。同じ場所にリンクが置かれていても、リンクの先を書き換えないため。
      await writeFile(path, data, { flag: "wx", mode: 0o600 });
    },
    async clear(dir) {
      await rm(dir, { recursive: true, force: true });
    },
  };
}
