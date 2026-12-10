import {
  countGraphemes,
  type FieldError,
  type Result,
} from "@/server/domain/validation";

// 上限などの決まりは、ここの関数だけに書く。
// 画面と presentation には書かない。サーバーが返したエラーを、画面が欄の下に出す。
const NAME_MAX_LENGTH = 100;

/**
 * プロダクトの名前が受け付けられない理由。API の 400 と 409 の本文に、そのまま載る。
 *
 * 作業項目の `FieldError` とは分ける。混ぜると、作業項目の画面の網羅的な `switch` に、届かないコードの分岐が増えるため。
 */
export type ProductFieldError =
  | { readonly field: "name"; readonly code: "required" }
  | { readonly field: "name"; readonly code: "too_long"; readonly max: number }
  | { readonly field: "name"; readonly code: "name_taken" };

/** プロダクト自身の値。 */
export type ProductValues = {
  readonly id: string;
  readonly name: string;
  readonly createdAt: Date;
  /** 名前を最後に変えた時刻。作ったときは `createdAt` と同じ。リポジトリの増減では変えない。 */
  readonly updatedAt: Date;
};

/** 生きているプロダクトと、名前がぶつかったこと。 */
export const NAME_TAKEN: ProductFieldError = {
  field: "name",
  code: "name_taken",
};

/** 登録したリポジトリ。`fullName` は GitHub が返した正式な `owner/name`。`githubId` は、ID を持つ前に登録した行では null。 */
type RegisteredRepository = {
  readonly id: string;
  readonly fullName: string;
  readonly githubId: string | null;
};

/**
 * プロダクトに結んだ拡張リポジトリ。`fullName` は、結んだときに GitHub が返した正式な `owner/name`。
 *
 * `githubId` は、いつも持つ。登録のときに、ID で GitHub に確かめ直して結ぶため。
 * 名前は、着手の前の確かめが GitHub に ID で問い合わせたときに、今の名前に書き戻す。
 */
export type ProductExtension = {
  readonly fullName: string;
  readonly githubId: string;
};

/**
 * DB から読み戻した、生きているプロダクト。
 *
 * プロダクトは、作業項目が属する単位で、スクラムの「プロダクトのバックログ」にあたる。
 * リポジトリは `fullName` の順に並ぶ。拡張リポジトリは、結んでいなければ null。
 */
export type Product = ProductValues & {
  readonly repositories: readonly RegisteredRepository[];
  readonly extension: ProductExtension | null;
  /** Issue のラベルの接頭辞。決めていなければ null で、ファクトリー全体の接頭辞を使う(`effectiveIssueLabelPrefix`)。 */
  readonly issueLabelPrefix: string | null;
  /** 属する作業項目のうち、生きているものの数。消す前に確かめるかを、画面が決めるのに使う。 */
  readonly workItemCount: number;
};

/** サイドバーに並べるプロダクト。 */
export type ProductSummary = {
  readonly id: string;
  readonly name: string;
};

/**
 * プロダクトを作るときだけ呼ぶ、ID と時刻の取り出し口。
 *
 * 値でなく関数で受けるのは、決まりに合わない入力のために ID を使い切らないため。
 */
type ProductSource = {
  readonly generateId: () => string;
  readonly now: () => Date;
};

/**
 * プロダクトの名前を、決まりに合うか確かめてから揃える。
 *
 * 前後の空白を除き、NFC に揃えてから数える。大文字と小文字は区別する。
 * 生きているプロダクトとの重複は、ここでは見ない。保存先の一意の制約が受け持つ。
 *
 * @param input 利用者が入力した名前。
 * @returns 決まりに合えば揃えた名前を、合わなければ理由を返す。
 */
export function validateProductName(
  input: string,
): Result<string, ProductFieldError> {
  const name = input.trim().normalize("NFC");
  const length = countGraphemes(name);
  if (length === 0) {
    return { ok: false, errors: [{ field: "name", code: "required" }] };
  }
  if (length > NAME_MAX_LENGTH) {
    return {
      ok: false,
      errors: [{ field: "name", code: "too_long", max: NAME_MAX_LENGTH }],
    };
  }
  return { ok: true, value: name };
}

/**
 * 決まりに合う名前から、新しいプロダクトを作る。
 *
 * ID、時刻の順に、`source` から1度ずつ取り出す。
 *
 * @param name `validateProductName` が揃えた名前。
 * @param source ID と時刻を取り出す関数。呼び出し側が ports から作って渡す。
 * @returns 作った時刻と更新日時を同じにしたプロダクト。
 */
export function createProduct(
  name: string,
  source: ProductSource,
): ProductValues {
  const id = source.generateId();
  // 作った時刻と更新日時を同じ値にするため、時刻は1度だけ読む。
  const now = source.now();
  return { id, name, createdAt: now, updatedAt: now };
}

/**
 * 今のプロダクトに、新しい名前を当てる。
 *
 * @param product 今のプロダクト。
 * @param name `validateProductName` が揃えた名前。
 * @returns 名前が変わるなら新しい名前。変わらなければ undefined で、書かなくてよいことを表す。大文字と小文字の違いも変わったとみなす。
 */
export function applyProductRename(
  product: { readonly name: string },
  name: string,
): string | undefined {
  return name === product.name ? undefined : name;
}

/**
 * DB から読み戻した値を、プロダクトの値に戻す。
 *
 * 名前の上限は見ない。後で上限を変えても、古い行を読めるようにするため。
 *
 * @param stored DB の1行。
 * @returns 作った時刻と更新日時が正しければプロダクトの値を、正しくなければ理由を返す。
 */
export function restoreProduct(stored: ProductValues): Result<ProductValues> {
  const errors = [
    ...invalidTime("createdAt", stored.createdAt),
    ...invalidTime("updatedAt", stored.updatedAt),
  ];
  if (errors.length > 0) return { ok: false, errors };
  return { ok: true, value: stored };
}

function invalidTime(field: string, time: Date): FieldError[] {
  return Number.isNaN(time.getTime()) ? [{ field, code: "invalid_value" }] : [];
}
