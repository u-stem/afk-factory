import { mockupFilePath } from "@/server/application/run-paths";
import type { RunContext } from "@/server/application/run-work-item-context";

/**
 * 設計に添えた画面のモックアップを、この実行のフォルダのファイルに書く。エージェントには、場所だけを渡して読ませる。
 *
 * HTML を頼みの文に入れないのは、長いので、要らない起動にまで運ばないためである。
 * 書けなくても、実行は止めない。見本は、設計の文を補うものだからである。
 *
 * @param context 見本を読ませる実行。
 * @param designRunId 設計を書いた実行の ID。設計がなければ undefined。
 * @returns ファイルの絶対パス。見本がないか、書けなければ undefined。
 */
export async function writeMockupFile(
  { deps, run, stop }: Pick<RunContext, "deps" | "run" | "stop">,
  designRunId: string | undefined,
): Promise<string | undefined> {
  const mockup =
    designRunId === undefined
      ? undefined
      : deps.designMockups.findByRun(designRunId);
  if (mockup?.outcome !== "drawn") return undefined;
  const file = mockupFilePath(deps.dirs, run.id);
  try {
    await deps.replaceFile(file, mockup.html);
  } catch (error) {
    // 止めた後の失敗は、誤りではない。止めることは、そのまま通す。
    stop.check();
    deps.logError(`Failed to write the mockup for run ${run.id}:`, error);
    return undefined;
  }
  stop.check();
  return file;
}
