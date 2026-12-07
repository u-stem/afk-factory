import type { PreparationRecords } from "@/server/application/ports/preparation-records";
import type { ProductRepository } from "@/server/application/ports/product-repository";
import {
  isSameRepository,
  type StoredRepository,
} from "@/server/domain/repository-identity";
import {
  isStartableDraft,
  type Preparation,
} from "@/server/domain/repository-preparation";

/** 登録したリポジトリの1行と、そのリポジトリの最新のリポジトリの準備の試み。 */
export type PreparationEntry = {
  readonly row: StoredRepository;
  /** 行のプロダクトを作った順の位置。生きているプロダクトにない行は、最後に並べるため無限大。 */
  readonly rank: number;
  /** リポジトリの最新の試み。なければ undefined。 */
  readonly latest: Preparation | undefined;
};

/**
 * 登録したリポジトリごとに、最新のリポジトリの準備の試みを、1度だけ読む。
 *
 * ファクトリーの状態の応答(5秒ごとに読まれる)が、リポジトリの準備のいくつもの見方(枠を使っているもの、確認待ちの数、人の出番)を、同じ読みから導くための元になる。
 * 同じリポジトリを複数のプロダクトに登録していれば、最新の試みは最初の行の分を使い回し、保存先を引き直さない。
 *
 * @param deps プロダクトの保存先と、リポジトリの準備の試みの保存先。
 * @returns 登録した行の順(リポジトリの名前の順)に、行と最新の試みを並べたもの。
 */
export function readPreparationEntries(deps: {
  readonly products: Pick<
    ProductRepository,
    "list" | "listRegisteredRepositories"
  >;
  readonly preparations: Pick<PreparationRecords, "latest">;
}): readonly PreparationEntry[] {
  // `list` は、プロダクトを作った順に返す。
  const rank = new Map(
    deps.products.list().map((product, index) => [product.id, index] as const),
  );
  const entries: PreparationEntry[] = [];
  for (const row of deps.products.listRegisteredRepositories()) {
    const same = entries.find((entry) => isSameRepository(entry.row, row));
    entries.push({
      row,
      // 一覧と行の読みは別々なので、一覧を読んだ後に作られたか消されたプロダクトの行は、順位を持たない。
      rank: rank.get(row.productId) ?? Number.POSITIVE_INFINITY,
      latest: same === undefined ? deps.preparations.latest(row) : same.latest,
    });
  }
  return entries;
}

/** リポジトリの準備の流れの、ひと目の状態。 */
export type PreparationGlance = {
  /** 人が「作り直す」で頼み、まだ始めていない案作りがあるか。 */
  readonly requestedDraft: boolean;
  /** 人が承認し、まだ確かめを始めていない試みがあるか。 */
  readonly queuedVerification: boolean;
  /** 最新の試みが PR の確認を待っているリポジトリの数。 */
  readonly inReviewCount: number;
  /** 枠を使っている流れ。案を作っているなら `drafting`、確かめを流しているなら `verifying`。始めるのを待つ案作りと確かめの順番待ちは、枠を使わない。 */
  readonly holdingSlot: "drafting" | "verifying" | null;
};

/**
 * リポジトリの準備の流れの、ひと目の状態を決める。
 *
 * 同じリポジトリを複数のプロダクトに登録していても、1つと数える。先に並んだ行を残す。
 *
 * @param entries `readPreparationEntries` が読んだもの。
 */
export function glanceOf(
  entries: readonly PreparationEntry[],
): PreparationGlance {
  const kept = entries.filter(
    (entry, index) =>
      !entries
        .slice(0, index)
        .some((earlier) => isSameRepository(earlier.row, entry.row)),
  );
  const states = kept.flatMap((entry) =>
    entry.latest === undefined ? [] : [entry.latest],
  );
  return {
    requestedDraft: states.some((latest) => isStartableDraft(latest, false)),
    queuedVerification: states.some(
      (latest) => latest.state === "verify_queued",
    ),
    inReviewCount: states.filter((latest) => latest.state === "in_review")
      .length,
    holdingSlot: holdingSlotOf(states),
  };
}

function holdingSlotOf(
  states: readonly Preparation[],
): PreparationGlance["holdingSlot"] {
  for (const latest of states) {
    if (latest.state === "verifying") return "verifying";
    if (latest.state === "drafting" && latest.baseSha !== null) {
      return "drafting";
    }
  }
  return null;
}
