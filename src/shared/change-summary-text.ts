/**
 * 実行が push した変更の要約のうち、1行に使う欄。API の実行の `changeSummary` である。
 *
 * 端末では洗った値(`Safe`)を、画面では洗わない値を受けるので、読むだけの形で受ける。
 */
export type ChangeSummaryView = {
  readonly fileCount: number;
  readonly addedLines: number;
  readonly deletedLines: number;
  readonly binaryFileCount: number;
};

/**
 * 実行が push した変更の大きさを、1行にする。
 *
 * 行を数えなかったファイル(バイナリなど)があれば、その件数を添える。その行は、足した行と消した行に入っていない。
 * 注意が必要な変更は、別の1行が言う(`cautionLine`)。
 *
 * @param summary API の実行の `changeSummary`。
 * @returns 1行の文。
 */
export function changeSummaryLine(summary: ChangeSummaryView): string {
  const uncounted =
    summary.binaryFileCount === 0
      ? ""
      : `、行を数えないファイル${summary.binaryFileCount}件`;
  return `変更${summary.fileCount}ファイル（+${summary.addedLines} −${summary.deletedLines}${uncounted}）`;
}
