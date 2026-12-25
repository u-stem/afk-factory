import {
  DEFAULT_STAGE_LIMIT_SETTINGS,
  STAGE_LIMIT_RANGES,
  STAGE_STARTS,
} from "@/server/domain/stage-limits";
import type { LimitDefaults } from "@/shared/stage-limit-text";

/** 設定の API が返す、工程の上限の既定の見本。サーバーの本物の値で作る。画面の文が、実行の条件と食い違わないことを確かめるため。 */
export const LIMIT_DEFAULTS: LimitDefaults = {
  values: DEFAULT_STAGE_LIMIT_SETTINGS,
  ranges: STAGE_LIMIT_RANGES,
  starts: STAGE_STARTS,
};
