import { mkdir, rm } from "node:fs/promises";
import { join } from "node:path";

import type { IdGenerator } from "@/server/application/ports/id-generator";
import type {
  ScratchSpace,
  ScratchSpaces,
} from "@/server/application/ports/scratch-spaces";
import { JUDGEMENT_SCRATCH_STALE_MS } from "@/server/domain/judgement-scratch";
import { removeStaleFolders } from "@/server/infrastructure/stale-folders";

/**
 * 置き場の下に、判断ごとのフォルダを作る `ScratchSpaces` を作る。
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
      // 置き場は、なければ作る。判断ごとのフォルダは、再帰なしで作る。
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

// 生成した ID(UUID)の形の名前。置き場の、判断ごとのフォルダだけが、この形である。
const GENERATED_NAME =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/**
 * 置き場に残った、古い判断のフォルダを消す。残し方は `removeStaleFolders` と同じである。
 *
 * @param dir 置き場の絶対パス。ないときは作る。
 * @param now 今の時刻。フォルダの古さを決める。
 */
export async function clearScratchSpaces(
  dir: string,
  now: Date,
): Promise<void> {
  await removeStaleFolders(dir, {
    names: GENERATED_NAME,
    staleMs: JUDGEMENT_SCRATCH_STALE_MS,
    now,
  });
}
