import {
  isSameRepository,
  type RepositoryOwner,
} from "@/server/domain/repository-identity";
import type { FieldError, Result } from "@/server/domain/validation";

// ラベルの名前は `<接頭辞>-agent` の形に固定する。接頭辞だけを変えられる。
// `bug` のような、ふつうのラベルを、作業項目を足す印にしないため。ファクトリーのラベルだと見分けられるようにするため。
// 決まりは、ここの定数と関数だけに書く。画面と presentation には書かない。サーバーが返したエラーを、画面が欄の下に出す。
/** ラベルの名前の、固定の末尾。 */
export const ISSUE_LABEL_SUFFIX = "-agent";

/** 接頭辞を設定していないときの値。ラベルは `afk-agent` になる。 */
export const DEFAULT_ISSUE_LABEL_PREFIX = "afk";

// GitHub のラベルの名前の上限。
const GITHUB_LABEL_MAX_LENGTH = 50;

/** 接頭辞の長さの上限。固定の末尾を足しても、GitHub のラベルの上限に収まる長さ。 */
export const ISSUE_LABEL_PREFIX_MAX_LENGTH =
  GITHUB_LABEL_MAX_LENGTH - ISSUE_LABEL_SUFFIX.length;

// ASCII の小文字、数字、ハイフンだけを受ける。
const PREFIX_PATTERN = /^[a-z0-9-]+$/;

/**
 * ラベルの接頭辞が、決まりに合うかを確かめる。
 *
 * 揃えずに、そのまま確かめる。大文字、空白、ほかの文字は、直さずに断る。
 * 空は `required` で断る。「ファクトリーの接頭辞を使う」を表す空は、呼ぶ側が先に扱う。
 *
 * @param input 利用者が入力した値。型は問わない。
 * @param field エラーに載せる項目の名前。
 * @returns 決まりに合えば入力をそのまま、合わなければ理由を返す。
 */
export function checkIssueLabelPrefix(
  input: unknown,
  field: string,
): Result<string> {
  if (typeof input !== "string") {
    return { ok: false, errors: [{ field, code: "invalid_value" }] };
  }
  const errors: FieldError[] = [];
  if (input === "") {
    errors.push({ field, code: "required" });
  } else if (!PREFIX_PATTERN.test(input)) {
    errors.push({ field, code: "invalid_value" });
  } else if (input.length > ISSUE_LABEL_PREFIX_MAX_LENGTH) {
    errors.push({
      field,
      code: "too_long",
      max: ISSUE_LABEL_PREFIX_MAX_LENGTH,
    });
  }
  return errors.length > 0 ? { ok: false, errors } : { ok: true, value: input };
}

/**
 * 接頭辞から、ラベルの名前を作る。
 *
 * @param prefix 決まりに合う接頭辞。
 * @returns 固定の末尾を付けた、ラベルの名前。
 */
export function issueLabelName(prefix: string): string {
  return `${prefix}${ISSUE_LABEL_SUFFIX}`;
}

/**
 * プロダクトが使う接頭辞を決める。
 *
 * @param productPrefix プロダクトの接頭辞。決めていなければ null。
 * @param factoryPrefix ファクトリー全体の接頭辞。
 * @returns プロダクトの接頭辞。決めていなければ、ファクトリーの接頭辞。
 */
export function effectiveIssueLabelPrefix(
  productPrefix: string | null,
  factoryPrefix: string,
): string {
  return productPrefix ?? factoryPrefix;
}

/** ラベルが重なるかを見るための、生きているプロダクトの値。 */
export type LabeledProduct = {
  readonly id: string;
  readonly name: string;
  /** プロダクトの接頭辞。決めていなければ null。 */
  readonly issueLabelPrefix: string | null;
  /** 登録したリポジトリ。 */
  readonly repositories: readonly (RepositoryOwner & {
    readonly fullName: string;
  })[];
};

/** 同じラベルでリポジトリを分け合う、ほかのプロダクト。`repositories` は、見ているプロダクトの側の正式な表記。 */
export type SharedLabelProduct = {
  readonly id: string;
  readonly name: string;
  readonly repositories: readonly string[];
};

/**
 * あるプロダクトと、同じ使うラベルで、同じリポジトリを登録しているほかのプロダクトを探す。
 *
 * ラベルは、大文字と小文字を区別せずに比べる(GitHub と同じ)。
 * リポジトリは、登録済みのリポジトリの見分け方(`isSameRepository`)で比べる。
 * そのようなリポジトリの Issue は、どのプロダクトのものか決まらないので、プロダクトを未定にして足す。
 *
 * @param productId 見ているプロダクトの ID。
 * @param products 生きているすべてのプロダクト。
 * @param factoryPrefix ファクトリー全体の接頭辞。
 * @returns ほかのプロダクトを、`products` の順に返す。分け合うリポジトリは、見ているプロダクトの並びの順に並べる。見ているプロダクトがなければ空。
 */
export function sharedLabelProducts(
  productId: string,
  products: readonly LabeledProduct[],
  factoryPrefix: string,
): SharedLabelProduct[] {
  const self = products.find((product) => product.id === productId);
  if (self === undefined) return [];
  const labelOf = (product: LabeledProduct) =>
    issueLabelName(
      effectiveIssueLabelPrefix(product.issueLabelPrefix, factoryPrefix),
    ).toLowerCase();
  const label = labelOf(self);
  return products.flatMap((other) => {
    if (other.id === productId || labelOf(other) !== label) return [];
    const repositories = self.repositories
      .filter((repository) =>
        other.repositories.some((candidate) =>
          isSameRepository(repository, candidate),
        ),
      )
      .map((repository) => repository.fullName);
    return repositories.length === 0
      ? []
      : [{ id: other.id, name: other.name, repositories }];
  });
}
