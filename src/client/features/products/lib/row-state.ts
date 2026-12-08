import type { RepositorySummary } from "@/client/features/products/api/products-api";
import {
  CI_ACCEPTED_TEXT,
  CI_EXPOSURE_TITLE,
  CI_HELD_TEXT,
  CI_UNCHECKED_TEXT,
} from "@/client/features/products/lib/ci-exposure-text";
import { repositoryBlockerTitle } from "@/client/features/products/lib/repository-blocker-text";

/**
 * 設定のファイルがないと分かっているリポジトリの行に出す、1行の小さな文。
 *
 * 初期設定の作業項目が、設定のファイルを足す(docs/factory/pipeline.md の「初期設定の実行」)。
 */
export const CONFIG_MISSING_TEXT =
  "設定のファイルがないので、「初期設定」の作業項目で足せます";

const CI_SENTENCES = {
  needs_decision: CI_EXPOSURE_TITLE,
  accepted: CI_ACCEPTED_TEXT,
  held: CI_HELD_TEXT,
  unchecked: CI_UNCHECKED_TEXT,
  safe: undefined,
} as const satisfies Record<
  RepositorySummary["ci"]["state"],
  string | undefined
>;

/**
 * 行の今の状態を言う文を作る。行を指す要素の、読み上げの説明に使う。
 *
 * 使えない理由の文を先に、設定のファイルがないことの文(行の下の表示と同じ文)を次に、CI の状態の文を最後に、「。」でつなぐ。
 * 使えない理由は、直るまで何も進まないので、先に言う。
 * 何も出していない行(使えない理由がなく、設定のファイルがないと分かっておらず、CI が安全)は、文を持たない。
 *
 * @param repository 行のリポジトリの、使えない理由と、設定のファイルがないと分かっているかと、CI の状態。
 * @returns 文。出すものがなければ undefined。
 */
export function rowStateSentence(
  repository: Pick<RepositorySummary, "configMissing" | "blocker"> & {
    readonly ci: Pick<RepositorySummary["ci"], "state">;
  },
): string | undefined {
  const { configMissing, ci, blocker } = repository;
  const sentences = [
    blocker === null ? undefined : repositoryBlockerTitle(blocker),
    configMissing ? CONFIG_MISSING_TEXT : undefined,
    CI_SENTENCES[ci.state],
  ].filter((sentence) => sentence !== undefined);
  return sentences.length === 0 ? undefined : sentences.join("。");
}
