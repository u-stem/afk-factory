import type {
  ContainerUsage,
  RunSandbox,
  SandboxUsage,
} from "@/shared/api-types";
import { formatByteSize } from "@/shared/byte-size";

/** コンテナの様子の文。画面と CLI が同じものを使う。 */
export const CONTAINER_STATE_LABELS: Readonly<
  Record<ContainerUsage["state"], string>
> = {
  starting: "起動中",
  running: "動作中",
  unhealthy: "異常",
  restarting: "再起動中",
  finished: "終了",
  failed: "失敗",
  stopped: "停止中",
};

/** 実行が使う VM の様子の文。 */
export const SANDBOX_STATE_LABELS: Readonly<
  Record<RunSandbox["state"], string>
> = { making: "用意しています", running: "動作中", stopped: "停止中" };

/**
 * VM のメモリの文を作る(`メモリ 1.2 GB / 8.6 GB`)。
 *
 * @param memory 使っている分と、割り当てた分(バイト)。
 */
export function sandboxMemoryText(
  memory: NonNullable<SandboxUsage["memory"]>,
): string {
  return `メモリ ${formatByteSize(memory.used)} / ${formatByteSize(memory.total)}`;
}

/**
 * コンテナの並びの代わりか、並びの下に添える文を決める。
 *
 * @param usage 動いている VM の中の様子。中を読めなければ null。
 * @returns 添える文。並びだけで足りれば undefined。
 */
export function containersNoteOf(
  usage: Pick<SandboxUsage, "containers" | "omittedContainers"> | null,
): string | undefined {
  if (usage === null || usage.containers === null) {
    return "Docker の様子を読めません";
  }
  if (usage.containers.length === 0) return "コンテナはありません";
  return usage.omittedContainers > 0
    ? `ほか${usage.omittedContainers}件`
    : undefined;
}
