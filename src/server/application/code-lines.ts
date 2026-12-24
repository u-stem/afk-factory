import type { RunContext } from "@/server/application/run-work-item-context";

/**
 * コミットにあるファイルの、行の数を数える。
 *
 * エージェントが証拠に挙げたコードの場所が、本当にあるかを確かめるために使う。
 *
 * @param context 実行。
 * @param sha 読むコミット。
 * @param paths 数えるファイル。エージェントが書いた文なので、git が受け取らない形のことがある。
 * @returns パスごとの行の数。ないパスと、読めないパスは、持たない。
 */
export async function countLinesAt(
  { deps, run, stop }: Pick<RunContext, "deps" | "run" | "stop">,
  sha: string,
  paths: readonly string[],
): Promise<ReadonlyMap<string, number>> {
  const lines = new Map<string, number>();
  for (const path of new Set(paths)) {
    const text = await deps.git
      .readFile(run.repository, sha, path)
      .catch(() => undefined);
    stop.check();
    if (text !== undefined) {
      lines.set(path, text.replace(/\n$/, "").split("\n").length);
    }
  }
  return lines;
}
