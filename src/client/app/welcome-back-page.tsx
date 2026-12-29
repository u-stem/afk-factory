import { Link, linkOptions } from "@tanstack/react-router";
import {
  BugIcon,
  CalendarClockIcon,
  ChevronDownIcon,
  ClockIcon,
  LightbulbIcon,
  type LucideIcon,
  RefreshCwIcon,
  TriangleAlertIcon,
} from "lucide-react";
import { AnimatePresence, m, type Variants } from "motion/react";
import { type ReactNode, useEffect, useId, useRef, useState } from "react";

import { ExternalLink } from "@/client/components/external-link";
import { Page } from "@/client/components/page";
import { useOnPhone } from "@/client/components/phone-mode";
import { Phrases } from "@/client/components/phrases";
import { Button } from "@/client/components/ui/button";
import { emptySummaryTextOf } from "@/client/features/away/lib/away-return";
import {
  type AwayItemTab,
  type AwayNoticeData,
  awayNoticeOf,
  type AwayRowData,
  awayRowOf,
} from "@/client/features/away/lib/away-rows";
import {
  headerTextOf,
  type RowTime,
  rowTimeOf,
  type TimeColumn,
  timeColumnOf,
} from "@/client/features/away/lib/away-time";
import { StatusLabel } from "@/client/features/work-items/components/kind-status-label";
import { EmptyState } from "@/client/features/work-items/components/work-item-list-empty";
import { useMinuteClock } from "@/client/hooks/use-minute-clock";
import { usePrefersReducedMotion } from "@/client/hooks/use-reduced-motion";
import { EASE_OUT, ROW_PRESENCE } from "@/client/lib/motion";
import { cn } from "@/client/lib/utils";
import type { AwaySummary } from "@/shared/api-types";
import { changeSummaryLine } from "@/shared/change-summary-text";
import { riskLine } from "@/shared/risk-tier-text";
import { SCHEDULED_CHECKS_PATH } from "@/shared/scheduled-check-path";
import { workItemRef } from "@/shared/work-item-ref";

// 「進んだこと」を、広げる前に出す件数。
const PROGRESS_SHOWN = 5;

// PR の本文の主張の確かめの印と同じ文。サーバーが PR の本文に書く文(`run-work-item-publish.ts`)と同じにする。
const CONTRADICTED_TEXT = "記録と合わない主張あり";

// 節が上から順に現れる動き。値は、サイドバーの項目が順に現れる動きと同じ。
const SECTIONS: Variants = {
  hidden: {},
  visible: { transition: { staggerChildren: 0.08, delayChildren: 0.05 } },
};

const SECTION: Variants = {
  hidden: { opacity: 0, y: 8 },
  visible: {
    opacity: 1,
    y: 0,
    transition: { duration: 0.45, ease: EASE_OUT },
  },
};

// 行が、高さごと入る動き(タスクの一覧の行と同じ)。
const ROW_GROW = {
  initial: { height: 0, opacity: 0 },
  animate: { height: "auto", opacity: 1 },
  exit: { height: 0, opacity: 0 },
} as const;

const NOTE_CLASS_NAME =
  "pt-0.5 text-note text-pretty text-muted-foreground tabular-nums";

// 行の枠。区切り線は疑似要素で引く。行を押せるときだけ、乗せた色と押した色を出す(タスクの一覧の行と同じ)。
const ROW_CLASS_NAME =
  "group/row relative isolate overflow-hidden select-none transition-colors not-first:before:pointer-events-none not-first:before:absolute not-first:before:inset-x-0 not-first:before:top-0 not-first:before:h-px not-first:before:bg-border";

// 焦点の輪の角を、箱の角の丸みに合わせる。
const LINK_RING_CORNERS =
  "group-first/row:after:rounded-t-[calc(var(--radius-xl)-1px)] group-last/row:after:rounded-b-[calc(var(--radius-xl)-1px)]";

