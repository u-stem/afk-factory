/**
 * 眠っている偽の claude と偽の caffeinate が、サーバーを止めた後に残っていないかを確かめ、残っていれば止める。
 *
 * ui-check と e2e が使う。偽物は、起動のたびに、自分の pid を名前にしたファイルを置き場に置く(`fakes.ts`)。
 */

import { existsSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";

import type { Fakes } from "@tools/ui-check/fakes";

// サーバーを止めた後に、眠っていた偽の claude と偽の caffeinate が消えるのを待つ時間。
const SLEEPER_STOP_MS = 5_000;

// 眠っている偽物。起動のたびに、自分の pid を名前にしたファイルを `folder` に置く。
type Sleeper = { readonly name: string; readonly folder: string };

function sleepers(fakes: Fakes): readonly Sleeper[] {
  return [
    { name: "claude", folder: join(fakes.claudeState, "sleeping") },
    { name: "caffeinate", folder: fakes.caffeinateState },
  ];
}

// 眠っている偽物が書いた pid。
function sleepingPids(sleeper: Sleeper): number[] {
  return existsSync(sleeper.folder)
    ? readdirSync(sleeper.folder).map(Number)
    : [];
}

/**
 * プロセスが生きているかを答える。
 *
 * @param pid 調べるプロセスの ID。
 */
export function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/**
 * 眠っている偽の claude の pid を読む。起動のたびに足され、止まったと確かめて消すまで残る。
 *
 * @param fakes 書き出した偽物。
 */
export function sleepingClaudePids(fakes: Fakes): number[] {
  return sleepingPids({
    name: "claude",
    folder: join(fakes.claudeState, "sleeping"),
  });
}

/**
 * 眠っている偽の caffeinate の pid を読む。起動のたびに足され、止まったと確かめて消すまで残る。
 *
 * @param fakes 書き出した偽物。
 */
export function sleepingCaffeinatePids(fakes: Fakes): number[] {
  return sleepingPids({ name: "caffeinate", folder: fakes.caffeinateState });
}

/**
 * pid のプロセスが、すべて終わるのを待つ。
 *
 * @param pids 待つプロセスの ID。
 * @returns 時間内に終わらなかったプロセスの ID。すべて終われば空。
 */
export async function waitForExit(pids: readonly number[]): Promise<number[]> {
  const deadline = performance.now() + SLEEPER_STOP_MS;
  while (pids.some(isAlive) && performance.now() < deadline) {
    await Bun.sleep(100);
  }
  return pids.filter(isAlive);
}

/**
 * サーバーを止めた後に、眠っていた偽の claude と偽の caffeinate が残っていないことを確かめる。
 *
 * サーバーは、エージェントと caffeinate をプロセスグループごと止める。その止め方が効いているかを、ここで確かめる。
 * どちらも、流れの中で一度は起動しているはず。1つも起動していなければ、確かめられないので失敗にする。
 *
 * @param fakes 書き出した偽物。
 * @throws 起動した形跡がないか、止まらずに残っているものがあるとき。
 */
export async function assertSleepersStopped(fakes: Fakes): Promise<void> {
  for (const sleeper of sleepers(fakes)) {
    const pids = sleepingPids(sleeper);
    if (pids.length === 0) {
      throw new Error(`No fake ${sleeper.name} was left running`);
    }
    const alive = await waitForExit(pids);
    if (alive.length > 0) {
      throw new Error(
        `Fake ${sleeper.name} outlived the server: ${alive.join(", ")}`,
      );
    }
    for (const pid of pids) forgetSleeper(sleeper, pid);
  }
}

// 眠っている偽物が書いた pid のファイルを消す。止まったと確かめた pid にだけ使う。
// 消しておくと、後で同じ pid が別のプロセスに使われても、そこへシグナルを送らない。
function forgetSleeper(sleeper: Sleeper, pid: number): void {
  rmSync(join(sleeper.folder, String(pid)), { force: true });
}

/**
 * 失敗で抜けたときに、残った偽の claude と偽の caffeinate をプロセスグループごと止める。
 *
 * シグナルは、まだ生きている pid にだけ送る。止まったと確かめた pid は、ファイルを消す。
 *
 * @param fakes 書き出した偽物。
 */
export async function killSleepers(fakes: Fakes): Promise<void> {
  const found = sleepers(fakes).flatMap((sleeper) =>
    sleepingPids(sleeper).map((pid) => ({ sleeper, pid })),
  );
  for (const { pid } of found) {
    if (!isAlive(pid)) continue;
    try {
      process.kill(-pid, "SIGKILL");
    } catch {
      // 確かめた後に止まっていれば、止める相手がいないだけなので無視する。
    }
  }
  await waitForExit(found.map(({ pid }) => pid));
  for (const { sleeper, pid } of found) {
    if (!isAlive(pid)) forgetSleeper(sleeper, pid);
  }
}
