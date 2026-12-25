import type { FactorySettings } from "@/client/features/factory/api/factory-api";

/** 「更新の間隔」の値(時間)。0 は、空けないこと。 */
export type AutoUpdateIntervalChoice =
  FactorySettings["autoUpdateIntervalHours"];

// 値の一覧。サーバーの一覧(`AUTO_UPDATE_INTERVAL_HOURS`)と同じ並びである。層の向きで import できないので、テストが突き合わせる。
// サーバーの応答の型にない値は、型検査が断る。
const VALUES = [
  0, 1, 3, 6, 12, 24,
] as const satisfies readonly AutoUpdateIntervalChoice[];

/** 「更新の間隔」の選択肢。この並びで出す。 */
export const AUTO_UPDATE_INTERVAL_OPTIONS: readonly {
  readonly value: AutoUpdateIntervalChoice;
  readonly label: string;
}[] = VALUES.map((value) => ({
  value,
  label: value === 0 ? "空けない" : `${value}時間`,
}));

/**
 * 選択欄が返した文字列を、選択肢の値にする。
 *
 * @param raw 選択欄が返した文字列。
 * @returns 選択肢の値。どれでもなければ undefined。
 */
export function parseAutoUpdateInterval(
  raw: string,
): AutoUpdateIntervalChoice | undefined {
  return AUTO_UPDATE_INTERVAL_OPTIONS.find(
    (option) => String(option.value) === raw,
  )?.value;
}
