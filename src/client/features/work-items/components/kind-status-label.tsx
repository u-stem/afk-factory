import {
  BugIcon,
  CalendarClockIcon,
  CircleAlertIcon,
  CircleCheckIcon,
  CircleDashedIcon,
  CirclePauseIcon,
  CircleSlashIcon,
  ClipboardCheckIcon,
  FileCogIcon,
  GitMergeIcon,
  GitPullRequestIcon,
  HandIcon,
  HourglassIcon,
  ListTreeIcon,
  LoaderIcon,
  type LucideIcon,
  MessageCircleQuestionIcon,
  SearchIcon,
  SparklesIcon,
  WrenchIcon,
} from "lucide-react";

import type {
  WorkItemKind,
  WorkItemStatus,
} from "@/client/features/work-items/api/work-items-api";
import { cn } from "@/client/lib/utils";
import { KIND_LABELS, STATUS_LABELS } from "@/shared/work-item-labels";
import { SECTION_LABELS, type SectionId } from "@/shared/work-item-sections";

// 種別と状態のアイコンの対応は、ここだけに置く。一覧と詳細が同じアイコンを出すため。
// 種別や状態が増えたら、型の検査がここの漏れを知らせる。
const KIND_ICONS = {
  feature: SparklesIcon,
  bug: BugIcon,
  chore: WrenchIcon,
  setup: FileCogIcon,
  investigation: SearchIcon,
  review: GitPullRequestIcon,
} as const satisfies Record<WorkItemKind, LucideIcon>;

const STATUS_ICONS = {
  todo: CircleDashedIcon,
  on_hold: HandIcon,
  running: LoaderIcon,
  paused: CirclePauseIcon,
  // 入力待ちは、人に問いかけている状態なので、問いのアイコンにする。色では分けない。
  awaiting_input: MessageCircleQuestionIcon,
  // 確認待ちは、PR の確認待ちも、調査の結果の確認待ちも、同じ名前で、同じアイコンにする。
  // PR のアイコンにすると、調査の項目に PR の印が付くため。PR かどうかは、行の2行目(PR の番号)が言う。
  in_review: ClipboardCheckIcon,
  reported: ClipboardCheckIcon,
  // マージ後の CI 待ちは、マージしたことを言うアイコンにする。確認待ちと違い、人はまだ何もしない。
  merge_checking: GitMergeIcon,
  // 子の完了待ちは、子の項目に分けたことを言う、木の形の並びのアイコンにする。
  // 着手待ちの点線の丸や、進行中の回る印と取り違えないよう、丸でない形を選ぶ。
  awaiting_children: ListTreeIcon,
  done: CircleCheckIcon,
  canceled: CircleSlashIcon,
  failed: CircleAlertIcon,
} as const satisfies Record<WorkItemStatus, LucideIcon>;

// 区切りの見出しのアイコン。状態と同じアイコンにする。次の2つだけは状態ではないので、ここで決める。
// 予約は、日時を待つことを言うアイコンにする。
// レビュー・修正待ちは、待つことを言う砂時計にする。進行中の回る印とも、レビューの種別の印(`GitPullRequestIcon`)とも、取り違えない形である。
const SECTION_ICONS = {
  ...STATUS_ICONS,
  review_waiting: HourglassIcon,
  scheduled: CalendarClockIcon,
} as const satisfies Record<SectionId, LucideIcon>;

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

/** 要対応、自動、保留のタブの、区切りの見出しを、アイコンと区切りの名前で出す。 */
export function SectionLabel({ section }: { section: SectionId }) {
  return (
    <IconLabel icon={SECTION_ICONS[section]} text={SECTION_LABELS[section]} />
  );
}

/**
 * 状態のアイコンだけを出す。飾りなので、読み上げから外す。
 *
 * 段階の並びの印に使う。状態と同じアイコンにするため、対応の表を共有する。
 * 自分では回らない。大きさ、色、回すかどうかは、置く場所が `className` で決める。
 */
export function StatusIcon({
  status,
  className,
}: {
  status: WorkItemStatus;
  className: string;
}) {
  const Icon = STATUS_ICONS[status];
  return <Icon aria-hidden="true" className={cn("shrink-0", className)} />;
}
