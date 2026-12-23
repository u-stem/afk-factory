import type { RecordingVideos } from "@/server/application/ports/recording-files";
import type { RunRecordingRepository } from "@/server/application/ports/run-recording-repository";
import type { RunRepository } from "@/server/application/ports/run-repository";
import type { WorkItemRepository } from "@/server/application/ports/work-item-repository";
import { recordingVideoPath } from "@/server/application/run-paths";

/** 実行の操作の録画の中身を返す。読み終えないときは、呼んだ側が `cancel` を呼ぶ。録画がなければ undefined。 */
export type ReadRecording = (
  workItemId: string,
  runId: string,
) => Promise<ReadableStream<Uint8Array> | undefined>;

/**
 * 実行の操作の録画を返すユースケースを作る。
 *
 * 録れた記録(`recorded`)のある実行の録画だけを返す。録れなかった実行に残ったファイルや、書いている途中のファイルを、返さないため。
 * 次のときは、録画がないものとして扱う。
 *
 * - 作業項目がないか、削除してある
 * - 実行がないか、ほかの作業項目のものである
 * - 録れた記録がないか、録画のファイルを開けない
 *
 * @param deps 作業項目、実行、録画の記録の保存先と、録画のファイルを開く口。`dirs.runs` は、実行の場所を置くフォルダの絶対パス。
 * @returns 作業項目と実行の ID を受け取り、録画の中身の流れを返す関数。
 */
export function createReadRecording(deps: {
  readonly workItems: Pick<WorkItemRepository, "findById">;
  readonly runs: Pick<RunRepository, "findById">;
  readonly runRecordings: Pick<RunRecordingRepository, "findByRun">;
  readonly videos: RecordingVideos;
  readonly dirs: { readonly runs: string };
}): ReadRecording {
  return async (workItemId, runId) => {
    if (deps.workItems.findById(workItemId) === undefined) return undefined;
    if (deps.runs.findById(runId)?.workItemId !== workItemId) return undefined;
    const recording = deps.runRecordings.findByRun(runId);
    if (recording?.state !== "finished" || recording.outcome !== "recorded") {
      return undefined;
    }
    return deps.videos.open(recordingVideoPath(deps.dirs, runId));
  };
}
