import type { RunSandbox } from "@/server/application/ports/run-sandbox";
import type { SandboxUsageReader } from "@/server/application/ports/sandbox-usage-reader";
import { sandboxNameOf } from "@/server/domain/run-place";
import type { SandboxUsage } from "@/server/domain/sandbox-usage";

/**
 * 実行が使う VM の様子。
 *
 * - `making`: 用意している(作っているか、起こしている)
 * - `running`: 動いている。`usage` は、中を読めなければ null
 * - `stopped`: 止めて残してある。続きが、同じ VM を使う
 */
export type RunSandboxStatus =
  | { readonly state: "making" }
  | { readonly state: "running"; readonly usage: SandboxUsage | null }
  | { readonly state: "stopped" };

/** VM の様子を読むのに要るもの。`turn` は、VM の名前ごとに仕事を1つずつ流す錠。順番が来るのを待ちきれなければ、流さずに undefined を返す。 */
export type RunSandboxReads = {
  readonly sandbox: Pick<RunSandbox, "list">;
  readonly usage: SandboxUsageReader;
  readonly turn: <T>(
    name: string,
    task: () => Promise<T>,
  ) => Promise<T | undefined>;
};

/**
 * 実行が使う VM の様子を読む。
 *
 * 動いている VM の中は、片付けと同じ錠を通して読む。読む途中で片付けが止めると、読むコマンドが、止めた VM を起こすためである。
 *
 * @param deps VM の一覧と中の読み口と、錠。
 * @param ownerId 作業のフォルダを持つ実行の ID(`workTreeOwnerId`)。
 * @param working タスクが今進行中かを読む関数。進行中なら、動いていない VM は、これから動く。錠を待つ間に変わりうるので、使うたびに読む。
 * @param listed 読み始めている VM の一覧。省くと、今読む。錠を取った後は、いつも読み直す。
 * @returns VM の様子。VM がなければ null。一覧を読めないか、錠を待ちきれなければ `unreadable`。
 */
export async function readRunSandboxStatus(
  deps: RunSandboxReads,
  ownerId: string,
  working: () => boolean,
  listed: ReturnType<RunSandboxReads["sandbox"]["list"]> = deps.sandbox.list(),
): Promise<RunSandboxStatus | null | "unreadable"> {
  const name = sandboxNameOf(ownerId);
  const restingOf = (
    sandboxes: Awaited<typeof listed>,
  ): RunSandboxStatus | null | "unreadable" | undefined => {
    if (sandboxes === undefined) return "unreadable";
    const found = sandboxes.find((one) => one.name === name);
    if (found?.running === true) return undefined;
    if (working()) return { state: "making" };
    return found === undefined ? null : { state: "stopped" };
  };
  const resting = restingOf(await listed);
  if (resting !== undefined) return resting;
  const read = await deps.turn(name, async () => {
    // 錠を待つ間に、片付けが止めたかもしれない。
    const stopped = restingOf(await deps.sandbox.list());
    if (stopped !== undefined) return stopped;
    const usage = (await deps.usage.read(name)) ?? null;
    return { state: "running" as const, usage };
  });
  return read === undefined ? "unreadable" : read;
}
