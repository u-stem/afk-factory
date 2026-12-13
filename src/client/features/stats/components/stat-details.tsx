import { useId } from "react";

import { SettingRow } from "@/client/components/setting-row";
import type { DetailGroup } from "@/client/features/stats/lib/stats-view";
import { cn } from "@/client/lib/utils";
import { METRIC_NONE_TEXT } from "@/shared/metrics-text";

/**
 * 明細。上の4つの数字に出さない数字を、まとまりごとに、名前と値の行で並べる。
 *
 * まとまりの名前を左、行を右に置く。設定の画面の行(`SettingRow`)と同じ組み方である。
 * 値は右に寄せ、桁をそろえる。内訳の行は、上の行の下に字下げして、控えめに出す。
 */
export function StatDetails({ groups }: { groups: readonly DetailGroup[] }) {
  return groups.map((group) => <DetailGroupRow key={group.id} group={group} />);
}

function DetailGroupRow({ group }: { group: DetailGroup }) {
  const titleId = useId();
  return (
    <SettingRow labelId={titleId} title={group.title}>
      <dl aria-labelledby={titleId} className="min-w-0">
        {group.rows.map((row) => (
          <div
            key={row.id}
            className="flex items-baseline justify-between gap-6 border-t border-border/60 py-2 text-sm first:border-t-0 first:pt-0 last:pb-0"
          >
            <dt
              className={cn(
                "text-muted-foreground",
                row.nested && "pl-4 text-[13px]",
              )}
            >
              {row.label}
            </dt>
            {/* 全角のかっこの字の空きを詰める(`halt`)。「75%（9 / 12）」の右端が、ほかの行の値の右端からずれないようにする。 */}
            <dd
              className={cn(
                "shrink-0 text-right tabular-nums [font-feature-settings:'halt']",
                row.value === METRIC_NONE_TEXT && "text-muted-foreground",
              )}
            >
              {row.value}
            </dd>
          </div>
        ))}
      </dl>
    </SettingRow>
  );
}
