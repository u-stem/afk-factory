import type { FactorySettingsRepository } from "@/server/application/ports/factory-settings-repository";
import {
  type FactorySettings,
  validateFactorySettingsChanges,
} from "@/server/domain/factory-settings";
import type { Result } from "@/server/domain/validation";

export type UpdateFactorySettings = (
  input: Partial<Record<keyof FactorySettings, unknown>>,
) => Result<FactorySettings>;

/**
 * ファクトリー全体の設定を変えるユースケースを作る。
 *
 * 送られた項目だけを確かめて変える。1つでも決まりに合わなければ、何も変えない。
 *
 * @param deps 設定の保存先。
 * @returns 変えた後の設定か、決まりに合わない理由のすべてを返す関数。
 */
export function createUpdateFactorySettings(deps: {
  readonly settings: Pick<FactorySettingsRepository, "update">;
}): UpdateFactorySettings {
  return (input) => {
    const changes = validateFactorySettingsChanges(input);
    return changes.ok
      ? { ok: true, value: deps.settings.update(changes.value) }
      : changes;
  };
}
