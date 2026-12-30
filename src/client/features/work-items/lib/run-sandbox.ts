import type {
  ContainerUsage,
  Run,
  RunSandbox,
  WorkItemStatus,
} from "@/shared/api-types";
import { containersNoteOf, sandboxMemoryText } from "@/shared/sandbox-text";

/**
 * 回の中身に、VM の様子を出しうるか。
 *
 * VM が残るのは、進行中と、続きを待つ間だけである。ほかの回では、サーバーに聞かない。
 *
 * @param run 回の実行。
 * @param itemStatus タスクの状態。
 * @param newest 一番新しい回か。前の回の VM は、一番新しい回が引き継いでいる。
 */
export function mayUseSandbox(
  run: Pick<Run, "result">,
  itemStatus: WorkItemStatus,
  newest: boolean,
): boolean {
  if (!newest) return false;
  return (
    run.result === "running" ||
    run.result === "paused" ||
    itemStatus === "awaiting_input"
  );
}

/** VM の箱に出すもの。`fact` は見出しの右、`note` は並びの下に置く。 */
export type SandboxView = {
  readonly fact: string | undefined;
  readonly containers: readonly ContainerUsage[];
  readonly note: string | undefined;
};

/**
 * VM の様子を、箱に出すものにする。
 *
 * @param sandbox VM の様子。
 */
export function sandboxViewOf(sandbox: RunSandbox): SandboxView {
  if (sandbox.state === "stopped") {
    return {
      fact: undefined,
      containers: [],
      note: "続けると、同じ VM を使います",
    };
  }
  const usage = sandbox.state === "running" ? sandbox.usage : null;
  if (usage === null)
    return { fact: undefined, containers: [], note: undefined };
  return {
    fact: usage.memory === null ? undefined : sandboxMemoryText(usage.memory),
    containers: usage.containers ?? [],
    note: containersNoteOf(usage),
  };
}

const TROUBLED: ReadonlySet<ContainerUsage["state"]> = new Set([
  "unhealthy",
  "restarting",
  "failed",
]);

/**
 * コンテナが、うまく動いていないか。文の色を分けるために使う。
 *
 * @param state コンテナの様子。
 */
export function isTroubled(state: ContainerUsage["state"]): boolean {
  return TROUBLED.has(state);
}
