import { mkdir, rm } from "node:fs/promises";
import { join } from "node:path";

import type { IdGenerator } from "@/server/application/ports/id-generator";
import type {
  ScratchSpace,
  ScratchSpaces,
} from "@/server/application/ports/scratch-spaces";

/**
 * 置き場の下に、確かめごとのフォルダを作る `ScratchSpaces` を作る。
 *
 * @param options `dir` は、場所を置くフォルダの絶対パス。`ids` は、場所の名前に使う ID を作る。
 * @returns 作業の場所の ports。フォルダは、本人だけが読み書きできる権限(0700)で作る。
 */
export function createScratchSpaces(options: {
  readonly dir: string;
  readonly ids: IdGenerator;
}): ScratchSpaces {
  return {
    async open(): Promise<ScratchSpace> {
      const dir = join(options.dir, options.ids.generate());
      await mkdir(dir, { recursive: true, mode: 0o700 });
      return {
        dir,
        logFile: join(dir, "agent.jsonl"),
        remove: () => rm(dir, { recursive: true, force: true }),
      };
    },
  };
}

/**
 * 置き場の中身を、すべて消す。
 *
 * 前に動いていたサーバーが、確かめの途中で落ちると、使い捨ての場所が残る。起動のときに、まとめて消す。
 * 確かめは、1つのサーバーの中でだけ動くので、起動の時点で、使われている場所はない。
 *
 * @param dir 場所を置くフォルダの絶対パス。ないときは何もしない。フォルダ自身は残す。
 */
export async function clearScratchSpaces(dir: string): Promise<void> {
  await rm(dir, { recursive: true, force: true });
  await mkdir(dir, { recursive: true, mode: 0o700 });
}
