// 契約の確かめが読む2つの相手(本物の gh と偽の gh)への入口を作る。

import { join } from "node:path";

import type { ProcessRegistry } from "@/server/infrastructure/process/process-registry";

import { createReadAdapters } from "./adapters";
import { createFakeWorld } from "./fake-world";
import { runPlan } from "./plan";
import { createReadRunner, placeGuard, type ReadResult } from "./run-reads";

/** 読み出しに共通の道具。`log` は、アダプターが失敗を書く先。 */
type ReaderOptions = {
  readonly registry: ProcessRegistry;
  readonly log: (message: string) => void;
};

/**
 * 中継ぎと、それを gh として動かすアダプターと、結果を控える道具を作る。
 *
 * @param folder 中継ぎと控えの置き場。なければ作る。
 * @param gh 中継ぎが呼び出しを渡す先の gh。
 * @param options 読み出しに共通の道具。
 * @returns アダプターと、結果を控える道具を新しく作る関数。
 */
export function readerOf(folder: string, gh: string, options: ReaderOptions) {
  const guard = placeGuard(folder, gh);
  const adapters = createReadAdapters({
    command: guard.command,
    workDir: folder,
    ...options,
  });
  return { adapters, newRunner: () => createReadRunner(guard.captureDir) };
}

/**
 * 偽の GitHub を作り、すべての読み出しを偽の gh に流す。
 *
 * @param root 置き場。中に `fake-world` と `fake` を作る。消すのは呼び出し側である。
 * @param options 読み出しに共通の道具。
 * @returns 読み出しごとの結果。
 */
export async function readFake(
  root: string,
  options: ReaderOptions,
): Promise<readonly ReadResult[]> {
  const world = await createFakeWorld(join(root, "fake-world"));
  const reader = readerOf(join(root, "fake"), world.gh, options);
  const runner = reader.newRunner();
  await runPlan(reader.adapters, world.picks, runner);
  return runner.results;
}
