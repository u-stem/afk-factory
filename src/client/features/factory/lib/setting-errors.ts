import type {
  FactorySettings,
  SettingsFieldError,
  SettingsSaveFailure,
} from "@/client/features/factory/api/factory-api";
import {
  connectionFailureMessage,
  groupFieldErrors,
  type SingleFieldMessages,
} from "@/client/lib/form-errors";
import { describeIssueLabelPrefixError } from "@/client/lib/issue-label-errors";

/**
 * 設定の更新の API が返したエラーから、欄の下に出す文を作る。
 *
 * 範囲は、サーバーが返した値で書く。決まりの SSOT を、サーバーの domain の1か所にするため。
 *
 * @param error 設定の更新の API が返したエラーの1件。
 * @param fieldName 文の頭に付ける欄の名前(`時間` など)。1つの行に欄が2つあり、どの欄の誤りかを文で伝えるときに渡す。
 *   省くと、欄の名前を含めない。欄が1つなら、すぐ上の欄のことだと分かるため。
 * @returns 日本語の文。
 */
export function settingErrorMessage(
  error: SettingsFieldError,
  fieldName?: string,
): string {
  const subject = fieldName === undefined ? "" : `${fieldName}は`;
  if (error.code !== "out_of_range") return `${subject}数で入れてください。`;
  const kind = error.integer ? "整数" : "数";
  // 範囲の数の前には空白を置くので、欄の名前の後にも空白を足す。
  const lead = subject === "" ? "" : `${subject} `;
  return `${lead}${error.min} から ${error.max} の${kind}で入れてください。`;
}

// 接頭辞の欄に届くコードを、欄の文にする。範囲と鍵と署名のコードは、数とタスクとコミットの署名の欄のものなので、この欄には届かない。形式の誤りと同じ文にする。
function describeIssueLabelError(error: SettingsFieldError): string {
  switch (error.code) {
    case "out_of_range":
    case "locked":
    case "line_too_long":
    case "too_many_lines":
    case "unusable_character":
    case "closing_reference":
    case "malformed_co_author":
      return describeIssueLabelPrefixError({ code: "invalid_type" });
    case "required":
    case "invalid_value":
    case "too_long":
    case "invalid_type":
      return describeIssueLabelPrefixError(error);
  }
}

// 欄が1つの行の、保存の失敗を、欄の下と、保存の操作の近くに出す文に振り分ける。
function singleFieldFailureMessages(
  failure: SettingsSaveFailure,
  field: keyof FactorySettings,
  describe: (error: SettingsFieldError) => string,
): SingleFieldMessages {
  if (failure.reason !== "invalid") {
    return { field: undefined, form: connectionFailureMessage(failure.reason) };
  }
  const grouped = groupFieldErrors(failure.errors, [field], describe);
  return { field: grouped.fields[field], form: grouped.form };
}

/**
 * Issue のラベルの接頭辞の保存の失敗を、欄の下と、保存の操作の近くに出す文にする。
 *
 * @param failure 設定の更新の失敗。
 * @returns 欄のエラーなら欄の下の文を、そうでなければ保存の操作の近くに出す文を持つ値。
 */
export function issueLabelFailureMessages(
  failure: SettingsSaveFailure,
): SingleFieldMessages {
  return singleFieldFailureMessages(
    failure,
    "issueLabelPrefix",
    describeIssueLabelError,
  );
}

// 署名の欄のエラーを、断る理由ごとの文にする。範囲、鍵、文字数のコードは、ほかの欄のものなので、この欄には届かない。形式の誤りと同じ文にする。
function describeCommitSignatureError(error: SettingsFieldError): string {
  switch (error.code) {
    case "required":
      return "入力してください。";
    case "line_too_long":
      return `1行は${error.max}文字以内にしてください。`;
    case "too_many_lines":
      return `空の行も数えて、${error.max}行以内にしてください。`;
    case "unusable_character":
      return "タブか見えない文字が入っています。一部の絵文字も、見えない文字を含むため使えません。";
    case "closing_reference":
      return "Issue を閉じる語の後に、Issue の番号や URL を続けないでください。";
    case "malformed_co_author":
      return "Co-Authored-By の行は「名前 <メールアドレス>」の形で書いてください。";
    case "out_of_range":
    case "locked":
    case "too_long":
    case "invalid_value":
    case "invalid_type":
      return "入力の形式が正しくありません。";
  }
}

/**
 * コミットの署名の保存の失敗を、欄の下と、保存の操作の近くに出す文にする。
 *
 * 断る理由がいくつもあるときは、サーバーが返した最初の1件だけを出す。
 *
 * @param failure 設定の更新の失敗。
 * @returns 欄のエラーなら欄の下の文を、そうでなければ保存の操作の近くに出す文を持つ値。
 */
export function commitSignatureFailureMessages(
  failure: SettingsSaveFailure,
): SingleFieldMessages {
  return singleFieldFailureMessages(
    failure,
    "commitSignature",
    describeCommitSignatureError,
  );
}
