import { Link } from "@tanstack/react-router";

import { FactChip, FactChips } from "@/client/components/fact-chip";
import { Property, PropertyList } from "@/client/components/property-list";
import { WrappedText } from "@/client/components/wrapped-text";
import type { ProductScheduledCheckRow } from "@/client/features/products/api/products-api";
import { CHECK_SECTION_ICONS } from "@/client/features/products/components/check-section-icons";
import {
  CHECK_SECTION_LABELS,
  type CheckSectionId,
} from "@/client/features/products/lib/scheduled-check-sections";
import type { NextRun } from "@/client/features/products/lib/scheduled-check-view";
import { cn } from "@/client/lib/utils";
import { scheduleText } from "@/shared/scheduled-check-text";

// ラベルの強さ。人が動くものは塗り、無効なものは控えめにする。タスクの状態のラベルと同じ3段階である。
const TONES = {
  attention: "border-transparent bg-foreground text-background",
  planned: "border-foreground/45 text-foreground",
  unset: "border-foreground/45 text-foreground",
  disabled: "border-transparent bg-muted text-muted-foreground",
} as const satisfies Record<CheckSectionId, string>;

/** 詳細の名前の上に添える1行。点検であることと、一覧で置く区切りを言う。 */
export function CheckTitleNote({ section }: { section: CheckSectionId }) {
  const Icon = CHECK_SECTION_ICONS[section];
  return (
    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5 text-note">
      <span className="font-medium">点検</span>
      <span
        className={cn(
          "inline-flex h-6 items-center gap-1.25 rounded-full border pr-2.5 pl-2 text-xs font-medium whitespace-nowrap",
          TONES[section],
        )}
      >
        <Icon aria-hidden="true" className="size-3.25" />
        {CHECK_SECTION_LABELS[section]}
      </span>
    </div>
  );
}

type Facts = Pick<
  ProductScheduledCheckRow,
  "product" | "repository" | "setting"
>;

/**
 * 広い幅で、右の欄に置く、点検の設定と予定。
 *
 * @param props.next 次に実行する時刻か、今の動き。予定がなければ undefined。
 */
export function CheckFactList({
  check: { product, repository, setting },
  next,
}: {
  check: Facts;
  next: NextRun | undefined;
}) {
  return (
    <PropertyList>
      <Property label="プロダクト">
        <Link
          to="/products/$id"
          params={{ id: product.id }}
          data-return-focus={`/products/${product.id}`}
          className="rounded-sm font-medium text-pretty underline-offset-4 outline-none hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/50"
        >
          <WrappedText text={product.name} />
        </Link>
      </Property>
      <Property label="リポジトリ">
        <span className="min-w-0 wrap-anywhere">{repository.fullName}</span>
      </Property>
      {setting !== null && (
        <Property label="頻度">
          <span className="tabular-nums">{scheduleText(setting.schedule)}</span>
        </Property>
      )}
      {next !== undefined && (
        <Property label={next.kind === "time" ? "次回" : "状態"}>
          <span className="tabular-nums">{next.text}</span>
        </Property>
      )}
      {/* 渡さないのがふつうなので、渡すときだけ言う。 */}
      {setting?.passGhLogin === true && (
        <Property label="GitHub">認証情報を渡す</Property>
      )}
    </PropertyList>
  );
}

/**
 * スマホの幅で、名前の下に並べる、点検の設定と予定の札。右の欄の代わりである。
 *
 * @param props.next 次に実行する時刻か、今の動き。予定がなければ undefined。
 */
export function CheckChips({
  check: { product, setting },
  next,
}: {
  check: Facts;
  next: NextRun | undefined;
}) {
  return (
    <div className="mt-3.5">
      <FactChips label="プロダクト、頻度、次回など">
        <FactChip>{product.name}</FactChip>
        {setting !== null && (
          <FactChip>{scheduleText(setting.schedule)}</FactChip>
        )}
        {next !== undefined && (
          <FactChip>
            {next.kind === "time" && "次回 "}
            {next.text}
          </FactChip>
        )}
        {setting?.passGhLogin === true && (
          <FactChip>GitHub の認証情報を渡す</FactChip>
        )}
      </FactChips>
    </div>
  );
}
