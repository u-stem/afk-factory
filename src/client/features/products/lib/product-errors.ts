import type {
  NameFieldError,
  NameSaveFailure,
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
export type RepositoryFormErrors = FormErrors<"repository">;

/**
 * 名前の欄のエラーのコードから、画面に出す文を作る。
 *
 * 文は欄の下に出すので、欄の名前は含めない。上限の値は、サーバーが返した値を使う(決まりの正本を domain の1か所にするため)。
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
      return "owner/name か GitHub の URL で入力してください。";
    case "gh_unavailable":
      return "gh で GitHub に問い合わせられませんでした。gh が入っているかと、ネットワークにつながっているかを確かめて、もう一度お試しください。";
    case "gh_unauthenticated":
      return "gh でログインできていません。gh auth login でログインしてから、もう一度お試しください。";
    case "gh_token_rejected":
      return "GH_TOKEN または GITHUB_TOKEN のトークンを GitHub が受け付けませんでした。トークンを確かめてから、もう一度お試しください。";
    case "not_found":
      return "リポジトリが見つからないか、読む権限がありません。名前と、gh でログインしているアカウントを確かめてください。";
    case "already_registered":
      return "このリポジトリは登録済みです。";
    case "invalid_type":
      return "入力の形式が正しくありません。";
  }
}

/**
 * リポジトリの登録の失敗を、入力欄に出すエラーにする。
 *
 * プロダクトがないこと(`not_found`)は受けない。欄には出さず、画面を読み直して「見つかりません」にするため(useAddRepositoryForm)。
 *
 * @param failure 登録の API の失敗。
 * @returns 欄のエラーならリポジトリの欄の文を、そうでなければ欄に結べない文を持つエラー。
 */
export function repositorySaveFailureErrors(
  failure: Exclude<RepositorySaveFailure, { readonly reason: "not_found" }>,
): RepositoryFormErrors {
  if (failure.reason === "invalid") {
    return groupFieldErrors(
      failure.errors,
      REPOSITORY_FIELDS,
      describeRepositoryError,
    );
  }
  return { ...NO_ERRORS, form: connectionFailureMessage(failure.reason) };
}
