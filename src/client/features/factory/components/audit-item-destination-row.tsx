import { useId } from "react";

import { SettingRow } from "@/client/components/setting-row";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/client/components/ui/select";
import type { FactorySettings } from "@/client/features/factory/api/factory-api";
import { useFactoryChoice } from "@/client/features/factory/hooks/use-factory-choice";
import {
  destinationChoice,
  destinationOptions,
  NO_DESTINATION,
  NO_DESTINATION_LABEL,
  parseDestinationChoice,
} from "@/client/lib/audit-item-destination";
import type { ProductSummary } from "@/shared/api-types";

/** 「改善案のタスクの行き先」の行の名前。 */
const TITLE = "改善案のタスクの行き先";

/** 行の説明。 */
const DESCRIPTION =
  "改善案の「タスクにする」を押すと、ここにタスクを作ります。選ばなければ、追加のダイアログで、内容を確かめてから足します。新しいモデルが動いたときは、指示を見直すタスクを、ここに保留で足します。";

/**
 * 「改善案のタスクの行き先」の行。プロダクトと、そのリポジトリの組を選ぶ。
 *
 * 選んだらすぐ保存する(「保存」は置かない)。保存の扱いは、「レビューの書き方」の選択欄と同じである(`useFactoryChoice`)。
 * 選択肢は、生きているプロダクトの、作業するリポジトリである。拡張リポジトリは、タスクのリポジトリに選べないので、出さない。
 * 保存した行き先が、消したプロダクトか、外したリポジトリを指しているときは、「なし」を見せる。サーバーも、その行き先は使わない。
 *
 * @param props.destination 設定の行き先。
 * @param props.products 生きているプロダクト。ルートの loader が読んだもの。
 */
export function AuditItemDestinationRow({
  destination,
  products,
}: {
  destination: FactorySettings["auditItemDestination"];
  products: readonly ProductSummary[];
}) {
  const titleId = useId();
  const options = destinationOptions(products);
  const choice = useFactoryChoice(
    destinationChoice(destination, products),
    "改善案のタスクの行き先を変えられませんでした。もう一度お試しください。",
    (next) => {
      const parsed = parseDestinationChoice(next, products);
      return parsed === undefined ? {} : { auditItemDestination: parsed };
    },
  );

  return (
    <SettingRow labelId={titleId} title={TITLE} description={DESCRIPTION}>
      <div className="min-w-0">
        <Select
          value={choice.value}
          onValueChange={(next) => {
            if (parseDestinationChoice(next, products) !== undefined) {
              void choice.setValue(next);
            }
          }}
        >
          <SelectTrigger aria-labelledby={titleId} className="w-full sm:w-80">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={NO_DESTINATION}>
              {NO_DESTINATION_LABEL}
            </SelectItem>
            {options.map((option) => (
              <SelectItem key={option.value} value={option.value}>
                {option.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
    </SettingRow>
  );
}
