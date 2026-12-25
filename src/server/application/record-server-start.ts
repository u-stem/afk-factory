import type { Clock } from "@/server/application/ports/clock";
import type { ServerStartStore } from "@/server/application/ports/server-start-store";
import type { StopMarks } from "@/server/application/ports/stop-marks";
import { serverStartReason } from "@/server/domain/server-start";

/**
 * サーバーの起動を、理由と一緒に記録する関数を作る。
 *
 * 待ち受けを始めた直後に、1回だけ呼ぶ。印は、行を足した後に片づける。足せなければ残し、次の起動が使う。
 *
 * @param deps `pid` は、このサーバーの pid。
 * @returns 記録して、足した行の ID を返す関数。
 */
export function createRecordServerStart(deps: {
  readonly starts: Pick<ServerStartStore, "latest" | "add">;
  readonly marks: StopMarks;
  readonly clock: Clock;
  readonly pid: number;
}): () => number {
  const { starts, marks, clock, pid } = deps;
  return () => {
    const reason = serverStartReason(starts.latest(), marks.read());
    const id = starts.add({ startedAt: clock.now(), pid, reason });
    marks.clear();
    return id;
  };
}
