import { lstat, mkdir, readdir, rm } from "node:fs/promises";
import { join } from "node:path";

import type { IdGenerator } from "@/server/application/ports/id-generator";
import type {
  ScratchSpace,
  ScratchSpaces,
} from "@/server/application/ports/scratch-spaces";
import { READINESS_SCRATCH_STALE_MS } from "@/server/domain/work-item-readiness";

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
      // 置き場は、なければ作る。確かめごとのフォルダは、再帰なしで作る。
      // すでにある名前なら失敗し、ほかのものの上で動き出さない。
      await mkdir(options.dir, { recursive: true, mode: 0o700 });
      await mkdir(dir, { mode: 0o700 });
      return {
        dir,
        logFile: join(dir, "agent.jsonl"),
        remove: () => rm(dir, { recursive: true, force: true }),
      };
    },
  };
}

// 生成した ID(UUID)の形の名前。置き場の、確かめごとのフォルダだけが、この形である。
const GENERATED_NAME =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/**
 * 置き場に残った、古い確かめのフォルダを消す。
 *
 * 前に動いていたサーバーが、確かめの途中で落ちると、使い捨ての場所が残る。起動のときに、残りを片付ける。
 * 消すのは、生成した ID の形の名前で、実際のフォルダ(リンクではない)で、更新が `READINESS_SCRATCH_STALE_MS` より古いものだけである。
 * 開発のサーバーは、置き場を分け合うので、ほかのサーバーが今使っているフォルダを消さないよう、新しいものは残す。
 * 置き場そのものは消さない。置き場がリンクなら、先を辿らず、何もしない。
 *
 * @param dir 置き場の絶対パス。ないときは作る。
 * @param now 今の時刻。フォルダの古さを決める。
 */
export async function clearScratchSpaces(
  dir: string,
  now: Date,
): Promise<void> {
  await mkdir(dir, { recursive: true, mode: 0o700 });
  if (!(await lstat(dir)).isDirectory()) return;
  for (const name of await readdir(dir)) {
    if (!GENERATED_NAME.test(name)) continue;
    const path = join(dir, name);
    // lstat は、リンクを辿らない。リンクは、フォルダとして数えない。
    const stat = await lstat(path);
    if (!stat.isDirectory()) continue;
    if (now.getTime() - stat.mtimeMs <= READINESS_SCRATCH_STALE_MS) continue;
    await rm(path, { recursive: true, force: true });
  }
}
