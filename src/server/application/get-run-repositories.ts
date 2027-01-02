import type { MetricsSource } from "@/server/application/ports/metrics-source";

export type GetRunRepositories = () => readonly string[];

/**
 * 実行の記録にあるリポジトリを返すユースケースを作る。統計の絞り込みで選べるものである。
 *
 * 登録したリポジトリではなく記録から読むのは、登録を外した後も、過去の数字を選んで見られるようにするためである。
 *
 * @param deps 記録を読む ports。
 * @returns リポジトリを、重複なしで、名前の順に返す関数。
 */
export function createGetRunRepositories(deps: {
  readonly source: Pick<MetricsSource, "repositories">;
}): GetRunRepositories {
  return () => deps.source.repositories();
}