// タスクの詳細の、開くタブ。
function itemLink(id: string, tab: AwayItemTab) {
  switch (tab) {
    case "runs":
      return linkOptions({ to: "/items/$id/runs", params: { id } });
    case "result":
      return linkOptions({ to: "/items/$id/result", params: { id } });
    case "description":
      return linkOptions({ to: "/items/$id", params: { id } });
  }
}

// お知らせの行を押したときの行き先。行き先のない行は undefined。
function noticeLink(target: AwayNoticeData["target"]) {
  switch (target) {
    case "proposals":
      return linkOptions({ to: "/proposals" });
    case "scheduled-checks":
      return linkOptions({ to: SCHEDULED_CHECKS_PATH });
    case "settings":
      return linkOptions({ to: "/settings" });
    case "none":
      return undefined;
  }
}

// 区切りの見出しの件数。タスクの一覧の区切りと同じ。
function CountBadge({ count }: { count: number }) {
  return (
    <span className="rounded-full bg-muted px-2 py-px text-xs font-medium tabular-nums">
      {count}
      <span className="sr-only">件</span>
    </span>
  );
}

function SectionHeading({
  id,
  count,
  children,
}: {
  id: string;
  count?: number;
  children: string;
}) {
  return (
    <div className="flex items-center gap-3 pb-2.5">
      <h2
        id={id}
        className="flex items-center gap-2 text-note font-semibold text-muted-foreground"
      >
        {children}
        {count !== undefined && <CountBadge count={count} />}
      </h2>
    </div>
  );
}

// 状態のアイコンと同じ作りの、お知らせの印。アイコンは飾りなので、読み上げから外す。
const NOTICE_LEADS = {
  defect: { icon: BugIcon, text: "不具合" },
  proposal: { icon: LightbulbIcon, text: "提案" },
  update: { icon: RefreshCwIcon, text: "更新" },
  limit: { icon: ClockIcon, text: "利用の上限" },
  scheduled_checks: { icon: CalendarClockIcon, text: "点検" },
} as const satisfies Record<
  AwayNoticeData["kind"],
  { icon: LucideIcon; text: string }
>;

