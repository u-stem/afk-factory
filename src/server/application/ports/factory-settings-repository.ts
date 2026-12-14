import type { FactorySettings } from "@/server/domain/factory-settings";
import type { SettingChangeEntry } from "@/server/domain/setting-change";

/** ファクトリー全体の設定の保存先。 */
export interface FactorySettingsRepository {
  /** 今の設定を返す。まだ保存していなければ既定値を返す。 */
  get(): FactorySettings;

  /**
   * 送った項目だけを書き換え、書き換えた後の設定を返す。送った項目がなければ、何も書かずに今の設定を返す。
   *
   * 値が変わった項目ごとに、設定の履歴に1行、同じトランザクションで足す。送られても値が変わらなかった項目は、足さない。
   *
   * @param entry 変えた入口。履歴に書く。
   */
  update(
    changes: Partial<FactorySettings>,
    entry: SettingChangeEntry,
  ): FactorySettings;
}
