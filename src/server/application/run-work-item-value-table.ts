import { valueTablePath } from "@/server/application/run-paths";
import type { RunContext } from "@/server/application/run-work-item-context";
import { workTreeOwnerId } from "@/server/domain/run";

/**
 * 実装の頼みに書く、値の表のパスを決める。
 *
 * @param context 準備を終えた実行。
 * @returns 表の絶対パス。続きの実行も、連なりの最初の実行の表を使う。
 */
export function valueTableFor({ deps, run }: RunContext): string {
  return valueTablePath(deps.dirs, workTreeOwnerId(run));
}

/**
 * PR 前のレビューに渡す、値の表を探す。
 *
 * 表は、値に関わらない変更にはない。頼まれたのに書かなかったこともあるが、見分けずに、表のないレビューにする。
 * 大きさだけを見て、中身は読まない。
 *
 * @param context 検証を通った実行。
 * @returns 表の絶対パス。表がないか、空なら undefined。
 */
export async function writtenValueTable(
  context: RunContext,
): Promise<string | undefined> {
  const file = valueTableFor(context);
  const bytes = await context.deps.recordingFiles.sizeOf(file);
  context.stop.check();
  return bytes === undefined || bytes === 0 ? undefined : file;
}
