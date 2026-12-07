import type { RepositorySummary } from "@/client/features/products/api/products-api";
import {
  CI_ACCEPTED_TEXT,
  CI_EXPOSURE_TITLE,
  CI_HELD_TEXT,
  CI_UNCHECKED_TEXT,
} from "@/client/features/products/lib/ci-exposure-text";
import { repositoryBlockerTitle } from "@/client/features/products/lib/repository-blocker-text";
import {
  itemPreparationText,
  PREPARATION_TITLE,
  preparationDoneText,
} from "@/shared/preparation-text";

// リポジトリの準備の表示の状態の文。行の下の表示と同じ文にする。
function preparationSentence(
  preparation: NonNullable<RepositorySummary["preparation"]>,
): string {
  switch (preparation.kind) {
    case "awaiting_approval":
      return PREPARATION_TITLE;
    case "no_draft":
      return itemPreparationText({ kind: "config_missing" });
    case "done": {
      const { before, link, after } = preparationDoneText(preparation.prNumber);
      return `${before}${link}${after}`;
    }
    default:
      return itemPreparationText(preparation);
  }
}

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
 * 使えない理由の文を先に、リポジトリの準備の状態の文(行の下の表示と同じ文)を次に、CI の状態の文を最後に、「。」でつなぐ。
 * 使えない理由は、直るまで何も進まないので、先に言う。
 * 何も出していない行(使えない理由がなく、リポジトリの準備の試みがなく、CI が安全)は、文を持たない。
 *
 * @param repository 行のリポジトリの、使えない理由とリポジトリの準備の表示と CI の状態。
 * @returns 文。出すものがなければ undefined。
 */
export function rowStateSentence(
  repository: Pick<RepositorySummary, "preparation" | "blocker"> & {
    readonly ci: Pick<RepositorySummary["ci"], "state">;
  },
): string | undefined {
  const { preparation, ci, blocker } = repository;
  const sentences = [
    blocker === null ? undefined : repositoryBlockerTitle(blocker),
    preparation === null ? undefined : preparationSentence(preparation),
    CI_SENTENCES[ci.state],
  ].filter((sentence) => sentence !== undefined);
  return sentences.length === 0 ? undefined : sentences.join("。");
}
