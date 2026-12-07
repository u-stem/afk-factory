import type {
  PreparationSummary,
  RepositorySummary,
} from "@/client/features/products/api/products-api";

/** リポジトリの行の下に出す、3つの表示。 */
export type RowBelowKey = "preparation" | "ci" | "blocker";

/**
 * リポジトリの行の下で、3つの表示を並べる順を決める。
 *
 * 1行の小さな文は帯より上に、帯は行の最後に置く(docs/ui/products.md の「行の下の表示」)。
 * 帯が2つ以上なら、使えない理由、リポジトリの準備、CI の順に置く。使えない理由は、直るまで何も進まないので、いちばん上にする。
 * 帯でないリポジトリの準備と CI の文は、リポジトリの準備、CI の順に置く。出さない表示も、鍵は返す。並びが替わっても、表示を作り直さないため。
 *
 * @param preparation リポジトリの準備の表示の状態。出すものがなければ null。
 * @param ci CI の状態。
 * @param blocker 使えない理由があるか。
 * @returns 上から下への、表示の鍵の並び。
 */
export function rowBelowOrder(
  preparation: PreparationSummary["kind"] | null,
  ci: RepositorySummary["ci"]["state"],
  blocker: boolean,
): readonly RowBelowKey[] {
  const isBand: Record<RowBelowKey, boolean> = {
    preparation: preparation === "awaiting_approval",
    ci: ci === "needs_decision",
    blocker,
  };
  const lines = (["preparation", "ci", "blocker"] as const).filter(
    (key) => !isBand[key],
  );
  const bands = (["blocker", "preparation", "ci"] as const).filter(
    (key) => isBand[key],
  );
  return [...lines, ...bands];
}
