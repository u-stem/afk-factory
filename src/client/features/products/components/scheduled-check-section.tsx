import { Link } from "@tanstack/react-router";
import { AnimatePresence, m } from "motion/react";
import { type ReactNode, useId } from "react";

import { DisclosureBody } from "@/client/components/disclosure";
import { LIST_BOX, ListSectionHeading } from "@/client/components/list-section";
import { NextActionLabel } from "@/client/components/next-action-label";
import { useOnPhone } from "@/client/components/phone-mode";
import { ProductMark } from "@/client/components/product-mark";
import { WrappedText } from "@/client/components/wrapped-text";
import { CHECK_SECTION_ICONS } from "@/client/features/products/components/check-section-icons";
import {
  CHECK_SECTION_LABELS,
  type CheckRowView,
  type CheckSectionId,
  type CheckSectionView,
} from "@/client/features/products/lib/scheduled-check-sections";
import { ROW_PRESENCE } from "@/client/lib/motion";
import { cn } from "@/client/lib/utils";
import {
  scheduledCheckPageId,
  scheduledCheckPath,
} from "@/shared/scheduled-check-path";

// 行と区切りの出入り。高さで動かし、下の一覧を飛ばさない。
const PRESENCE = {
  initial: { height: 0, opacity: 0 },
  animate: { height: "auto", opacity: 1 },
  exit: { height: 0, opacity: 0 },
  transition: ROW_PRESENCE,
} as const;

// 行を押せる面。点検は詳細を、読み取れないリポジトリは、直し方が読める設定の画面を開く。
// 設定の画面はデバイスにないので、デバイスでは押せない行にする。
function RowSurface({
  target,
  className,
  children,
}: {
  target: CheckRowView["target"];
  className: string;
  children: ReactNode;
}) {
  const onPhone = useOnPhone();
  const pressable = cn(
    className,
    "outline-none hover:bg-accent/60 focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:ring-inset active:bg-accent",
    // 箱の角の丸みに、フォーカスの輪を切られないよう、端の行の角を、枠の内側に合わせて丸める。
    "group-first/row:rounded-t-[calc(var(--radius-xl)-1px)] group-last/row:rounded-b-[calc(var(--radius-xl)-1px)]",
  );
  if (target.kind === "check") {
    return (
      <Link
        to="/scheduled-checks/$id"
        params={{ id: scheduledCheckPageId(target.check) }}
        data-arrival-focus={scheduledCheckPath(target.check)}
        className={pressable}
      >
        {children}
      </Link>
    );
  }
  if (onPhone) return <div className={className}>{children}</div>;
  return (
    <Link
      to="/products/$id/settings"
      params={{ id: target.productId }}
      search={{ repository: target.repository }}
      data-arrival-focus={`/products/${target.productId}/settings`}
      className={pressable}
    >
      {children}
    </Link>
  );
}

/** 行の名前の強さ。人が動く行は太く、無効な行は控えめにする。 */
const NAME_WEIGHTS = {
  attention: "font-semibold",
  planned: "",
  unset: "",
  disabled: "text-muted-foreground",
} as const satisfies Record<CheckSectionId, string>;

// 点検1つか、点検を読み取れないリポジトリ1つの行。どこを押しても、次の画面を開く。
// 広い幅では、前回の結果と次の時刻を、行をまたいで同じ列に揃える。狭い幅では、名前の下の行へ移す。
function CheckRow({
  row: { target, name, product, reason, last, next, action },
  section,
}: {
  row: CheckRowView;
  section: CheckSectionId;
}) {
  const onPhone = useOnPhone();
  const leads = target.kind === "check" || !onPhone;
  return (
    // 区切り線は疑似要素で引く。border だと、高さ 0 まで縮んでも線の分だけ残るため。
    <m.li
      className="group/row relative overflow-clip before:pointer-events-none before:absolute before:inset-x-0 before:top-0 before:h-px before:bg-border first:before:hidden"
      {...PRESENCE}
    >
      <RowSurface
        target={target}
        className="flex flex-wrap items-center gap-x-3 px-3.5 py-2.5 text-row @xl:pr-4 @xl:pl-5"
      >
        <ProductMark name={product} place="list" />
        <span className="min-w-0 flex-1 text-pretty">
          <span className={cn("block wrap-anywhere", NAME_WEIGHTS[section])}>
            <WrappedText text={name} />
            <span className="sr-only">（{product}）</span>
          </span>
          {reason !== undefined && (
            <span className="block text-row-note text-muted-foreground">
              <WrappedText text={reason} />
            </span>
          )}
        </span>
        {(last !== undefined || next !== undefined) && (
          <span className="flex flex-wrap gap-x-3 text-row-note whitespace-nowrap text-muted-foreground tabular-nums @max-xl:basis-full @max-xl:pl-[1.875rem]">
            <span className="@xl:w-40">{last}</span>
            <span className="@xl:w-32 @xl:text-right">
              {next?.kind === "time" && (
                <span className="@xl:sr-only">次回 </span>
              )}
              {next?.text}
            </span>
          </span>
        )}
        {action !== undefined && (
          <span className="-mr-1 flex shrink-0 justify-end @xl:w-32">
            {leads ? (
              <NextActionLabel label={action} />
            ) : (
              <span className="text-row-note text-muted-foreground">
                {action}
              </span>
            )}
          </span>
        )}
      </RowSurface>
    </m.li>
  );
}

/**
 * 点検の一覧の区切り1つ。見出しと、点検の行からなる。`AnimatePresence` の中に置く。
 *
 * 見出しと箱の形は、タスクと提案の一覧と同じである。畳む区切りは、見出しだけを出し、押すと行を開く。
 *
 * @param props.open 行が見えているか。
 * @param props.onToggle 畳む区切りの見出しを押したときに呼ぶ。
 */
export function ScheduledCheckSection({
  section: { id, folds, rows },
  open,
  onToggle,
}: {
  section: CheckSectionView;
  open: boolean;
  onToggle: () => void;
}) {
  const headingId = useId();
  const bodyId = useId();
  const list = (
    <ul className={cn(LIST_BOX, "overflow-clip")}>
      <AnimatePresence initial={false}>
        {rows.map((row) => (
          <CheckRow key={row.key} row={row} section={id} />
        ))}
      </AnimatePresence>
    </ul>
  );
  return (
    <m.section
      aria-labelledby={headingId}
      className="overflow-clip [overflow-clip-margin:4px]"
      {...PRESENCE}
    >
      <div className="pt-7">
        <ListSectionHeading
          id={headingId}
          icon={CHECK_SECTION_ICONS[id]}
          label={CHECK_SECTION_LABELS[id]}
          accent={id === "attention"}
          count={rows.length}
          fold={folds ? { open, bodyId, onToggle } : undefined}
        />
        {folds ? (
          <DisclosureBody bodyId={bodyId} show={open}>
            {list}
          </DisclosureBody>
        ) : (
          list
        )}
      </div>
    </m.section>
  );
}
