import { Link } from "@tanstack/react-router";
import {
  CircleCheckIcon,
  CircleDashedIcon,
  CirclePlusIcon,
  CircleSlashIcon,
  type LucideIcon,
  TriangleAlertIcon,
} from "lucide-react";
import { AnimatePresence, m } from "motion/react";
import { useId } from "react";

import { LIST_BOX } from "@/client/components/list-section";
import { WrappedText } from "@/client/components/wrapped-text";
import type { CheckResultView } from "@/client/features/products/lib/scheduled-check-view";
import { ROW_PRESENCE } from "@/client/lib/motion";
import { cn } from "@/client/lib/utils";

// 結果ごとのアイコン。色では分けず、形と文で見分ける。
const OUTCOME_ICONS = {
  passed: CircleCheckIcon,
  item_added: CirclePlusIcon,
  previous_open: CircleSlashIcon,
  same_as_declined: CircleSlashIcon,
  problem: TriangleAlertIcon,
  unverified: CircleDashedIcon,
  cannot_run: TriangleAlertIcon,
  interrupted: CircleDashedIcon,
  failed: TriangleAlertIcon,
} as const satisfies Record<CheckResultView["outcome"], LucideIcon>;

function ResultRow({
  result: { at, outcome, text, workItem },
}: {
  result: CheckResultView;
}) {
  const Icon = OUTCOME_ICONS[outcome];
  // 問題のなかった回は、読まなくてよいので、控えめにする。
  const quiet = outcome === "passed";
  return (
    <m.li
      className="relative overflow-clip before:pointer-events-none before:absolute before:inset-x-0 before:top-0 before:h-px before:bg-border first:before:hidden"
      initial={{ height: 0, opacity: 0 }}
      animate={{ height: "auto", opacity: 1 }}
      exit={{ height: 0, opacity: 0 }}
      transition={ROW_PRESENCE}
    >
      <div className="flex items-center gap-3 px-3.5 py-2 text-row">
        <Icon
          aria-hidden="true"
          className={cn("size-4 shrink-0", quiet && "text-muted-foreground")}
        />
        <span
          className={cn("min-w-0 flex-1 text-pretty", !quiet && "font-medium")}
        >
          <WrappedText text={text} />
          {workItem !== null && (
            <>
              {" "}
              <Link
                to="/items/$id"
                params={{ id: workItem.id }}
                data-return-focus={`/items/${workItem.id}`}
                // リンクだけを順に読むと、番号だけでは、何の番号かが分からないため。
                aria-label={`タスク ${workItem.text}`}
                className="rounded-sm whitespace-nowrap tabular-nums underline underline-offset-4 outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
              >
                {workItem.text}
              </Link>
            </>
          )}
        </span>
        <span className="shrink-0 text-row-note text-muted-foreground tabular-nums">
          {at}
        </span>
      </div>
    </m.li>
  );
}

/**
 * 点検の詳細の「最近の結果」。新しい順に、結果と時刻を並べる。
 *
 * タスクを追加した回には、そのタスクへのリンクを添える。タスクを削除していれば、結果だけを出す。
 */
export function ScheduledCheckResults({
  results,
}: {
  results: readonly CheckResultView[];
}) {
  const headingId = useId();
  return (
    <section aria-labelledby={headingId}>
      <h2 id={headingId} className="text-sm font-medium text-muted-foreground">
        最近の結果
      </h2>
      {results.length === 0 ? (
        <p className="mt-3 text-row">まだ実行していません</p>
      ) : (
        // 印を消した一覧は、WebKit で一覧の意味を失う。role で戻す。
        <ol role="list" className={cn(LIST_BOX, "mt-3 overflow-clip")}>
          <AnimatePresence initial={false}>
            {results.map((result) => (
              <ResultRow key={result.id} result={result} />
            ))}
          </AnimatePresence>
        </ol>
      )}
    </section>
  );
}
