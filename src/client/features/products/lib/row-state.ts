import type { RepositorySummary } from "@/client/features/products/api/products-api";
import { repositoryBlockerTitle } from "@/client/features/products/lib/repository-blocker-text";

/**
 * 設定のファイルがないと分かっているリポジトリの行に出す、1行の小さな文。
 *
 * 初期設定のタスクが、設定のファイルを足す(docs/factory/pipeline.md の「初期設定の実行」)。
 */
export const CONFIG_MISSING_TEXT =
  "設定のファイルがないので「初期設定」のタスクで追加できます";

/**
 * 設定のファイルを足す初期設定のタスクが、もう終わっていないときの、1行の小さな文。
 *
 * 動詞は、追加のダイアログの「このリポジトリの初期設定がすでに進んでいます。」と揃える。
 */
export const CONFIG_SETUP_IN_PROGRESS_TEXT =
  "設定のファイルを追加する「初期設定」のタスクが進んでいます";

/**
 * 設定のファイルがないと分かっているリポジトリの行に出す、1行の小さな文を選ぶ。
 *
 * 終わっていない初期設定のタスクがあるときは、足せると言わず、進んでいると言う。追加のダイアログで「初期設定」が選べないことと食い違わないため。
 *
 * @param repository 行のリポジトリの、設定のファイルがないと分かっているかと、終わっていない初期設定のタスクがあるか。
 * @returns 文。設定のファイルがないと分かっていなければ undefined。
 */
export function configMissingText(
  repository: Pick<RepositorySummary, "configMissing" | "setupInProgress">,
): string | undefined {
  if (!repository.configMissing) return undefined;
  return repository.setupInProgress
    ? CONFIG_SETUP_IN_PROGRESS_TEXT
    : CONFIG_MISSING_TEXT;
}

/**
 * 行の今の状態を言う文を作る。行を指す要素の、読み上げの説明に使う。
 *
 * 使えない理由の文を先に、設定のファイルがないことの文(`configMissingText`。行の下の表示と同じ文)を次に、「。」でつなぐ。
 * 使えない理由は、直るまで何も進まないので、先に言う。
 * 何も出していない行(使えない理由がなく、設定のファイルがないと分かっていない)は、文を持たない。
 *
 * @param repository 行のリポジトリの、使えない理由と、設定のファイルがないと分かっているかと、終わっていない初期設定のタスクがあるか。
 * @returns 文。出すものがなければ undefined。
 */
export function rowStateSentence(
  repository: Pick<
    RepositorySummary,
    "configMissing" | "setupInProgress" | "blocker"
  >,
): string | undefined {
  const { blocker } = repository;
  const sentences = [
    blocker === null ? undefined : repositoryBlockerTitle(blocker),
    configMissingText(repository),
  ].filter((sentence) => sentence !== undefined);
  return sentences.length === 0 ? undefined : sentences.join("。");
}
