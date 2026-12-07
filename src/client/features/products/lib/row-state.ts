import type { RepositorySummary } from "@/client/features/products/api/products-api";
import {
  CI_ACCEPTED_TEXT,
  CI_EXPOSURE_TITLE,
  CI_HELD_TEXT,
  CI_UNCHECKED_TEXT,
} from "@/client/features/products/lib/ci-exposure-text";
import {
  itemPreparationText,
  PREPARATION_TITLE,
} from "@/shared/preparation-text";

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
 * 準備の状態の文(行の下の表示と同じ文)を先に、CI の状態の文を後に、「。」でつなぐ。
 * 何も出していない行(準備の試みがなく、CI が安全)は、文を持たない。
 *
 * @param repository 行のリポジトリの、準備の表示と CI の状態。
 * @returns 文。出すものがなければ undefined。
 */
export function rowStateSentence(
  repository: Pick<RepositorySummary, "preparation"> & {
    readonly ci: Pick<RepositorySummary["ci"], "state">;
  },
): string | undefined {
  const { preparation, ci } = repository;
  const sentences = [
    preparation === null
      ? undefined
      : preparation.kind === "awaiting_approval"
        ? PREPARATION_TITLE
        : itemPreparationText(
            preparation.kind === "no_draft"
              ? { kind: "config_missing" }
              : preparation,
          ),
    CI_SENTENCES[ci.state],
  ].filter((sentence) => sentence !== undefined);
  return sentences.length === 0 ? undefined : sentences.join("。");
}
