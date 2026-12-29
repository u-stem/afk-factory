import { codeKindOf } from "@/server/domain/code-kind";
import type { ReviewFlag, ReviewFlagKind } from "@/server/domain/review-flags";

/** 差分の1ファイルの、足した行と消した行の数。バイナリのファイルなど、git が数えなかった側は null。 */
export type LineCountedChange = {
  /** リポジトリ直下からのパス。 */
  readonly path: string;
  readonly added: number | null;
  readonly deleted: number | null;
};

/** 変更の要約に残す、注意が必要な変更の種類と、当たった数。 */
type ChangeSummaryFlag = {
  readonly kind: ReviewFlagKind;
  /**
   * 当たったパスの数。
   * `closing_reference` は閉じる参照の数、`unread_commits` は読めなかったコミットの数である。
   */
  readonly count: number;
};

/**
 * 実行が push した変更か、レビューした PR の差分の、大きさと、注意が必要な変更の種類。
 *
 * レビューと監査をするかを決めるのに使う。パスは持たない。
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
  /**
   * 本体のコードの、足した行と消した行の合計。テスト、文書、道具が書くファイルを除く(`codeKindOf`)。
   *
   * 大きい変更かを決めるのと(`isLargeChange`)、PR を分ける目安(`SPLIT_GUIDE.lines`)が効いたかを確かめるのに使う。行を数えなかったファイルは含めない。
   * ファイルの移動は、消した側と足した側の両方を数える。差分が、名前の変更を追わないため。
   * この欄を足す前の要約では null。0 と見分ける。
   */
  readonly productionLines: number | null;
  /** 当たった種類。`reviewFlags` と同じ並び。 */
  readonly flags: readonly ChangeSummaryFlag[];
};

/**
 * 注意が必要な変更を含むかを答える。
 *
 * 壊れたときの害が大きい場所を変えたことを表す。変わった行の数は見ない。
 * 行の数が表すのは、不具合の見落としやすさなので、大きい変更かで別に決める(`isLargeChange`)。
 *
 * @param summary 変更の要約。記録がなければ null で、あるとはみなさない。
 */
export function hasCaution(summary: Pick<ChangeSummary, "flags"> | null) {
  return summary !== null && summary.flags.length > 0;
}

/**
 * 木の差分と、注意が必要な変更の印から、変更の要約を作る。
 *
 * 足した行と消した行のどちらかが数えられなかったファイルは、行を数えなかったファイルとして、2つの合計に入れない。
 *
 * @param diff PR ぜんたいの差分。ファイルごとの、パスと、足した行と消した行の数。
 * @param flags 同じ差分から決めた、注意が必要な変更の印(`reviewFlags`)。
 * @returns 変更の要約。
 */
export function toChangeSummary(
  diff: readonly LineCountedChange[],
  flags: readonly ReviewFlag[],
): ChangeSummary {
  const lines = diff.flatMap(({ path, added, deleted }) =>
    added === null || deleted === null ? [] : [{ path, added, deleted }],
  );
  return {
    fileCount: diff.length,
    addedLines: lines.reduce((sum, line) => sum + line.added, 0),
    deletedLines: lines.reduce((sum, line) => sum + line.deleted, 0),
    binaryFileCount: diff.length - lines.length,
    productionLines: lines
      .filter(({ path }) => codeKindOf(path) === "production")
      .reduce((sum, line) => sum + line.added + line.deleted, 0),
    flags: flags.map((flag) => ({
      kind: flag.kind,
      count: flag.paths.length,
    })),
  };
}
