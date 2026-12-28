import type {
  Run,
  RunRepository,
} from "@/server/application/ports/run-repository";
import type { WorkItemRepository } from "@/server/application/ports/work-item-repository";

// 読む実行の数。繰り返しの失敗は、新しい2件を比べるが、ファクトリーが打ち切った実行(`isAbortedRun`)を飛ばしても、2件残るよう、多めに読む。
// 打ち切られた実行が8件続くことは、サーバーを8回起こし直す間、1件も実行が終わらない場合だけである。
const RECENT_LIMIT = 10;

/**
 * 直近に終わった実行を、メモリに持つ。実行が終わるまで、読み直さない。
 *
 * 状態の API(`GET /api/factory`)は、画面が5秒ごとに読む。そのたびに、実行の表を調べないため。
 * 実行が終わる(終わった時刻を書く)たびに、持っている分を捨てる。次に読まれたときに、もう一度読む。
 * 起動した直後は何も持たないので、最初に読まれたときに読む。起こし直しても、保存した実行から同じ答えになる。
 * タスクが消えたかは、ここでは見ない。消えたタスクの実行は、読む側が、タスクを引けないことで除く。
 * タスクを完全に消す(`purgeDeletedBefore`)ときは、実行の行も消えるので、捨てる。
 *
 * @param deps 実行の保存先。
 * @returns `recent` は、直近に終わった実行(新しい順)。`invalidate` は、持っている分を捨てる。
 *   `trackRuns` と `trackWorkItems` は、保存先を包み、実行が終わる書き込みで `invalidate` を呼ぶようにして返す。
 *   実行は、実行の保存先の `update` と、タスクの状態を移す `setStatus`、`finish`、`parkForInput` のどれからでも終わる。
 */
export function createRecentFinishedRuns(deps: {
  readonly runs: Pick<RunRepository, "listRecentlyFinished">;
}) {
  let cached: readonly Run[] | undefined;

  function invalidate(): void {
    cached = undefined;
  }

  return {
    recent: (): readonly Run[] => {
      cached ??= deps.runs.listRecentlyFinished(RECENT_LIMIT);
      return cached;
    },
    invalidate,
    trackRuns: <T extends Pick<RunRepository, "update">>(runs: T): T => ({
      ...runs,
      update: (id, changes) => {
        const result = runs.update(id, changes);
        if (changes.finishedAt !== undefined) invalidate();
        return result;
      },
    }),
    trackWorkItems: <
      T extends Pick<
        WorkItemRepository,
        "setStatus" | "finish" | "parkForInput" | "purgeDeletedBefore"
      >,
    >(
      items: T,
    ): T => ({
      ...items,
      setStatus: (id, from, to, change) => {
        const result = items.setStatus(id, from, to, change);
        if (change.run?.finishedAt !== undefined) invalidate();
        return result;
      },
      finish: (id, from, to, change) => {
        const result = items.finish(id, from, to, change);
        if (change.run?.finishedAt !== undefined) invalidate();
        return result;
      },
      parkForInput: (input) => {
        const result = items.parkForInput(input);
        if (input.change.run?.finishedAt !== undefined) invalidate();
        return result;
      },
      purgeDeletedBefore: (thresholdMs, nowMs) => {
        const purged = items.purgeDeletedBefore(thresholdMs, nowMs);
        invalidate();
        return purged;
      },
    }),
  };
}
