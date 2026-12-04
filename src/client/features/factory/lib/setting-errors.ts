import type { SettingsFieldError } from "@/client/features/factory/api/factory-api";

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
