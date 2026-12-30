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
 * `removals` は、消す行の ID(`id`)と、代わりに残す行の ID(`keptId`)。同じプロダクトに同じリポジトリの行が2つあるときに出る。
 * `updates` は、名前と ID を書き換える行。
 * `renames` は、プロダクトごとに、タスクの `repository` を `from` から `to` へ書き換えること。
 */
export type IdentityWrite = {
  readonly removals: readonly {
    readonly id: string;
    readonly keptId: string;
  }[];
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
 * 古い名前を選んだタスクは、新しい名前に書き換える。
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
  const removals: IdentityWrite["removals"][number][] = [];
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
      ...group
        .filter((row) => row.id !== keeper.id)
        .map((row) => ({ id: row.id, keptId: keeper.id })),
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

/** リポジトリを見分ける値。GitHub の ID と、正式な `owner/name`。ID は、持つ前に登録した行や記録では null。 */
export type RepositoryOwner = {
  readonly githubId: string | null;
  readonly fullName: string;
};

/**
 * 2つの値が、同じリポジトリを指すかを答える。
 *
 * 両方が GitHub の ID を持てば、ID で見分ける。どちらかが持たなければ、大文字と小文字を区別せずに名前で見分ける。
 * 登録済みのリポジトリの見分け方(docs/ui/products.md の「リポジトリの登録」)と同じにする。
 */
export function isSameRepository(
  a: RepositoryOwner,
  b: RepositoryOwner,
): boolean {
  if (a.githubId !== null && b.githubId !== null) {
    return a.githubId === b.githubId;
  }
  return a.fullName.toLowerCase() === b.fullName.toLowerCase();
}

/**
 * 値の並びの中に、同じリポジトリを指すものがあるかを答える。見分け方は `isSameRepository` と同じ。
 *
 * 作業するリポジトリと拡張リポジトリが、同じリポジトリを取り合わないかを確かめるために使う。
 *
 * @param others 見比べる先の値。
 * @param candidate 探すリポジトリ。
 */
export function includesRepository(
  others: readonly RepositoryOwner[],
  candidate: RepositoryOwner,
): boolean {
  return others.some((other) => isSameRepository(other, candidate));
}

/**
 * 登録した行の中から、名前に合う行を探し、リポジトリを見分ける値にする。
 *
 * 名前は大文字と小文字を区別せずに比べる。行が見つからなければ、ID を持たない値を返す。
 * 初期設定のタスクが、同じリポジトリを使う別のタスクを見つけるときに、着手の確かめと追加のダイアログの読み取りが同じ見分け方を使うためのもの。
 *
 * @param rows プロダクトに登録したリポジトリの行。プロダクトが未定か、消えていれば undefined。
 * @param repository タスクが実際に使うリポジトリの正式な表記。
 * @returns 見分ける値。
 */
export function ownerOfRepository(
  rows: readonly Pick<StoredRepository, "fullName" | "githubId">[] | undefined,
  repository: string,
): RepositoryOwner {
  const name = repository.toLowerCase();
  const row = rows?.find(
    (registered) => registered.fullName.toLowerCase() === name,
  );
  return { githubId: row?.githubId ?? null, fullName: repository };
}
