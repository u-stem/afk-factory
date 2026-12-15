import { ChevronRightIcon } from "lucide-react";

import type { WorkItemKind } from "@/client/features/work-items/api/work-items-api";
import {
  flowStepsOf,
  flowTextOf,
} from "@/client/features/work-items/lib/flow-steps";
import { cn } from "@/client/lib/utils";
import { type FlowPattern, patternChoicesOf } from "@/shared/flow-pattern";

/**
 * 選んだパターンの流れを、段階と門の並びで見せる。パターンを選ぶ欄の下に置く。
 * 入力は、選んだ結果のパターンだけである。選ぶ欄の作り(ボタンの並びなど)には、頼らない。
 *
 * 並びは、パターンのデータから作る(`flowStepsOf`)ので、状況のタブの段階の並びと食い違わない。
 * 選べるパターンの流れを、すべて同じ場所に重ねて描き、選んでいないものは見えなくする。
 * 箱の高さが一番長い流れで決まるので、選び直しても、狭い幅で折り返しても、周りの欄が動かない。
 * 見えている並びは、読み上げの対象にしない。代わりに、選んだ流れを1文にして、読み上げの領域で伝える。
 * 領域は、選び直したときに1度だけ、控えめに読み上げられる。選ぶ欄の説明(`aria-describedby`)に結ぶために、呼ぶ側が使う。
 *
 * @param props `pattern` は、選んでいるパターン(種別の既定を含む)。`id` は、読み上げの領域の ID で、呼ぶ側が、選ぶ欄の `aria-describedby` に結ぶ。
 */
export function PatternFlow({
  kind,
  pattern,
  id,
}: {
  kind: WorkItemKind;
  pattern: FlowPattern;
  id: string;
}) {
  return (
    <div className="grid text-sm text-muted-foreground">
      {patternChoicesOf(kind).map((choice) => (
        // 矢印は、後ろの段階の前に置く。折り返しても、矢印が行の終わりに残らず、後ろの段階と一緒に次の行へ移る。
        <ol
          key={choice}
          data-pattern={choice}
          aria-hidden="true"
          className={cn(
            "col-start-1 row-start-1 flex flex-wrap items-center gap-x-1.5 gap-y-1",
            choice !== pattern && "invisible",
          )}
        >
          {flowStepsOf(kind, choice).map((step, index) => (
            <li
              key={step.id}
              className="flex items-center gap-1.5 whitespace-nowrap"
            >
              {index > 0 && <ChevronRightIcon className="size-3.5 shrink-0" />}
              {step.label}
            </li>
          ))}
        </ol>
      ))}
      <p id={id} role="status" className="sr-only">
        流れ: {flowTextOf(flowStepsOf(kind, pattern))}
      </p>
    </div>
  );
}
