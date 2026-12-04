import type {
  NameFieldError,
  NameSaveFailure,
  RepositoryCandidate,
  RepositoryFieldError,
  RepositorySaveFailure,
} from "@/client/features/products/api/products-api";
import {
  connectionFailureMessage,
  type FormErrors,
  groupFieldErrors,
  NO_ERRORS,
} from "@/client/lib/form-errors";

/** プロダクトがないとき(別のタブで消したなど)の文。保存の失敗と、元に戻すの失敗で使う。 */
export const PRODUCT_NOT_FOUND_MESSAGE = "このプロダクトは見つかりません。";

// 名前のダイアログの欄。
const NAME_FIELDS = ["name"] as const;

// リポジトリの入力欄。
const REPOSITORY_FIELDS = ["repository"] as const;

/** 名前のダイアログに出すエラー。 */
export type NameFormErrors = FormErrors<"name">;

/** リポジトリの入力欄に出すエラー。 */
type RepositoryFormErrors = FormErrors<"repository">;

/**
 * 名前の欄のエラーのコードから、画面に出す文を作る。
 *
 * 文は欄の下に出すので、欄の名前は含めない。上限の値は、サーバーが返した値を使う(決まりの SSOT を domain の1か所にするため)。
 *
 * @param error 追加と改名の API が返したエラーの1件。
 * @returns 日本語の文。
 */
export function describeNameError(error: NameFieldError): string {
  switch (error.code) {
    case "required":
      return "入力してください。";
    case "too_long":
      return `${error.max}文字以内で入力してください。`;
    case "name_taken":
      return "同じ名前のプロダクトがあります。";
    case "invalid_type":
      return "入力の形式が正しくありません。";
  }
}

/**
 * 名前の保存の失敗を、ダイアログに出すエラーにする。
 *
 * @param failure 追加か改名の API の失敗。
 * @returns 欄のエラーなら名前の欄の文を、そうでなければ保存の操作の近くに出す文を持つエラー。
 */
export function nameSaveFailureErrors(
  failure: NameSaveFailure,
): NameFormErrors {
  if (failure.reason === "invalid") {
    return groupFieldErrors(failure.errors, NAME_FIELDS, describeNameError);
  }
  if (failure.reason === "not_found") {
    return { ...NO_ERRORS, form: PRODUCT_NOT_FOUND_MESSAGE };
  }
  return { ...NO_ERRORS, form: connectionFailureMessage(failure.reason) };
}

/** 名前だけの入力が、2つ以上の owner で見つかったときの文。候補のボタンの上に出し、読み上げでも知らせる。 */
export const REPOSITORY_AMBIGUOUS_MESSAGE =
  "複数の owner に見つかりました。登録するリポジトリを選んでください。";

// 名前だけの入力で探した owner の、どれにも見つからなかったときの文。
// owner が2つなら「どちらにも」、3つ以上なら「いずれにも」と言う。
function notFoundUnderOwners(searched: {
  readonly name: string;
  readonly owners: readonly string[];
}): string {
  const owners = searched.owners.join("、");
  if (searched.owners.length === 1) {
    return `${owners} に ${searched.name} が見つかりません。`;
  }
  const scope = searched.owners.length === 2 ? "どちらにも" : "いずれにも";
  return `${owners} の${scope} ${searched.name} が見つかりません。`;
}

// 形の誤りの文。owner がないときの文も、これに続けて書く。
const INVALID_FORMAT_MESSAGE =
  "owner/name か GitHub の URL で入力してください。";

/**
 * リポジトリの欄のエラーのコードから、画面に出す文を作る。
 *
 * `gh` を使えないときは、直し方を添える。
 *
 * @param error 登録か戻す API が返したエラーの1件。
 * @returns 日本語の文。
 */
export function describeRepositoryError(error: RepositoryFieldError): string {
  switch (error.code) {
    case "required":
      return "入力してください。";
    case "invalid_format":
      return INVALID_FORMAT_MESSAGE;
    case "owner_required":
      // 画面は、この文の後ろに、設定の GitHub の節へのリンクを添える(repositories-section.tsx)。
      return `${INVALID_FORMAT_MESSAGE}設定で owner を登録すると、名前だけで登録できます。`;
    case "gh_unavailable":
      return "gh で GitHub に問い合わせられませんでした。gh が入っているかと、ネットワークにつながっているかを確かめて、もう一度お試しください。";
    case "gh_unauthenticated":
      return "gh でログインできていません。gh auth login でログインしてから、もう一度お試しください。";
    case "gh_token_rejected":
      return "GH_TOKEN または GITHUB_TOKEN のトークンを GitHub が受け付けませんでした。トークンを確かめてから、もう一度お試しください。";
    case "not_found":
      return error.searched === undefined
        ? "リポジトリが見つからないか、読む権限がありません。名前と、gh でログインしているアカウントを確かめてください。"
        : notFoundUnderOwners(error.searched);
    case "ambiguous":
      return REPOSITORY_AMBIGUOUS_MESSAGE;
    case "already_registered":
      return "このリポジトリは登録済みです。";
    case "invalid_type":
      return "入力の形式が正しくありません。";
  }
}

/** リポジトリの登録に失敗したときに、入力欄の周りに出すもの。 */
type RepositorySaveFeedback = {
  /** 欄の下に出すエラー。名前だけの入力の `ambiguous` は、エラーにしない。 */
  readonly errors: RepositoryFormErrors;
  /** 名前だけの入力が、2つ以上の owner で見つかったときの候補。なければ空。 */
  readonly candidates: readonly RepositoryCandidate[];
  /** owner がなくて名前だけでは登録できないとき、設定の GitHub の節へのリンクを添えるか。 */
  readonly linksToOwners: boolean;
  /** 読み上げる文。 */
  readonly announcement: string;
};

/**
 * リポジトリの登録の失敗を、入力欄の周りに出すものにする。
 *
 * プロダクトがないこと(`not_found`)は受けない。欄には出さず、画面を読み直して「見つかりません」にするため(useAddRepositoryForm)。
 * 名前だけの入力が2つ以上の owner で見つかったこと(`ambiguous`)は、誤りではなく選んでもらうことなので、欄のエラーにせず候補として返す。
 *
 * @param failure 登録の API の失敗。
 * @returns 欄のエラー、候補、設定へのリンクを添えるか、読み上げる文。
 */
export function repositorySaveFeedback(
  failure: Exclude<RepositorySaveFailure, { readonly reason: "not_found" }>,
): RepositorySaveFeedback {
  if (failure.reason !== "invalid") {
    const form = connectionFailureMessage(failure.reason);
    return {
      errors: { ...NO_ERRORS, form },
      candidates: [],
      linksToOwners: false,
      announcement: form,
    };
  }
  const candidates = failure.errors.flatMap((error) =>
    error.code === "ambiguous" ? error.candidates : [],
  );
  const errors = groupFieldErrors(
    failure.errors.filter((error) => error.code !== "ambiguous"),
    REPOSITORY_FIELDS,
    describeRepositoryError,
  );
  return {
    errors,
    candidates,
    linksToOwners: failure.errors.some(
      (error) => error.code === "owner_required",
    ),
    announcement:
      errors.fields.repository ??
      errors.form ??
      (candidates.length > 0 ? REPOSITORY_AMBIGUOUS_MESSAGE : ""),
  };
}
