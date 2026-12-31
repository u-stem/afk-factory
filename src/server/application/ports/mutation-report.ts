import type { Mutant } from "@/server/domain/mutation-test";

/**
 * ミューテーションテストの報告を読んだ結果。
 *
 * - `missing`: ファイルがない
 * - `invalid`: JSON でないか、mutation-testing-report-schema の形でない
 * - `unreadable`: 普通のファイルでないか、大きすぎるか、読むのに失敗した
 */
export type MutationReportRead =
  | { readonly kind: "missing" | "invalid" | "unreadable" }
  | { readonly kind: "report"; readonly mutants: readonly Mutant[] };

/** ミューテーションテストのコマンドが書く、報告のファイル。中身は、信頼しないデータである。 */
export interface MutationReportFile {
  /**
   * 報告を読む。例外は投げない。
   *
   * @param path 報告のファイルの絶対パス。
   * @returns 読んだ結果。
   */
  read(path: string): Promise<MutationReportRead>;
}
