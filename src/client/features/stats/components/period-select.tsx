import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/client/components/ui/select";
import {
  parseStatsPeriod,
  STATS_PERIOD_LABELS,
  STATS_PERIODS,
  type StatsPeriod,
} from "@/client/features/stats/lib/stats-period";

/**
 * 統計の期間を選ぶ選択欄。上の帯の右に置く。
 *
 * 読み上げの名前は「期間」。選んだ値は、URL の `period` に結ばれる(呼ぶ側が行う)。
 */
export function PeriodSelect({
  period,
  onChange,
}: {
  period: StatsPeriod;
  onChange: (period: StatsPeriod) => void;
}) {
  return (
    <Select
      value={period}
      onValueChange={(next) => {
        const parsed = parseStatsPeriod(next);
        if (parsed !== undefined) onChange(parsed);
      }}
    >
      <SelectTrigger size="sm" aria-label="期間" className="text-[13px]">
        <SelectValue />
      </SelectTrigger>
      <SelectContent align="end">
        {STATS_PERIODS.map((option) => (
          <SelectItem key={option} value={option} className="text-[13px]">
            {STATS_PERIOD_LABELS[option]}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
