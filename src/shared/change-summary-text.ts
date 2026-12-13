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
  readonly flags: readonly {
    /** 人に見せる理由。 */
    readonly reason: string;
    readonly count: number;
  }[];
};

/**
 * 実行が push した変更の、大きさと、人の確認が要る変更の種類を、1行にする。
 *
 * 行を数えなかったファイル(バイナリなど)があれば、その件数を添える。その行は、足した行と消した行に入っていない。
 * 人の確認が要る変更がなければ、何も足さない。「なし」とは言わない。数えていない種類があるかもしれないため。
 *
 * @param summary API の実行の `changeSummary`。
 * @returns 1行の文。
 */
export function changeSummaryLine(summary: ChangeSummaryView): string {
  const uncounted =
    summary.binaryFileCount === 0
      ? ""
      : `、行を数えないファイル ${summary.binaryFileCount} 件`;
  const size = `変更 ${summary.fileCount} ファイル（+${summary.addedLines} −${summary.deletedLines}${uncounted}）`;
  if (summary.flags.length === 0) return size;
  const flags = summary.flags
    .map((flag) => `${flag.reason}（${flag.count} 件）`)
    .join(" / ");
  return `${size} · 人の確認が要る変更: ${flags}`;
}
