import type {
  CandidateListFailure,
  ExtensionFieldError,
  ExtensionSaveFailure,
  IssueLabelSaveFailure,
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
  type SingleFieldMessages,
} from "@/client/lib/form-errors";
import { describeIssueLabelPrefixError } from "@/client/lib/issue-label-errors";
import {
  GH_QUERY_FAILURE_TEXTS,
  GH_TOKEN_REJECTED_TEXT,
} from "@/shared/gh-failure-text";

/** プロダクトがないとき(別のタブで消したなど)の文。保存の失敗と、元に戻すの失敗で使う。 */
export const PRODUCT_NOT_FOUND_MESSAGE = "このプロダクトは見つかりません。";

// 名前の欄。追加のダイアログと、設定の画面の「名前」の節にある。
const NAME_FIELDS = ["name"] as const;

// リポジトリの入力欄。
const REPOSITORY_FIELDS = ["repository"] as const;

// 拡張リポジトリの入力欄。
const EXTENSION_FIELDS = ["extension"] as const;

/** 名前の欄のフォーム(追加のダイアログと、設定の画面の「名前」の節)に出すエラー。 */
export type NameFormErrors = FormErrors<"name">;

/** リポジトリの入力欄に出すエラー。 */
type RepositoryFormErrors = FormErrors<"repository">;

/** 拡張リポジトリの入力欄に出すエラー。 */
type ExtensionFormErrors = FormErrors<"extension">;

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
 * 名前の保存の失敗を、名前の欄のフォームに出すエラーにする。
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

// Issue のラベルの接頭辞の欄。
const ISSUE_LABEL_FIELDS = ["prefix"] as const;

/**
 * Issue のラベルの接頭辞の保存の失敗を、欄の下と、保存の操作の近くに出す文にする。
 *
 * @param failure 接頭辞を決める API の失敗。
 * @returns 欄のエラーなら欄の下の文を、そうでなければ保存の操作の近くに出す文を持つ値。
 */
export function issueLabelFailureMessages(
  failure: IssueLabelSaveFailure,
): SingleFieldMessages {
  if (failure.reason === "invalid") {
    const grouped = groupFieldErrors(
      failure.errors,
      ISSUE_LABEL_FIELDS,
      describeIssueLabelPrefixError,
    );
    return { field: grouped.fields.prefix, form: grouped.form };
  }
  if (failure.reason === "not_found") {
    return { field: undefined, form: PRODUCT_NOT_FOUND_MESSAGE };
  }
  return { field: undefined, form: connectionFailureMessage(failure.reason) };
}

/**
 * 名前の保存の失敗を、欄の下と、保存の操作の近くに出す文にする。
 *
 * @param failure 追加か改名の API の失敗。
 * @returns 欄のエラーなら欄の下の文を、そうでなければ保存の操作の近くに出す文を持つ値。
 */
export function nameSaveFailureMessages(
  failure: NameSaveFailure,
): SingleFieldMessages {
  const { fields, form } = nameSaveFailureErrors(failure);
  return { field: fields.name, form };
}

// gh でログインしていないときの文。リポジトリの欄のエラーと、候補の一覧の中に出す。
const GH_UNAUTHENTICATED_MESSAGE =
  "gh でログインできていません。gh auth login でログインしてから、もう一度お試しください。";

/**
 * リポジトリの欄のエラーのコードから、画面に出す文を作る。
 *
 * gh で問い合わせられないときは、種類ごとの文にする。ログインとトークンの問題には、直し方を添える。
 *
 * @param error 登録か戻す API が返したエラーの1件。
 * @returns 日本語の文。
 */
export function describeRepositoryError(error: RepositoryFieldError): string {
  switch (error.code) {
    case "not_found":
      return "リポジトリが見つかりません。";
    case "owner_outside":
      return "リポジトリが、あなたか所属する組織の下にありません。";
    case "no_push":
      return "リポジトリに push できません。";
    case "archived":
      return "リポジトリがアーカイブされています。";
    case "already_registered":
      return "このリポジトリは登録済みです。";
    case "registered_as_extension":
      return "このリポジトリは、拡張リポジトリに結んであるため登録できません。";
    case "invalid_type":
      return "入力の形式が正しくありません。";
    case "gh_unauthenticated":
      return GH_UNAUTHENTICATED_MESSAGE;
    case "gh_token_rejected":
      return `${GH_TOKEN_REJECTED_TEXT}。トークンを確かめてから、もう一度お試しください。`;
    case "gh_missing":
    case "gh_timeout":
    case "gh_network":
    case "gh_rate_limited":
    case "gh_unexpected":
      return `${GH_QUERY_FAILURE_TEXTS[error.code]}。`;
  }
}

/**
 * 拡張リポジトリの欄のエラーのコードから、画面に出す文を作る。
 *
 * 作業するリポジトリと同じ理由は、同じ文にする(`describeRepositoryError`)。
 *
 * @param error 結ぶ API が返したエラーの1件。
 * @returns 日本語の文。
 */
export function describeExtensionError(error: ExtensionFieldError): string {
  if (error.code === "registered_as_work_repository") {
    return "このリポジトリは、作業するリポジトリに登録してあるため結べません。";
  }
  return describeRepositoryError({ field: "repository", code: error.code });
}

/**
 * 拡張リポジトリを結ぶ失敗を、欄の下に出すエラーにする。
 *
 * プロダクトがないこと(`not_found`)は受けない。欄には出さず、画面を読み直して「見つかりません」にするため。
 * 欄に結べないエラー(通信の失敗)も、欄の下に出す。結ぶ操作が、欄そのものであるため。
 *
 * @param failure 結ぶ API の失敗。
 * @returns 欄のエラー。
 */
export function extensionSaveErrors(
  failure: Exclude<ExtensionSaveFailure, { readonly reason: "not_found" }>,
): ExtensionFormErrors {
  if (failure.reason === "invalid" || failure.reason === "unavailable") {
    return groupFieldErrors(
      failure.errors,
      EXTENSION_FIELDS,
      describeExtensionError,
    );
  }
  return { ...NO_ERRORS, form: connectionFailureMessage(failure.reason) };
}

/**
 * リポジトリの登録の失敗を、欄の下に出すエラーにする。
 *
 * プロダクトがないこと(`not_found`)は受けない。欄には出さず、画面を読み直して「見つかりません」にするため。
 * 欄に結べないエラー(通信の失敗)も、欄の下に出す。登録の操作が、欄そのものであるため。
 *
 * @param failure 登録の API の失敗。
 * @returns 欄のエラー。
 */
export function repositorySaveErrors(
  failure: Exclude<RepositorySaveFailure, { readonly reason: "not_found" }>,
): RepositoryFormErrors {
  if (failure.reason === "invalid" || failure.reason === "unavailable") {
    return groupFieldErrors(
      failure.errors,
      REPOSITORY_FIELDS,
      describeRepositoryError,
    );
  }
  return { ...NO_ERRORS, form: connectionFailureMessage(failure.reason) };
}

/**
 * 候補の一覧を読めなかった理由を、一覧の中に出す文にする。
 *
 * @param failure 一覧の API の失敗。
 * @returns 日本語の文。
 */
export function candidateListMessage(failure: CandidateListFailure): string {
  if (failure.reason === "gh") {
    return describeRepositoryError({ field: "repository", code: failure.code });
  }
  return connectionFailureMessage(failure.reason);
}
