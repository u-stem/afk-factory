import type { WorkItemStatus } from "@/client/features/work-items/api/work-items-api";
import { StatusIcon } from "@/client/features/work-items/components/kind-status-label";
import type { StatusTone } from "@/client/features/work-items/lib/status-tone";
import { cn } from "@/client/lib/utils";
import { ATTRIBUTE_LABELS, STATUS_LABELS } from "@/shared/work-item-labels";

// 強さは、塗り、枠線、控えめな地の3段階で分ける。色は使わない。利用者が選ぶアクセント色とぶつかるため。
// 高さが変わらないよう、塗るものにも、見えない枠線を持たせる。
const TONE_CLASS = {
  call: "border-transparent bg-foreground text-background",
  live: "border-foreground/45 text-foreground",
  quiet: "border-transparent bg-muted text-muted-foreground",
} as const satisfies Record<StatusTone, string>;

/**
 * 状態を、アイコンと文字のラベルで出す。詳細の見出しの上に置く。
 *
 * 強さで、次に動くのが人かを伝える(`statusToneOf`)。強さは見た目だけなので、状態の文字は、どの強さでも同じにする。
 * 「状態」の見出しは、見える所には置かない。形で伝わるため。読み上げには残す。
 * 置き場がラベルより狭いときは、文字の末尾を省く。長い名前(「マージ後の CI 待ち」)が、隣の操作の下に潜らないようにするため。
 */
export function StatusBadge({
  status,
  tone,
}: {
  status: WorkItemStatus;
  tone: StatusTone;
}) {
  return (
    <span
      className={cn(
        "inline-flex h-6 min-w-0 items-center gap-1.25 rounded-full border pr-2.5 pl-2 text-xs font-medium whitespace-nowrap",
        TONE_CLASS[tone],
      )}
    >
      <StatusIcon status={status} className="size-3.25" />
      <span className="sr-only">{ATTRIBUTE_LABELS.status}: </span>
      <span className="truncate">{STATUS_LABELS[status]}</span>
    </span>
  );
}
