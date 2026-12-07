import type {
  PreparationSummary,
  RepositorySummary,
} from "@/client/features/products/api/products-api";

/**
 * リポジトリの行の下で、CI の表示を準備の表示より先に置くかを決める。
 *
 * 1行の小さな文は帯より上に、帯が2つなら準備を上に置く(docs/ui/products.md の「行の下の表示」)。
 * そのため、準備が帯(承認待ち)で、CI が帯(判断が要る)でないときだけ、CI を先に置く。
 *
 * @param preparation 準備の表示の状態。出すものがなければ null。
 * @param ci CI の状態。
 */
export function ciShowsFirst(
  preparation: PreparationSummary["kind"] | null,
  ci: RepositorySummary["ci"]["state"],
): boolean {
  return preparation === "awaiting_approval" && ci !== "needs_decision";
}