function NoticeLead({ kind }: { kind: AwayNoticeData["kind"] }) {
  const { icon: Icon, text } = NOTICE_LEADS[kind];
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

/** 行に置く、番号、プロダクト、時刻の欄。お知らせの行は、持たない。 */
type RowColumns = {
  readonly number: number;
  /** プロダクトの名前。未定なら null。欄は、空でも場所を取る。 */
  readonly product: string | null;
  /** 時刻の欄の文字と日時。記録から分からなければ null。欄は、空でも場所を取る。 */
  readonly time: RowTime | null;
  /** 時刻の欄の幅。離席ごとに1つで、どの行も同じ。 */
  readonly timeColumn: TimeColumn;
};

// 時刻の欄の幅。時刻だけ、日付と時刻、年と日付と時刻が、折り返さずに収まる長さ。
const TIME_COLUMN_WIDTHS = {
  time: "w-12",
  date: "w-28",
  year: "w-40",
} as const satisfies Record<TimeColumn, string>;

type RowLink = ReturnType<typeof itemLink> | ReturnType<typeof noticeLink>;

/**
 * 1つの行。タスクの一覧の行と同じ作りで、行全体が行き先へのリンクになる。
 *
 * 左から、状態(狭い幅ではタイトルの下)、タイトルと添える文、番号、プロダクト、時刻を並べる。
 * 番号、プロダクト、時刻の欄は、タスクの行だけが置く。置かない欄は、場所も取らない。
 * 置く欄は、プロダクトや時刻が分からない行でも、場所を取る。列がずれないようにするため。
 * 行き先のない行は、乗せた色も出さない。
 */
function Row({
  link,
  lead,
  title,
  notes,
  columns,
  grow,
  focusMark,
}: {
  link: RowLink;
  lead: ReactNode;
  title: string;
  notes?: ReactNode;
  columns?: RowColumns | undefined;
  /** 高さが 0 から伸びて入るか。広げたときに入る行だけ true。 */
  grow: boolean;
  /** 広げた後に、フォーカスを受ける行の印。 */
  focusMark?: boolean | undefined;
}) {
  const noteId = useId();
  return (
    <m.li
      initial={grow ? ROW_GROW.initial : false}
      animate={ROW_GROW.animate}
      exit={ROW_GROW.exit}
      transition={ROW_PRESENCE}
      className={cn(
        ROW_CLASS_NAME,
        link !== undefined && "hover:bg-accent/60 active:bg-accent",
      )}
    >
      <div className="flex items-center gap-3 px-4 py-3 text-sm">
        <span className="hidden w-40 shrink-0 text-note text-muted-foreground @md:block">
          {lead}
        </span>
        <div className="min-w-0 flex-1">
          {link === undefined ? (
            <span className="line-clamp-3 font-medium text-pretty @md:line-clamp-2">
              <Phrases text={title} />
            </span>
          ) : (
            <Link
              {...link}
              data-away-focus={focusMark === true ? "" : undefined}
              draggable={false}
              aria-describedby={notes === undefined ? undefined : noteId}
              className={cn(
                "line-clamp-3 font-medium text-pretty outline-none @md:line-clamp-2 after:absolute after:inset-0 focus-visible:after:ring-[3px] focus-visible:after:ring-ring/50 focus-visible:after:ring-inset",
                LINK_RING_CORNERS,
              )}
            >
              <Phrases text={title} />
            </Link>
          )}
          {notes !== undefined && <div id={noteId}>{notes}</div>}
          {/* 狭い幅では、状態と番号とプロダクトを、タイトルの下の1行に並べる。 */}
          <p className="mt-0.5 flex min-w-0 items-center gap-3 text-note text-muted-foreground @md:hidden">
            {columns !== undefined && (
              <span className="shrink-0 tabular-nums">
                {workItemRef(columns.number)}
              </span>
            )}
            <span className="shrink-0">{lead}</span>
            {columns !== undefined && columns.product !== null && (
              <span className="min-w-0 truncate">{columns.product}</span>
            )}
          </p>
        </div>
        {columns !== undefined && (
          <>
            <span className="hidden w-17 shrink-0 text-note text-muted-foreground tabular-nums @md:block">
              {workItemRef(columns.number)}
            </span>
            <span className="hidden w-24 shrink-0 text-note text-muted-foreground @md:flex">
              {columns.product !== null && (
                <span className="min-w-0 truncate">{columns.product}</span>
              )}
            </span>
            <span
              className={cn(
                "hidden shrink-0 text-right text-note whitespace-nowrap text-muted-foreground tabular-nums @md:block",
                TIME_COLUMN_WIDTHS[columns.timeColumn],
              )}
            >
              {columns.time !== null && (
                <time dateTime={columns.time.iso}>{columns.time.text}</time>
              )}
            </span>
          </>
        )}
      </div>
    </m.li>
  );
}

// タスクの行の、タイトルの下に添える文。PR と変更の大きさ、危険度と記録と合わない主張、状態の文を、それぞれ1行にする。
// 進んだことの行は、もう人がすることのないタスクなので、PR の番号だけにする。大きさ、危険度、主張の確かめは、確認する側の行(あなたの番)だけが持つ。
function itemNotes(row: AwayRowData, detailed: boolean): ReactNode {
  const { pullRequest, note } = row;
  const size = detailed ? row.size : null;
  const risk = detailed ? row.risk : null;
  const contradicted = detailed && row.contradicted;
  const first = pullRequest !== null || note !== undefined;
  const second = risk !== null || contradicted;
  if (!first && !second) return undefined;
  return (
    <>
      {first && (
        <p className={NOTE_CLASS_NAME}>
          {pullRequest !== null && (
            // 行全体を覆うタイトルのリンクより上に重ね、PR のリンクを押せるようにする。
            <span className="relative z-10">
              <ExternalLink href={pullRequest.url}>
                <Phrases text={`PR #${pullRequest.number}`} />
              </ExternalLink>
            </span>
          )}
          {pullRequest !== null && size !== null && (
            // 人の確認が要る変更の理由は、危険度の行が言う。同じことを2回書かないよう、大きさの文からは外す。
            <Phrases text={` · ${changeSummaryLine({ ...size, flags: [] })}`} />
          )}
          {note !== undefined && (
            <>
              {pullRequest !== null && " · "}
              <Phrases text={note} />
            </>
          )}
        </p>
      )}
      {risk !== null && (
        <p className={NOTE_CLASS_NAME}>
          <Phrases text={riskLine(risk)} />
        </p>
      )}
      {contradicted && (
        // 記録と合わないことは、色ではなく、印と文字の濃さで伝える。
        <p className={cn(NOTE_CLASS_NAME, "font-medium text-foreground")}>
          <TriangleAlertIcon
            aria-hidden="true"
            className="mr-1 inline size-3 align-[-1px]"
          />
          {CONTRADICTED_TEXT}
        </p>
      )}
    </>
  );
}

function ItemRow({
  row,
  now,
  timeColumn,
  detailed,
  grow = false,
  focusMark = false,
}: {
  row: AwayRowData;
  now: Date;
  timeColumn: TimeColumn;
  /** 変更の大きさ、危険度、主張の確かめを添えるか。確認する側の行だけ true。 */
  detailed: boolean;
  grow?: boolean;
  focusMark?: boolean;
}) {
  return (
    <Row
      link={itemLink(row.link.id, row.link.tab)}
      lead={<StatusLabel status={row.status} />}
      title={row.title}
      notes={itemNotes(row, detailed)}
      columns={{
        number: row.number,
        product: row.product,
        time: rowTimeOf(row.at, now),
        timeColumn,
      }}
      grow={grow}
      focusMark={focusMark}
    />
  );
}

function NoticeRow({ row }: { row: AwayNoticeData }) {
  // 設定が行き先になるのは、更新の知らせだけである。版の行は、スマホの設定には出ない。
  const onPhone = useOnPhone();
  return (
    <Row
      link={
        onPhone && row.target === "settings"
          ? undefined
          : noticeLink(row.target)
      }
      lead={<NoticeLead kind={row.kind} />}
      title={row.title}
      notes={
        row.note === undefined ? undefined : (
          <p className={NOTE_CLASS_NAME}>
            <Phrases text={row.note} />
          </p>
        )
      }
      grow={false}
    />
  );
}

const LIST_CLASS_NAME = "overflow-hidden rounded-xl border border-border";

/**
 * 離れている間に進んだことの一覧。多いときは5件まで出し、残りを「ほか N 件」で広げる。
 *
 * 広げたら、ボタンは消える。押したボタンが消えるので、フォーカスは、広がった最初の行へ移す。
 */
function ProgressList({
  rows,
  now,
  timeColumn,
}: {
  rows: readonly AwayRowData[];
  now: Date;
  timeColumn: TimeColumn;
}) {
  const [expanded, setExpanded] = useState(false);
  const list = useRef<HTMLOListElement>(null);
  const hidden = rows.length - PROGRESS_SHOWN;
  const shown = expanded ? rows : rows.slice(0, PROGRESS_SHOWN);

  useEffect(() => {
    if (!expanded) return;
    list.current?.querySelector<HTMLElement>("[data-away-focus]")?.focus();
  }, [expanded]);

  return (
    <>
      <ol ref={list} className={LIST_CLASS_NAME}>
        <AnimatePresence initial={false}>
          {shown.map((row, index) => {
            return (
              <ItemRow
                key={row.key}
                row={row}
                now={now}
                timeColumn={timeColumn}
                detailed={false}
                grow={index >= PROGRESS_SHOWN}
                focusMark={index === PROGRESS_SHOWN}
              />
            );
          })}
        </AnimatePresence>
      </ol>
      <AnimatePresence initial={false}>
        {hidden > 0 && !expanded && (
          <m.div
            key="more"
            className="overflow-hidden"
            initial={{ height: "auto", opacity: 1 }}
            animate={{ height: "auto", opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={ROW_PRESENCE}
          >
            <div className="mt-4 flex justify-center">
              <Button variant="ghost" onClick={() => setExpanded(true)}>
                ほか{hidden}件
                <ChevronDownIcon aria-hidden="true" />
              </Button>
            </div>
          </m.div>
        )}
      </AnimatePresence>
    </>
  );
}

/**
 * 離席から戻ったときの「おかえり」の画面(`/welcome-back`)。最後に終えた離席の要約を出す。
 *
 * 離れている間に起きたことを、あなたの番、進んだこと、お知らせの3つの節で並べる。0件の節は出さない。
 * 離席は、この画面へ移る前に終わっている。読むだけの画面で、閉じる操作は持たない。
 * 何も起きなかったときは、この画面へ移らない(`returnOutcomeOf`)。⌘K の「前回の離席」からは、いつでも開き直せる。
 * 開き直した行は、タスクの今の状態で出し直すので、終えた後に人が対応したタスクは、あなたの番から落ちる。
 *
 * @param summary ルートの loader が読んだ、最後に終えた離席の要約。
 */
export function WelcomeBackPage({ summary }: { summary: AwaySummary }) {
  const reduceMotion = usePrefersReducedMotion();
  const headingId = useId();
  const nowMs = useMinuteClock(true);
  const now = new Date(nowMs);
  const startedAt = new Date(summary.startedAt);
  const timeColumn = timeColumnOf(startedAt, now);
  const turns = summary.turns.map((row) => awayRowOf(row, nowMs));
  const progress = summary.progress.map((row) => awayRowOf(row, nowMs));
  const notices = summary.notices.map(awayNoticeOf);
  // 3つの節がどれも空なら、見出しだけの画面にしない。トーストと同じ文を、一覧の空の表示と同じ形で出す。
  // 後から人がすべて対応して、あなたの番が空になった要約も、同じである。
  const emptyText = emptySummaryTextOf({
    ...summary,
    turns,
    progress,
    notices,
  });

  return (
    <Page title="おかえりなさい">
      <p className="mt-2 text-sm text-pretty text-muted-foreground tabular-nums">
        <Phrases
          text={headerTextOf(
            {
              startedAt,
              endedAt: new Date(summary.endedAt),
              work: summary.work,
            },
            now,
          )}
        />
      </p>
      {emptyText !== null && <EmptyState text={emptyText} />}
      {/* 動きを減らす設定では、動かさずに出す。 */}
      <m.div
        variants={SECTIONS}
        initial={reduceMotion ? false : "hidden"}
        animate="visible"
      >
        {turns.length > 0 && (
          <m.section
            variants={SECTION}
            aria-labelledby={`${headingId}-turns`}
            className="pt-9"
          >
            <SectionHeading id={`${headingId}-turns`} count={turns.length}>
              あなたの番
            </SectionHeading>
            <ol className={LIST_CLASS_NAME}>
              {turns.map((row) => (
                <ItemRow
                  key={row.key}
                  row={row}
                  now={now}
                  timeColumn={timeColumn}
                  detailed
                />
              ))}
            </ol>
          </m.section>
        )}
        {progress.length > 0 && (
          <m.section
            variants={SECTION}
            aria-labelledby={`${headingId}-progress`}
            className="pt-9"
          >
            <SectionHeading
              id={`${headingId}-progress`}
              count={progress.length}
            >
              進んだこと
            </SectionHeading>
            <ProgressList rows={progress} now={now} timeColumn={timeColumn} />
          </m.section>
        )}
        {notices.length > 0 && (
          <m.section
            variants={SECTION}
            aria-labelledby={`${headingId}-notices`}
            className="pt-9"
          >
            <SectionHeading id={`${headingId}-notices`}>
              お知らせ
            </SectionHeading>
            <ol className={LIST_CLASS_NAME}>
              {notices.map((row) => (
                <NoticeRow key={row.key} row={row} />
              ))}
            </ol>
          </m.section>
        )}
      </m.div>
    </Page>
  );
}
