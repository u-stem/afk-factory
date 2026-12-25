import {
  COUNT_LIMIT_KEYS,
  type CountLimitSettings,
  DEFAULT_COUNT_LIMIT_SETTINGS,
} from "@/server/domain/count-limits";
import {
  DEFAULT_STAGE_LIMIT_SETTINGS,
  STAGE_LIMIT_KEYS,
  type StageLimitSettings,
} from "@/server/domain/stage-limits";

/** 既定と違う値だけを、1つの列にまとめて保存する上限。工程ごとの上限と、回数と件数の上限である。 */
export type LimitSettings = StageLimitSettings & CountLimitSettings;

/** まとめて保存する上限の、設定の項目名。 */
export type LimitKey = keyof LimitSettings;

const LIMIT_KEYS: readonly LimitKey[] = [
  ...STAGE_LIMIT_KEYS,
  ...COUNT_LIMIT_KEYS,
];

/** まとめて保存する上限の既定。 */
export const DEFAULT_LIMIT_SETTINGS: LimitSettings = {
  ...DEFAULT_STAGE_LIMIT_SETTINGS,
  ...DEFAULT_COUNT_LIMIT_SETTINGS,
};

/**
 * 既定と違う上限だけを、保存する形にする。
 *
 * @param settings 上限の設定。
 * @returns 既定と違う項目。すべて既定なら null。
 */
export function limitOverridesOf(
  settings: LimitSettings,
): Partial<LimitSettings> | null {
  const changed = LIMIT_KEYS.filter(
    (key) => settings[key] !== DEFAULT_LIMIT_SETTINGS[key],
  );
  return changed.length === 0
    ? null
    : Object.fromEntries(changed.map((key) => [key, settings[key]]));
}

/**
 * 保存した上書きを、既定に重ねる。
 *
 * 知らないキーは無視し、正の有限の数でない値は、そのキーだけ既定にする。読めない値を、無制限にしないため。
 * 範囲は見ない。後で範囲を変えても、保存した値がそのまま効くようにするため。
 *
 * @param stored 保存した値。組でなければ、すべて既定にする。
 */
export function restoreLimits(stored: unknown): LimitSettings {
  const saved = new Map<string, unknown>(
    typeof stored === "object" && stored !== null ? Object.entries(stored) : [],
  );
  const overrides = LIMIT_KEYS.flatMap((key) => {
    const value = saved.get(key);
    return typeof value === "number" && Number.isFinite(value) && value > 0
      ? [[key, value] as const]
      : [];
  });
  return { ...DEFAULT_LIMIT_SETTINGS, ...Object.fromEntries(overrides) };
}
