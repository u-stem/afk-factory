import { useId, useState } from "react";

import { FieldHint } from "@/client/components/form-feedback";
import { SettingRow } from "@/client/components/setting-row";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/client/components/ui/select";
import { useFactoryChoice } from "@/client/features/factory/hooks/use-factory-choice";
import {
  AUTO_UPDATE_INTERVAL_OPTIONS,
  type AutoUpdateIntervalChoice,
  parseAutoUpdateInterval,
} from "@/client/features/factory/lib/auto-update-interval";

/**
 * 「更新の間隔」の行。「自動で更新する」の行の下に置く。選択欄で選び、選んだらすぐ保存する(`useFactoryChoice`)。
 *
 * 選択欄の見た目は、「同じリポジトリで書く数」の行と同じである。
 * 選べない間は、保存した値を見せたまま、開く操作を受けない。
 *
 * @param current ルートの loader が読んだ、今の値。
 * @param unavailableReason 選べない理由の文(`autoUpdateIntervalUnavailableReason`)。選べるときは undefined。
 */
export function AutoUpdateIntervalRow({
  current,
  unavailableReason,
}: {
  current: AutoUpdateIntervalChoice;
  unavailableReason: string | undefined;
}) {
  const titleId = useId();
  const descriptionId = useId();
  const reasonId = useId();
  const interval = useFactoryChoice(
    current,
    "更新の間隔を変えられませんでした。もう一度お試しください。",
    (next) => ({ autoUpdateIntervalHours: next }),
  );
  const unavailable = unavailableReason !== undefined;
  const [open, setOpen] = useState(false);
  // 開いている間に選べなくなったら、閉じる。開いたことを覚えたままだと、また選べるようになったときに、ひとりでに開く。
  if (unavailable && open) setOpen(false);

  return (
    <SettingRow
      labelId={titleId}
      title="更新の間隔"
      description="前の更新が終わってから、次に自動で更新するまで空ける時間です。"
      descriptionId={descriptionId}
    >
      <div className="min-w-0">
        <Select
          open={open}
          onOpenChange={(next) => setOpen(next && !unavailable)}
          value={String(interval.value)}
          onValueChange={(next) => {
            // 閉じたままでも、文字のキーで値が替わる。選べない間は、それも受けない。
            if (unavailable) return;
            const choice = parseAutoUpdateInterval(next);
            if (choice !== undefined) void interval.setValue(choice);
          }}
        >
          {/* 選べないときは、disabled ではなく aria-disabled にする。フォーカスを失わせないため(`SwitchSettingRow` と同じ)。 */}
          <SelectTrigger
            aria-labelledby={titleId}
            aria-describedby={
              unavailable ? `${descriptionId} ${reasonId}` : descriptionId
            }
            aria-disabled={unavailable || undefined}
            className="w-full aria-disabled:cursor-not-allowed aria-disabled:opacity-50 sm:w-60"
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {AUTO_UPDATE_INTERVAL_OPTIONS.map((option) => (
              <SelectItem key={option.value} value={String(option.value)}>
                {option.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <FieldHint id={reasonId} message={unavailableReason} />
      </div>
    </SettingRow>
  );
}
