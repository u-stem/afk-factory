import type { FactorySettings } from "@/server/domain/factory-settings";

/** ファクトリー全体の設定の保存先。 */
export interface FactorySettingsRepository {
  /** 今の設定を返す。まだ保存していなければ既定値を返す。 */
  get(): FactorySettings;

  /** 送った項目だけを書き換え、書き換えた後の設定を返す。送った項目がなければ、何も書かずに今の設定を返す。 */
  update(changes: Partial<FactorySettings>): FactorySettings;
}
