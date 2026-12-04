import type { SettingsFieldError } from "@/client/features/factory/api/factory-api";

/**
 * 設定の更新の API が返したエラーから、欄の下に出す文を作る。
 *
 * 範囲は、サーバーが返した値で書く。決まりの正本を、サーバーの domain の1か所にするため。
 *
 * @param error 設定の更新の API が返したエラーの1件。
 * @returns 日本語の文。文は欄の下に出すので、欄の名前は含めない。
 */
export function settingErrorMessage(error: SettingsFieldError): string {
  if (error.code !== "out_of_range") return "数で入れてください。";
  const kind = error.integer ? "整数" : "数";
  return `${error.min} から ${error.max} の${kind}で入れてください。`;
}
