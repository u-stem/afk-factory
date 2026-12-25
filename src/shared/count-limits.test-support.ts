import { DEFAULT_COUNT_LIMIT_SETTINGS } from "@/server/domain/count-limits";
import type { CountLimitValues } from "@/shared/count-limit-text";

/** 設定の API が返す、回数と件数の上限の既定の見本。サーバーの本物の値で作る。 */
export const COUNT_LIMIT_DEFAULTS: CountLimitValues =
  DEFAULT_COUNT_LIMIT_SETTINGS;
