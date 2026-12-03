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
 * 自動で進める設定が切れていた状態から入ったときだけ、保存の後に知らせる。
 *
 * @param deps 設定の保存先と、自動で進める設定が入ったときに呼ぶ関数。
 * @returns 変えた後の設定か、決まりに合わない理由のすべてを返す関数。
 */
export function createUpdateFactorySettings(deps: {
  readonly settings: Pick<FactorySettingsRepository, "get" | "update">;
  /** 切れていた自動で進める設定が入った後に呼ぶ。すぐ着手を確かめるため。 */
  readonly onAutoRunEnabled: () => void;
}): UpdateFactorySettings {
  return (input) => {
    const changes = validateFactorySettingsChanges(input);
    if (!changes.ok) return changes;
    const enabling =
      changes.value.autoRun === true && !deps.settings.get().autoRun;
    const value = deps.settings.update(changes.value);
    if (enabling) deps.onAutoRunEnabled();
    return { ok: true, value };
  };
}
