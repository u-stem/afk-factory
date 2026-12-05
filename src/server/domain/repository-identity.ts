/** GitHub が答えた、リポジトリの ID と今の正式な名前。 */
export type RepositoryIdentity = {
  readonly githubId: string;
  readonly fullName: string;
};

/** 保存したリポジトリの1行。`githubId` は、ID を持つ前に登録した行では null。 */
export type StoredRepository = {
  readonly id: string;
  readonly productId: string;
  readonly fullName: string;
  readonly githubId: string | null;
};

/**
 * ID と名前を書き戻すために、同じトランザクションで書くもの。
 *
 * `removals` は消す行の ID。同じプロダクトに同じリポジトリの行が2つあるときの、残さない方。
 * `updates` は、名前と ID を書き換える行。
 * `renames` は、プロダクトごとに、作業項目の `repository` を `from` から `to` へ書き換えること。
 */
export type IdentityWrite = {
  readonly removals: readonly string[];
  readonly updates: readonly {
    readonly id: string;
    readonly fullName: string;
    readonly githubId: string;
  }[];
  readonly renames: readonly {
    readonly productId: string;
    readonly from: string;
    readonly to: string;
  }[];
};

/**
 * 確かめたリポジトリの ID と今の名前を、保存した行へ書き戻す手順を決める。
 *
 * 書き換えるのは、同じ ID を持つ行と、確かめた行がある、すべてのプロダクトである。
 * プロダクトごとに、同じリポジトリの行(同じ ID の行、確かめた行、新しい名前で ID のない行)を1つにまとめる。
 * 残すのは、同じ ID の行、なければ新しい名前の行、なければ確かめた行の順に選ぶ。残した行に、ID と新しい名前を書く。
 * 古い名前を選んだ作業項目は、新しい名前に書き換える。
 * 新しい名前を、別の ID のリポジトリの行が持つプロダクトは、書き換えない。その行は、そのリポジトリの確かめで直る。
 *
 * @param checkedId 確かめた行の ID。
 * @param identity GitHub が答えた ID と今の名前。
 * @param rows 書き換えうるプロダクトの、すべてのリポジトリの行。
 * @returns 書くもの。書くものがなければ、どれも空。
 */
export function planRepositoryIdentity(
  checkedId: string,
  identity: RepositoryIdentity,
  rows: readonly StoredRepository[],
): IdentityWrite {
  // プロダクトごとに、同じリポジトリと分かっている行を1つ覚える。残す行の、最後の選び先にする。
  const anchors = new Map<string, StoredRepository>();
  for (const row of rows) {
    const linked = row.githubId === identity.githubId || row.id === checkedId;
    if (linked && !anchors.has(row.productId)) anchors.set(row.productId, row);
  }
  const removals: string[] = [];
  const updates: IdentityWrite["updates"][number][] = [];
  const renames: IdentityWrite["renames"][number][] = [];
  for (const [productId, anchor] of anchors) {
    const inProduct = rows.filter((row) => row.productId === productId);
    const taken = inProduct.some(
      (row) =>
        row.fullName === identity.fullName &&
        row.githubId !== null &&
        row.githubId !== identity.githubId,
    );
    if (taken) continue;
    const group = inProduct.filter(
      (row) =>
        row.githubId === identity.githubId ||
        row.id === checkedId ||
        (row.fullName === identity.fullName && row.githubId === null),
    );
    const keeper =
      group.find((row) => row.githubId === identity.githubId) ??
      group.find((row) => row.fullName === identity.fullName) ??
      anchor;
    removals.push(
      ...group.filter((row) => row.id !== keeper.id).map((row) => row.id),
    );
    if (
      keeper.fullName !== identity.fullName ||
      keeper.githubId !== identity.githubId
    ) {
      updates.push({ id: keeper.id, ...identity });
    }
    for (const row of group) {
      if (row.fullName !== identity.fullName) {
        renames.push({ productId, from: row.fullName, to: identity.fullName });
      }
    }
  }
  return { removals, updates, renames };
}
