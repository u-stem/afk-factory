/** 設定の行き先。サーバーの `AuditItemDestination` と同じ形である。 */
export type Destination = {
  readonly productId: string;
  readonly repository: string;
};

/** 行き先を探すために読む、プロダクトの項目。 */
type DestinationProduct = {
  readonly id: string;
  readonly name: string;
  /** 作業するリポジトリの正式な表記(`owner/name`)。拡張リポジトリは含まない。 */
  readonly repositories: readonly string[];
};

/** 選択欄の1つの選択肢。 */
export type DestinationOption = {
  /** 選択欄の値。プロダクトの ID とリポジトリを、空白で結ぶ。どちらも空白を含まない。 */
  readonly value: string;
  /** 見せる文。`プロダクト名 / owner/name`。 */
  readonly label: string;
  readonly destination: Destination;
};

/** 「なし」を選んだときの、選択欄の値。 */
export const NO_DESTINATION = "none";

/** 「なし」の選択肢の文。 */
export const NO_DESTINATION_LABEL = "なし";

/**
 * 行き先を選ぶ選択肢を作る。プロダクトの順に、リポジトリの順に並べる。
 *
 * @param products 生きているプロダクト。
 */
export function destinationOptions(
  products: readonly DestinationProduct[],
): readonly DestinationOption[] {
  return products.flatMap((product) =>
    product.repositories.map((repository) => ({
      value: `${product.id} ${repository}`,
      label: `${product.name} / ${repository}`,
      destination: { productId: product.id, repository },
    })),
  );
}

/**
 * 設定の行き先が、使えるかを調べる。選択欄の値(`destinationChoice`)と、案から足すダイアログの初めの選択に使う。
 *
 * プロダクトが消えたか、リポジトリが外れた行き先は、サーバーも使わない。選択肢に出ないので、ないものとして扱う。
 *
 * @param destination 設定の行き先。
 * @param products 生きているプロダクト。
 * @returns 選択肢にある行き先。なければ undefined。
 */
export function liveDestination(
  destination: Destination | null,
  products: readonly DestinationProduct[],
): Destination | undefined {
  if (destination === null) return undefined;
  return destinationOptions(products).find(
    (option) =>
      option.destination.productId === destination.productId &&
      option.destination.repository === destination.repository,
  )?.destination;
}

/**
 * 選択欄に見せる値を決める。
 *
 * @param destination 設定の行き先。
 * @param products 生きているプロダクト。
 * @returns 行き先が使えれば、その選択肢の値。使えなければ(なければ)「なし」の値。
 */
export function destinationChoice(
  destination: Destination | null,
  products: readonly DestinationProduct[],
): string {
  const live = liveDestination(destination, products);
  if (live === undefined) return NO_DESTINATION;
  return `${live.productId} ${live.repository}`;
}

/**
 * 選択欄の値から、設定に送る行き先を決める。
 *
 * @param value 選択欄の値。
 * @param products 生きているプロダクト。
 * @returns 選択肢の行き先。「なし」なら null。知らない値なら undefined(何もしない)。
 */
export function parseDestinationChoice(
  value: string,
  products: readonly DestinationProduct[],
): Destination | null | undefined {
  if (value === NO_DESTINATION) return null;
  return destinationOptions(products).find((option) => option.value === value)
    ?.destination;
}
