import type { RepositorySummary } from "@/client/features/products/api/products-api";
import { repositoryBlockerTitle } from "@/client/features/products/lib/repository-blocker-text";

/**
 * 設定のファイルがないと分かっているリポジトリの行に出す、1行の小さな文。
 *
 * 初期設定の作業項目が、設定のファイルを足す(docs/factory/pipeline.md の「初期設定の実行」)。
 */
export const CONFIG_MISSING_TEXT =
  "設定のファイルがないので、「初期設定」の作業項目で足せます";

/**
 * 行の今の状態を言う文を作る。行を指す要素の、読み上げの説明に使う。
 *
 * 使えない理由の文を先に、設定のファイルがないことの文(行の下の表示と同じ文)を次に、「。」でつなぐ。
 * 使えない理由は、直るまで何も進まないので、先に言う。
 * 何も出していない行(使えない理由がなく、設定のファイルがないと分かっていない)は、文を持たない。
 *
 * @param repository 行のリポジトリの、使えない理由と、設定のファイルがないと分かっているか。
 * @returns 文。出すものがなければ undefined。
 */
export function rowStateSentence(
  repository: Pick<RepositorySummary, "configMissing" | "blocker">,
): string | undefined {
  const { configMissing, blocker } = repository;
  const sentences = [
    blocker === null ? undefined : repositoryBlockerTitle(blocker),
    configMissing ? CONFIG_MISSING_TEXT : undefined,
  ].filter((sentence) => sentence !== undefined);
  return sentences.length === 0 ? undefined : sentences.join("。");
}
