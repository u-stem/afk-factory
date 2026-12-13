import type { ReviewFlag, ReviewFlagKind } from "@/server/domain/review-flags";

/** 差分の1ファイルの、足した行と消した行の数。バイナリのファイルなど、git が数えなかった側は null。 */
export type LineCountedChange = {
  readonly added: number | null;
  readonly deleted: number | null;
};

/** 変更の要約に残す、人の確認が要る変更の種類と、当たった数。 */
type ChangeSummaryFlag = {
  readonly kind: ReviewFlagKind;
  /**
   * 当たったパスの数。
   * `closing_reference` は閉じる参照の数、`unread_commits` は読めなかったコミットの数である。
   */
  readonly count: number;
};

/**
 * 実行が push した変更か、レビューした PR の差分の、大きさと、人の確認が要る変更の種類。
 *
 * 変更の危うさを後から測るための、元の数字である。パスは持たない。
 * push した実行の差分は、PR ぜんたいの起点から、push したコミットまでである。
 * レビューの実行の差分は、既定のブランチとの共通の祖先から、レビューした先頭までである。取り込み先が既定のブランチの PR だけを持つ。
 */
export type ChangeSummary = {
  readonly fileCount: number;
  /** 足した行の合計。行を数えなかったファイルは含めない。 */
  readonly addedLines: number;
  /** 消した行の合計。行を数えなかったファイルは含めない。 */
  readonly deletedLines: number;
  /** 行を数えなかったファイル(バイナリなど)の数。その行は、2つの合計に入らない。 */
  readonly binaryFileCount: number;
  /** 当たった種類。`reviewFlags` と同じ並び。 */
  readonly flags: readonly ChangeSummaryFlag[];
};

/**
 * 木の差分と、人の確認が要る変更の印から、変更の要約を作る。
 *
 * 足した行と消した行のどちらかが数えられなかったファイルは、行を数えなかったファイルとして、2つの合計に入れない。
 *
 * @param diff PR ぜんたいの差分。ファイルごとの、足した行と消した行の数。
 * @param flags 同じ差分から決めた、人の確認が要る変更の印(`reviewFlags`)。
 * @returns 変更の要約。
 */
export function toChangeSummary(
  diff: readonly LineCountedChange[],
  flags: readonly ReviewFlag[],
): ChangeSummary {
  const lines = diff.flatMap(({ added, deleted }) =>
    added === null || deleted === null ? [] : [{ added, deleted }],
  );
  return {
    fileCount: diff.length,
    addedLines: lines.reduce((sum, line) => sum + line.added, 0),
    deletedLines: lines.reduce((sum, line) => sum + line.deleted, 0),
    binaryFileCount: diff.length - lines.length,
    flags: flags.map((flag) => ({
      kind: flag.kind,
      count: flag.paths.length,
    })),
  };
}
