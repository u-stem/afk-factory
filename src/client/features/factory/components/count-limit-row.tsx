import type { Factory } from "@/client/features/factory/api/factory-api";
import { NumberSettingRow } from "@/client/features/factory/components/number-setting-row";
import {
  COUNT_LIMIT_TEXTS,
  countLimitChangedText,
  type CountLimitKey,
} from "@/shared/count-limit-text";

/**
 * 回数か件数の上限の1行。欄と「保存」を置き、既定から変えた行には「既定に戻す」を出す。
 *
 * 題と単位は、設定の変更の履歴と揃えるため、ここでは受け取らずに `COUNT_LIMIT_TEXTS` から取る。
 */
export function CountLimitRow({
  field,
  description,
  factory,
}: {
  field: CountLimitKey;
  description?: string;
  factory: Factory;
}) {
  const { settings, countLimitDefaults } = factory;
  const { title, unit } = COUNT_LIMIT_TEXTS[field];
  return (
    <NumberSettingRow
      title={title}
      {...(description === undefined ? {} : { description })}
      fields={[{ field, unit, unitBefore: false, inputMode: "numeric" }]}
      initial={settings}
      defaults={countLimitDefaults}
      changed={countLimitChangedText(field, settings, countLimitDefaults)}
    />
  );
}
