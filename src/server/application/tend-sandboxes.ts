import {
  listOccupiedRuns,
  workTreeOwnerOf,
} from "@/server/application/occupied-runs";
import type { RunRepository } from "@/server/application/ports/run-repository";
import type {
  RunSandbox,
  SandboxInfo,
} from "@/server/application/ports/run-sandbox";
import type { RunSandboxRecords } from "@/server/application/ports/run-sandbox-records";
import type { RunControl } from "@/server/application/run-control";
import { workTreeOwnerId } from "@/server/domain/run";
import { sandboxNameOf } from "@/server/domain/run-place";
import type { WorkItem } from "@/server/domain/work-item";

export type TendSandboxes = () => Promise<void>;

/**
 * 実行を閉じ込める VM を見回り、要らなくなったものを止めるか消すユースケースを作る。
 *
 * 実行の終わりは十数か所にあり、流れの外で終わるもの(中止、PR のマージなど)もある。
 * 終わりごとに VM を片付けると漏れるので、実行とタスクの今の状態だけから、VM ごとに決める。
 *
 * - 実行の流れが動いているか、タスクが進行中: 触れない
 * - 一時停止か、入力待ち: 止める。続きが、同じ VM を使うため
 * - ほか(終わった、やり直した、中止した、削除した): 消して、控えも消す
 *
 * 流れが動いている VM を止めないのは、コマンドの後始末が、止めた VM を起こし直すためでもある。
 * 中止と削除は、元に戻せる間でも消す。1台が数 GB を使うためである。
 * 作業のフォルダは残るので、元に戻した後は、新しい VM で続けられる。失うのは、会話の続きと、サービスのデータである。
 *
 * 見るのは、控えのある VM だけである。ほかの VM は、利用者か、別のサーバーのものかもしれないので、触れない。
 * VM ごとに順番(`turn`)を待ってから決める。待つ間に再開した実行の VM を、止めないためである。
 * 1つの失敗で、ほかの VM の片付けを止めない。失敗したものは、次の回にまた試す。
 * 続く失敗は、初めの1回だけ記録する。見回りのたびに記録すると、1台の失敗だけで、内部エラーの急増に見えるため。
 * 一覧を読めなければ、`sbx` を使えないので、その回は何もしない。
 *
 * @param deps VM の控え、VM を操作する ports、VM の名前ごとに仕事を1つずつ流す錠、実行とタスクの保存先、実行の流れ、失敗の記録先。
 *   VM を起こす側も、同じ錠を通すこと。
 * @returns 1回見回る関数。
 */
export function createTendSandboxes(deps: {
  readonly records: Pick<RunSandboxRecords, "list" | "remove">;
  readonly sandbox: Pick<RunSandbox, "list" | "stop" | "remove">;
  readonly turn: <T>(name: string, task: () => Promise<T>) => Promise<T>;
  readonly runs: Pick<RunRepository, "listRunning" | "findById" | "listLatest">;
  readonly workItems: {
    readonly findById: (id: string) => Pick<WorkItem, "status"> | undefined;
  };
  readonly control: Pick<RunControl, "activeRunIds">;
  /** `message` は、何に失敗したかを書いた英語の文。 */
  readonly onError: (message: string, error: unknown) => void;
}): TendSandboxes {
  function fateOf(ownerId: string): "keep" | "stop" | "remove" {
    const occupied = listOccupiedRuns(deps).map(workTreeOwnerOf);
    if (occupied.includes(ownerId)) return "keep";
    const owner = deps.runs.findById(ownerId);
    if (owner === undefined) return "remove";
    const { workItemId } = owner;
    const latest = deps.runs.listLatest([workItemId]).get(workItemId);
    // やり直したタスクは、別の作業のフォルダと、別の VM を使う。
    if (latest === undefined || workTreeOwnerId(latest) !== ownerId) {
      return "remove";
    }
    switch (deps.workItems.findById(workItemId)?.status) {
      case "running":
        return "keep";
      case "paused":
      case "awaiting_input":
        return "stop";
      default:
        return "remove";
    }
  }

  // 前の回から失敗が続いているものの文。
  const failing = new Set<string>();
  async function attempt(
    message: string,
    task: () => Promise<void>,
  ): Promise<void> {
    try {
      await task();
      failing.delete(message);
    } catch (error) {
      if (!failing.has(message)) deps.onError(message, error);
      failing.add(message);
    }
  }

  async function tend(
    ownerId: string,
    sandboxes: readonly SandboxInfo[],
  ): Promise<void> {
    const name = sandboxNameOf(ownerId);
    const fate = fateOf(ownerId);
    if (fate === "keep") return;
    const running = sandboxes.some((one) => one.name === name && one.running);
    if (fate === "stop" && !running) return;
    const outcome = await deps.sandbox[fate](name);
    if (!outcome.ok) throw new Error(`${outcome.reason} ${outcome.output}`);
    if (fate === "remove") deps.records.remove(ownerId);
  }

  return async () => {
    const ownerIds = deps.records.list();
    if (ownerIds.length === 0) return;
    await attempt("Failed to tend the sandboxes:", async () => {
      const sandboxes = await deps.sandbox.list();
      if (sandboxes === undefined) throw new Error("could not list them");
      for (const ownerId of ownerIds) {
        await attempt(`Failed to tend the sandbox of run ${ownerId}:`, () =>
          deps.turn(sandboxNameOf(ownerId), () => tend(ownerId, sandboxes)),
        );
      }
    });
  };
}
