import {
  BugIcon,
  CircleAlertIcon,
  CircleCheckIcon,
  CircleDashedIcon,
  CirclePauseIcon,
  CircleSlashIcon,
  GitPullRequestIcon,
  LoaderIcon,
  type LucideIcon,
  SparklesIcon,
  WrenchIcon,
} from "lucide-react";

import type {
  RunResult,
  WorkItemKind,
  WorkItemStatus,
} from "@/client/features/work-items/api/work-items-api";
import { SECTION_LABELS } from "@/client/features/work-items/lib/run-labels";
import {
  KIND_LABELS,
  STATUS_LABELS,
} from "@/client/features/work-items/lib/work-item-labels";
import type { SectionId } from "@/client/features/work-items/lib/work-item-sections";
import { cn } from "@/client/lib/utils";

// 種別と状態のアイコンの対応は、ここだけに置く。一覧と詳細が同じアイコンを出すため。
// 種別や状態が増えたら、型の検査がここの漏れを知らせる。
const KIND_ICONS = {
  feature: SparklesIcon,
  bug: BugIcon,
  chore: WrenchIcon,
} as const satisfies Record<WorkItemKind, LucideIcon>;

const STATUS_ICONS = {
  todo: CircleDashedIcon,
  running: LoaderIcon,
  paused: CirclePauseIcon,
  in_review: GitPullRequestIcon,
  done: CircleCheckIcon,
  canceled: CircleSlashIcon,
  failed: CircleAlertIcon,
} as const satisfies Record<WorkItemStatus, LucideIcon>;

// 実行の結果は、それに続く項目の状態と同じアイコンで出す。成功は完了、失敗は失敗、進行中は進行中、一時停止は一時停止、中止は中止。
const RUN_RESULT_ICONS = {
  running: STATUS_ICONS.running,
  paused: STATUS_ICONS.paused,
  succeeded: STATUS_ICONS.done,
  failed: STATUS_ICONS.failed,
  canceled: STATUS_ICONS.canceled,
} as const satisfies Record<RunResult, LucideIcon>;

// アイコンは飾りなので、読み上げから外す。読み上げは隣の文字が担う。
// 色は付けない。アクセント色とぶつかるため。
// 上端でそろえる。ベースラインでそろえると、行の箱が文字だけのときより高くなり、一覧の行の高さが変わるため。
function IconLabel({ icon: Icon, text }: { icon: LucideIcon; text: string }) {
  return (
    <span className="inline-flex items-center gap-1.5 align-top">
      <Icon
        aria-hidden="true"
        className="size-3.5 shrink-0 text-muted-foreground"
      />
      {text}
    </span>
  );
}

/** 種別を、アイコンと文字で出す。文字の大きさと色は、置く場所に従う。 */
export function KindLabel({ kind }: { kind: WorkItemKind }) {
  return <IconLabel icon={KIND_ICONS[kind]} text={KIND_LABELS[kind]} />;
}

/** 状態を、アイコンと文字で出す。文字の大きさと色は、置く場所に従う。 */
export function StatusLabel({ status }: { status: WorkItemStatus }) {
  return <IconLabel icon={STATUS_ICONS[status]} text={STATUS_LABELS[status]} />;
}

/** 未完了の一覧の区切りの見出しを、状態のアイコンと区切りの名前で出す。 */
export function SectionLabel({ section }: { section: SectionId }) {
  return (
    <IconLabel icon={STATUS_ICONS[section]} text={SECTION_LABELS[section]} />
  );
}

/**
 * 実行の結果のアイコンを出す。実行のタブで、回の並びの線の上に置く。飾りなので、読み上げから外す。
 *
 * 進行中のアイコンは、ゆっくり回す。動いていることを示すため。動きを減らす設定では回さない(index.css)。
 * 段階の並びの今の段階にも、同じアイコンを使う。
 *
 * @param className アイコンの大きさと色。
 */
export function RunResultIcon({
  result,
  className,
}: {
  result: RunResult;
  className: string;
}) {
  const Icon = RUN_RESULT_ICONS[result];
  return (
    <Icon
      aria-hidden="true"
      className={cn(
        "shrink-0",
        result === "running" && "animate-[spin_2.4s_linear_infinite]",
        className,
      )}
    />
  );
}
