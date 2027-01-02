import { Link } from "@tanstack/react-router";
import {
  BotIcon,
  BrainIcon,
  ChevronRightIcon,
  CircleXIcon,
  FilePlusIcon,
  FileTextIcon,
  FolderSearchIcon,
  GlobeIcon,
  type LucideIcon,
  PencilIcon,
  SearchIcon,
  SendIcon,
  SquareTerminalIcon,
  WrenchIcon,
} from "lucide-react";
import { AnimatePresence, m } from "motion/react";
import { memo, type ReactNode, useId, useLayoutEffect, useRef } from "react";

import { AgentMarkdown } from "@/client/components/agent-markdown";
import { HeightReveal } from "@/client/components/height-reveal";
import { RenderGuard } from "@/client/components/render-guard";
import type {
  Run,
  WorkItemDetail,
  WorkItemKind,
  WorkLog,
  WorkLogEntry,
} from "@/client/features/work-items/api/work-items-api";
import {
  CommandDescription,
  WrappedCommandDescription,
} from "@/client/features/work-items/components/command-description";
import { FileLocation } from "@/client/features/work-items/components/file-location";
import { LaunchCost } from "@/client/features/work-items/components/launch-cost";
import { LaunchModel } from "@/client/features/work-items/components/launch-model";
import { LaunchNoteView } from "@/client/features/work-items/components/launch-note";
import { LogRunBar } from "@/client/features/work-items/components/log-run-bar";
import { useFollowBottom } from "@/client/features/work-items/hooks/use-follow-bottom";
import { useLandOnLastStatement } from "@/client/features/work-items/hooks/use-land-on-last-statement";
import {
  type LaunchCallsView,
  type LaunchNote,
  sectionViewOf,
} from "@/client/features/work-items/lib/launch-calls";
import {
  emptyNoticeOf,
  linkedStatementId,
  logBlocksOf,
  logEntryKey,
  type LogSection,
  logSectionKey,
  pendingToolIndexes,
  previewLine,
  revealTargetOf,
  type RowGap,
  type RowLayout,
  rowLayoutsOf,
  sameLogEntry,
  type SectionEntry,
  type SectionMark,
  type SectionMember,
  sectionOpenOf,
  showsHeadCutNote,
  showsResultSection,
  type ToolKind,
  toolKindOf,
  toolMarkOf,
  type ToolResultView,
  toolResultView,
  WORK_LOG_TEXTS,
} from "@/client/features/work-items/lib/work-log";
import { ROW_PRESENCE, SIDEBAR_LABEL_TRANSITION } from "@/client/lib/motion";
import { TEXT_LINK_CLASS_NAME } from "@/client/lib/text-link";
import { cn } from "@/client/lib/utils";
import { formatDateTime } from "@/shared/date-format";
import { launchLabelOf } from "@/shared/launch-label";

// 平文で出す文(考え、道具の入力、文の描画が落ちたときの代わりの表示)。Markdown にもリンクにも HTML にもせず、行の区切りは残す。
// 作業ログの文はどれも、エージェントかリポジトリが書いたもの(信頼しないデータ)である。文(`text`)だけは Markdown として描く(`Statement`)。
const PLAIN_TEXT = "whitespace-pre-wrap wrap-anywhere";

// 失敗の出力の箱(`FailureBody`)と同じ控えめな地と枠。
const BOX =
  "rounded-lg border border-border bg-muted/40 p-3 font-mono text-xs leading-relaxed";

// 回の左の縦の線と同じ。ダークでは、区切り線の色だと背景に沈むので、薄めた文字の色にする。
const RULE = "border-border dark:border-muted-foreground/30";

// 行の上の余白(`rowLayoutsOf`)。高さの動きの中に含めるため、行の内側に持たせる。
// クラスは、Tailwind が文字列として拾うので、組み立てずに全部を書く。
const GAP_CLASSES = {
  none: "",
  normal: "pt-4",
} as const satisfies Record<RowGap, string>;

// 道具の行の先頭の印。道具の名前を見なくても、何をしたかが分かるようにする(`toolKindOf`)。
const TOOL_ICONS = {
  terminal: SquareTerminalIcon,
  read: FileTextIcon,
  edit: PencilIcon,
  write: FilePlusIcon,
  search: SearchIcon,
  glob: FolderSearchIcon,
  agent: BotIcon,
  web: GlobeIcon,
  submit: SendIcon,
  other: WrenchIcon,
} as const satisfies Record<ToolKind, LucideIcon>;

type ToolEntry = Extract<WorkLogEntry, { kind: "tool" }>;
type TextEntry = Extract<WorkLogEntry, { kind: "text" | "thinking" }>;

// エラーで終わった起動の知らせ。色だけで伝えず、アイコンと文字を添える。正常な終わりは何も描かない。
function ErrorEnd({ at, now }: { at: string | null; now: number }) {
  return (
    <p className="flex items-center gap-1.5 text-note text-destructive">
      <CircleXIcon aria-hidden="true" className="size-3.5 shrink-0" />
      <span>{WORK_LOG_TEXTS.endError}</span>
      {at !== null && (
        <time
          dateTime={at}
          className="text-xs whitespace-nowrap text-muted-foreground tabular-nums"
        >
          {formatDateTime(new Date(at), new Date(now))}
        </time>
      )}
    </p>
  );
}

// 区切りの終わりに置く、起動の一言の行。新しい行と同じく、高さ 0 から伸びて入る(`ROW_PRESENCE`)。
// データは、起動が終わった後に届くので、開いた区切りの終わりに現れても、上の行は動かない。
// 前の行との間は、行の内側の余白で持つ。区切りに行がないときは、最初の一言の上は空けない。
function noteRows(notes: readonly LaunchNote[], afterRows: boolean) {
  return notes.map((note, position) => (
    <m.li
      key={`note:${note.kind}`}
      className="-mx-2 overflow-clip px-2"
      initial={{ height: 0, opacity: 0 }}
      animate={{ height: "auto", opacity: 1 }}
      exit={{ height: 0, opacity: 0 }}
      transition={ROW_PRESENCE}
    >
      <div
        className={cn(
          position === 0 ? afterRows && GAP_CLASSES.normal : "pt-2",
        )}
      >
        <LaunchNoteView note={note} />
      </div>
    </m.li>
  ));
}

// 長いので省いたことを伝える、ファクトリーの1行。
function CutNote({ children }: { children: string }) {
  return <p className="mt-1 text-xs text-muted-foreground">{children}</p>;
}

// 開閉する行。見出しの行のどこを押しても開閉する。中身は、高さごと出し入れする。
// 行の字は、文より小さく控えめにする。先頭の印は文と同じ左の縁にそろえ、地(ホバー)だけを左右へ 8px 広げる。
// 広げた地は、外の箱に切られないよう、外の箱の側も 8px 広げてある(行の項目 `EntryRowView` と、区切りの中身 `SectionView`)。
// `overflow-clip-margin` には頼らない。WebKit は、この指定を使わず、箱の縁でぴったり切る。
// フォーカスの輪は、行の内側に描く(`ring-inset`)。外へ広げずに済むため。
// 開く矢印は右端に置き、行の字の位置を、文と動かさない。押せることは、ホバーとフォーカスのときと、ホバーのない端末で見せる。
// 開いたときと読み直したときは、元からある中身を動かさない(外の `AnimatePresence` の `initial={false}`)。
// `note` は、見出しの2行目。印と矢印の下まで幅を使い、左は1行目の字にそろえる(アイコンの 14px と間の 8px)。
function Disclosure({
  open,
  onToggle,
  icon: Icon,
  summary,
  mark,
  note,
  children,
}: {
  open: boolean;
  onToggle: (open: boolean) => void;
  icon: LucideIcon;
  summary: ReactNode;
  mark?: ReactNode;
  note?: ReactNode;
  children: ReactNode;
}) {
  const bodyId = useId();
  return (
    <div>
      <div className="-mx-2">
        <button
          type="button"
          aria-expanded={open}
          aria-controls={bodyId}
          onClick={() => onToggle(!open)}
          className="group/row block min-h-[26px] w-full rounded-md px-2 py-[3px] text-left text-note leading-5 text-muted-foreground transition-[background-color] outline-none hover:bg-accent/60 focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:ring-inset active:bg-accent aria-expanded:text-foreground"
        >
          <span className="flex items-center gap-2">
            <Icon aria-hidden="true" className="size-3.5 shrink-0" />
            {summary}
            {mark}
            {/* 開くと下を向く。動きを減らす設定では、回る動きは MotionConfig がすぐ終わらせる。 */}
            <m.span
              aria-hidden="true"
              className={cn(
                "inline-flex shrink-0 text-muted-foreground transition-[opacity] group-hover/row:opacity-100 group-focus-visible/row:opacity-100 [@media(hover:none)]:opacity-100",
                open ? "opacity-100" : "opacity-0",
              )}
              initial={false}
              animate={{ rotate: open ? 90 : 0 }}
              transition={SIDEBAR_LABEL_TRANSITION}
            >
              <ChevronRightIcon className="size-4" />
            </m.span>
          </span>
          {note !== undefined && (
            <span className="block pl-[22px]">{note}</span>
          )}
        </button>
      </div>
      {/* `aria-controls` の先は、閉じている間も残す。 */}
      <div id={bodyId}>
        <AnimatePresence initial={false}>
          {open && (
            <HeightReveal key="body">
              <div className="pt-1 pb-2">{children}</div>
            </HeightReveal>
          )}
        </AnimatePresence>
      </div>
    </div>
  );
}

// 道具の行の見出しに添える印。色だけで伝えず、文字も添える。
function ToolMark({ mark }: { mark: "pending" | "error" }) {
  if (mark === "pending") {
    return (
      <span className="shrink-0 text-xs text-muted-foreground">
        {WORK_LOG_TEXTS.pending}
      </span>
    );
  }
  return (
    <span className="flex shrink-0 items-center gap-1 text-xs text-destructive">
      <CircleXIcon aria-hidden="true" className="size-3.5" />
      {WORK_LOG_TEXTS.error}
    </span>
  );
}

// 結果の中身。長い結果は、先頭と末尾の間に、省いたことを伝える行を挟む。省いたことの文は、信頼しない文には混ぜない。
// 出力の箱は折り返さず、箱の中で横に流す。高さにも上限を付け、超えた分は縦に流す(失敗の出力の箱と同じ)。
function ToolResult({ view }: { view: ToolResultView }) {
  switch (view.kind) {
    case "pending":
      return null;
    case "missing":
      return (
        <p className="text-xs text-muted-foreground">
          {WORK_LOG_TEXTS.noResult}
        </p>
      );
    case "empty":
      return (
        <p className="text-xs text-muted-foreground">
          {WORK_LOG_TEXTS.noOutput}
        </p>
      );
    case "text":
      return (
        <div className="flex flex-col gap-1.5">
          {view.head !== "" && (
            <pre className={cn(BOX, "max-h-80 overflow-auto")}>
              <code>{view.head}</code>
            </pre>
          )}
          {view.tail !== null && (
            <>
              <p className="text-xs text-muted-foreground">
                {WORK_LOG_TEXTS.omitted}
              </p>
              <pre className={cn(BOX, "max-h-80 overflow-auto")}>
                <code>{view.tail}</code>
              </pre>
            </>
          )}
          {view.nonText && (
            <p className="text-xs text-muted-foreground">
              {WORK_LOG_TEXTS.nonText}
            </p>
          )}
        </div>
      );
  }
}

// 道具の行の見出し。要約が主で、道具の名前は、先頭の印と要約で分からないときだけ見せる。
// 名前を見せない行も、読み上げには名前を添える。要約がなければ、名前が主になる。
// ファイルのパスは、長ければフォルダの側を省く。ほかの要約は、頭に大事なことが来るので、末尾を省く。
// 読めない名前は、信頼しない文に混ぜず、ファクトリーの文で伝える。
function ToolSummary({ entry, kind }: { entry: ToolEntry; kind: ToolKind }) {
  const { summary, name } = entry;
  const nameNode =
    name === null ? (
      <span className="text-xs">{WORK_LOG_TEXTS.unnamedTool}</span>
    ) : (
      <span className="font-mono text-xs">{name}</span>
    );
  if (kind === "submit") {
    return (
      <>
        <span className="shrink-0">{WORK_LOG_TEXTS.submitted}</span>
        <span className="min-w-0 flex-1 truncate">{summary?.text}</span>
      </>
    );
  }
  if (summary === null) {
    return <span className="min-w-0 flex-1 truncate">{nameNode}</span>;
  }
  return (
    <>
      {kind !== "other" && name !== null && (
        <span className="sr-only">{name} </span>
      )}
      {summary.form === "path" ? (
        <span className="flex min-w-0 flex-1 font-mono text-xs">
          <FileLocation location={summary.text} />
        </span>
      ) : (
        <span
          className={cn(
            "min-w-0 flex-1 truncate",
            summary.form === "code" && "font-mono text-xs",
          )}
        >
          {summary.text}
        </span>
      )}
      {kind === "other" && <span className="shrink-0">{nameNode}</span>}
    </>
  );
}

function ToolRow({
  entry,
  pending,
  open,
  onToggle,
}: {
  entry: ToolEntry;
  pending: boolean;
  open: boolean;
  onToggle: (open: boolean) => void;
}) {
  const view = toolResultView(entry.result, pending);
  const mark = toolMarkOf(view);
  const kind = toolKindOf(entry.name);
  return (
    <Disclosure
      open={open}
      onToggle={onToggle}
      icon={TOOL_ICONS[kind]}
      summary={<ToolSummary entry={entry} kind={kind} />}
      mark={mark === null ? undefined : <ToolMark mark={mark} />}
      note={
        entry.description === null ? undefined : (
          <CommandDescription text={entry.description} />
        )
      }
    >
      <div className="flex flex-col gap-2">
        {/* 省いた入力には、コマンドの後ろにある説明が残らないことがある。 */}
        {entry.inputCut && entry.description !== null && (
          <WrappedCommandDescription text={entry.description} />
        )}
        <div>
          <p className="mb-1 text-xs text-muted-foreground">
            {WORK_LOG_TEXTS.input}
          </p>
          <pre className={cn(BOX, PLAIN_TEXT, "max-h-60 overflow-auto")}>
            <code>{entry.input}</code>
          </pre>
          {entry.inputCut && <CutNote>{WORK_LOG_TEXTS.cut}</CutNote>}
        </div>
        {showsResultSection(kind, view) && (
          <div>
            <p className="mb-1 text-xs text-muted-foreground">
              {WORK_LOG_TEXTS.result}
            </p>
            <ToolResult view={view} />
          </div>
        )}
      </div>
    </Disclosure>
  );
}

// エージェントの文。Markdown として描く。リンクは押せない文字にし、画像と生の HTML は出さない(`AgentMarkdown`)。
// 長くて切るのは後ろなので、囲みコードの途中で終わっても、末尾までがコードになるだけで、前は崩れない。
// 描画が落ちても、画面全体を落とさず、この文だけ平文にする。
// サブエージェントの中の文も、大きさと見出しの段は同じにする。入れ子は、左の線だけで示す。
function Statement({ entry }: { entry: TextEntry }) {
  return (
    <div>
      <RenderGuard
        resetKey={entry.id}
        fallback={
          <p className={cn("text-read leading-relaxed", PLAIN_TEXT)}>
            {entry.text}
          </p>
        }
      >
        <AgentMarkdown source={entry.text} headingBase={2} size="body" />
      </RenderGuard>
      {entry.cut && <CutNote>{WORK_LOG_TEXTS.cut}</CutNote>}
    </div>
  );
}

// 状況のタブの入力待ちのカードが、全文で見せている文の代わりに置く、状況のタブへのリンクの1行(`linkedStatementId`)。
// 道具の行より控えめに、状況のタブの回の「調査結果を開く」(`AttemptReportNote`)と同じ見た目にする。
// 左の縁は、文と同じ。行の高さは、道具の行(`Disclosure` の 26px)にそろえる。
function LastMessageLink({ itemId }: { itemId: string }) {
  return (
    <p className="min-h-[26px] py-[3px] text-note leading-5 text-muted-foreground">
      <Link
        to="/items/$id/runs"
        params={{ id: itemId }}
        className={TEXT_LINK_CLASS_NAME}
      >
        {WORK_LOG_TEXTS.lastMessageLink}
      </Link>
    </p>
  );
}

function EntryBody({
  entry,
  itemId,
  linked,
  pending,
  open,
  onToggle,
  now,
}: {
  entry: SectionEntry;
  itemId: string;
  linked: boolean;
  pending: boolean;
  open: boolean;
  onToggle: (open: boolean) => void;
  now: number;
}) {
  switch (entry.kind) {
    case "end":
      // 正常な終わりは描かない(`rowLayoutsOf`)。ここへ来るのは、エラーで終わった起動だけ。
      return <ErrorEnd at={entry.at} now={now} />;
    case "text":
      return linked ? (
        <LastMessageLink itemId={itemId} />
      ) : (
        <Statement entry={entry} />
      );
    case "thinking":
      return (
        <Disclosure
          open={open}
          onToggle={onToggle}
          icon={BrainIcon}
          summary={
            <>
              <span className="shrink-0">{WORK_LOG_TEXTS.thinking}</span>
              <span className="min-w-0 flex-1 truncate">
                {previewLine(entry.text)}
              </span>
            </>
          }
        >
          <p
            className={cn(
              "text-note leading-relaxed text-muted-foreground",
              PLAIN_TEXT,
            )}
          >
            {entry.text}
          </p>
          {entry.cut && <CutNote>{WORK_LOG_TEXTS.cut}</CutNote>}
        </Disclosure>
      );
    case "tool":
      return (
        <ToolRow
          entry={entry}
          pending={pending}
          open={open}
          onToggle={onToggle}
        />
      );
  }
}

type EntryRowProps = {
  entry: SectionEntry;
  /** 開閉の状態の鍵。実行をまたいで重ならない(`logEntryKey`)。 */
  entryKey: string;
  /** タスクの ID。リンクの行き先に使う。 */
  itemId: string;
  /** 全文を状況のタブに出していて、リンクの1行に替えるか(`linkedStatementId`)。 */
  linked: boolean;
  layout: RowLayout;
  pending: boolean;
  open: boolean;
  /** 描き直しをまたいで同じ関数を渡す。行は、自分の鍵を付けて呼ぶ。 */
  onToggle: (key: string, open: boolean) => void;
  now: number;
};

// 1件の行。新しい行は、高さ 0 から伸びて入る(回の並びと同じ `ROW_PRESENCE`)。下の行を飛ばさずに押し下げるため。
// 前の行との間は、行の内側の余白で持つ。余白も、高さと一緒に伸びる。
// サブエージェントの中の行は、左に細い線を引き、字を右へ寄せる。色では分けない(返信の左の線と同じ)。
// 同じサブエージェントの中の行が続くときは、間にも線を通す。
function EntryRowView({
  entry,
  entryKey,
  itemId,
  linked,
  layout,
  pending,
  open,
  onToggle,
  now,
}: EntryRowProps) {
  const nested =
    entry.kind === "text" || entry.kind === "thinking" || entry.kind === "tool"
      ? entry.nested
      : false;
  const gap = GAP_CLASSES[layout.gap];
  return (
    // 高さの動きのために、はみ出しは切る。行のボタンは、ホバーの地を左右に 8px 広げるので、
    // この項目も左右に 8px 広げ(`-mx-2`)、中身を同じだけ戻す(`px-2`)。字の位置は動かず、地が切られない。
    // 切る縁の指定(`overflow-clip-margin`)に頼らない。使わない環境(WebKit)でも、地が切れない。
    // `data-log-entry` は、リンクで着いたとき、最後の文へ移る先(`revealTargetOf`)を見つける印である。
    <m.li
      data-log-entry={entry.id}
      className="-mx-2 overflow-clip px-2"
      initial={{ height: 0, opacity: 0 }}
      animate={{ height: "auto", opacity: 1 }}
      exit={{ height: 0, opacity: 0 }}
      transition={ROW_PRESENCE}
    >
      <div className={cn(!layout.joined && gap)}>
        <div className={cn(nested && cn("border-l-2 pl-4", RULE))}>
          <div className={cn(layout.joined && gap)}>
            <EntryBody
              entry={entry}
              itemId={itemId}
              linked={linked}
              pending={pending}
              open={open}
              onToggle={(next) => onToggle(entryKey, next)}
              now={now}
            />
          </div>
        </div>
      </div>
    </m.li>
  );
}

// 読み直しのたびに、すべての行を突き合わせないよう、同じ行は描き直さない。
// 件の中身は、足された後に変わらない。変わるのは、道具の結果が届くことと、開閉と、結果を待っているかと、文をリンクに替えるかだけである(`sameLogEntry`)。
// 時刻を書くのは、エラーの終了の行だけなので、時計の進みは、その行にだけ伝える。
// 行の置き方(`rowLayoutsOf`)は、前の件で決まるので、足された件の後ろでも、前の件の置き方は変わらない。
const EntryRow = memo(EntryRowView, (before, after) => {
  const usesNow = after.entry.kind === "end";
  return (
    before.entryKey === after.entryKey &&
    before.itemId === after.itemId &&
    before.linked === after.linked &&
    before.layout.gap === after.layout.gap &&
    before.layout.joined === after.layout.joined &&
    before.open === after.open &&
    before.pending === after.pending &&
    before.onToggle === after.onToggle &&
    (!usesNow || before.now === after.now) &&
    sameLogEntry(before.entry, after.entry)
  );
});

// 閉じた区切りの見出しに添える印。閉じていても、エラーと進行中を見落とさないため(`sectionMarksOf`)。
// 色だけで伝えず、文字も添える。道具の行の印(`ToolMark`)と違い、区切りの中のエラーは「エラーあり」と書き、数は添えない。
function SectionMarkView({ mark }: { mark: SectionMark }) {
  if (mark === "running") {
    return (
      <span className="shrink-0 text-xs font-normal text-muted-foreground">
        {WORK_LOG_TEXTS.sectionRunning}
      </span>
    );
  }
  return (
    <span className="flex shrink-0 items-center gap-1 text-xs font-normal text-destructive">
      <CircleXIcon aria-hidden="true" className="size-3.5" />
      {mark === "ended_error"
        ? WORK_LOG_TEXTS.endError
        : WORK_LOG_TEXTS.sectionHasError}
    </span>
  );
}

// 起動の区切りの見出し。起動の名前、起動した時刻、使ったモデルと effort、印、費用、開閉の矢印を、1行に並べる。
// 道具の行(13px の控えめな字)より濃く(medium)、状況のタブの回の見出し(14px の semibold)より軽くする。
// 左の縁は、文と同じ。地(ホバー)だけを左右へ広げる。矢印は右端に、いつも見せる(区切りは数が少なく、開閉できることを、見出しで知らせる)。
// モデルと effort は、時刻と同じ控えめな字で、時刻の右に置く(`LaunchModel`)。入らないときは、effort、モデルの順に、まるごと消す。名前と時刻と印と矢印は、縮めない。
// 費用は、右の群のいちばん右(矢印の左)に置く(`LaunchCost`)。印は、費用の左である。開いていても閉じていても、費用は同じ位置にあり、起動ごとの費用が縦に揃う。
// 見出しの幅が `@md` 未満では、どの起動でも、費用を見えなくする。`@md` 以上で幅が足りないときは、費用ではなく、モデルと effort が先に消える。
function SectionHeader({
  label,
  labelId,
  timeId,
  at,
  model,
  costText,
  open,
  marks,
  bodyId,
  onToggle,
  now,
}: {
  label: string;
  labelId: string;
  timeId: string;
  at: string | null;
  /** この起動が使ったモデルと effort。分からないときは null。 */
  model: LaunchCallsView["model"];
  /** この起動の費用。分からないときは null。 */
  costText: string | null;
  open: boolean;
  marks: readonly SectionMark[];
  bodyId: string;
  onToggle: () => void;
  now: number;
}) {
  return (
    <div className="@container -mx-2">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={bodyId}
        onClick={onToggle}
        className="flex min-h-8 w-full items-center gap-2 rounded-md px-2 py-1 text-left text-note leading-5 font-medium transition-[background-color] outline-none hover:bg-accent/60 focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:ring-inset active:bg-accent"
      >
        {/* 名前と時刻は、縮めず、切らない。モデルと effort は、残った幅の箱に入れる。箱に入らないものは、次の行へ回って切れ、まるごと消える。途中では切らない。 */}
        {/* 名前と時刻と印が、見出しの幅に入らないほど狭いときだけ、時刻が次の行へ回る。 */}
        <span className="flex min-h-5 min-w-0 flex-1 flex-wrap items-center gap-x-2">
          <span id={labelId} className="shrink-0">
            {label}
          </span>
          {at !== null && (
            <time
              id={timeId}
              dateTime={at}
              className="shrink-0 font-normal whitespace-nowrap text-muted-foreground tabular-nums"
            >
              {formatDateTime(new Date(at), new Date(now))}
            </time>
          )}
          {model !== null && (
            <span className="flex h-5 min-w-0 flex-1 flex-wrap overflow-hidden">
              {/* 折り返しは、同じ行に前の項目があるときだけ起きる。高さのある、幅 0 の項目を前に置いて、モデルも、入らなければ次の行へ回って消えるようにする。 */}
              <span aria-hidden="true" className="h-5 w-0" />
              <LaunchModel model={model} />
            </span>
          )}
        </span>
        {/* 開いている間は、区切りの中の行が、印を持つ。閉じたときだけ、見出しに出す。 */}
        {!open &&
          marks.map((mark) => <SectionMarkView key={mark} mark={mark} />)}
        {costText !== null && <LaunchCost text={costText} />}
        <m.span
          aria-hidden="true"
          className="inline-flex shrink-0 text-muted-foreground"
          initial={false}
          animate={{ rotate: open ? 90 : 0 }}
          transition={SIDEBAR_LABEL_TRANSITION}
        >
          <ChevronRightIcon className="size-4" />
        </m.span>
      </button>
    </div>
  );
}

// 起動の区切り1つ。見出しと、中の行の並び(入れ子の `ol`)を、1つの項目に入れる。
// 中の行は、閉じると高さごと消える(`HeightReveal`)。開いたときと読み直したときは、元からある行を動かさない。
// 前の区切りとの間は、項目の内側の余白で持つ。新しい区切りが伸びて入るとき、余白も一緒に伸びるため。
// 見出しと行は、ホバーの地を左右に 8px 広げる。切る箱は、それぞれ 8px 広げ、中身を同じだけ戻す。
// - 項目(`li`): `-mx-2 px-2`。見出しの地が、高さの動きの切る縁に切られない
// - 中身の箱(`HeightReveal` の外側に `-mx-2`、並びに `px-2`): 行の地が、`HeightReveal` の切る縁に切られない
// `HeightReveal` は、ほかの画面と共有するので、変えない。
// 見えるものがない区切り(正常な終了だけ、など)は、並びを作らない。並びの名前は、見出しの名前と時刻から付ける。
function SectionView({
  section,
  label,
  first,
  open,
  marks,
  onToggle,
  sectionKey,
  hasRows,
  model,
  costText,
  now,
  children,
}: {
  section: LogSection;
  label: string;
  first: boolean;
  open: boolean;
  marks: readonly SectionMark[];
  onToggle: (key: string, open: boolean) => void;
  sectionKey: string;
  /** 見える行(区切りの終わりの一言を含む)が1つでもあるか。ないときは、並びを作らない。 */
  hasRows: boolean;
  /** 見出しに添える、この起動が使ったモデルと effort。 */
  model: LaunchCallsView["model"];
  /** 見出しに添える、この起動の費用。 */
  costText: string | null;
  now: number;
  children: ReactNode;
}) {
  const bodyId = useId();
  const labelId = useId();
  const timeId = useId();
  return (
    <m.li
      className="-mx-2 overflow-clip px-2"
      initial={{ height: 0, opacity: 0 }}
      animate={{ height: "auto", opacity: 1 }}
      exit={{ height: 0, opacity: 0 }}
      transition={ROW_PRESENCE}
    >
      <div className={first ? undefined : "pt-6"}>
        <SectionHeader
          label={label}
          labelId={labelId}
          timeId={timeId}
          at={section.launch.at}
          model={model}
          costText={costText}
          open={open}
          marks={marks}
          bodyId={bodyId}
          onToggle={() => onToggle(sectionKey, !open)}
          now={now}
        />
        {/* `aria-controls` の先は、閉じている間も残す。 */}
        <div id={bodyId} className="-mx-2">
          <AnimatePresence initial={false}>
            {open && hasRows && (
              <HeightReveal key="body">
                <ol
                  aria-labelledby={
                    section.launch.at === null
                      ? labelId
                      : `${labelId} ${timeId}`
                  }
                  className="px-2 pt-1"
                >
                  {children}
                </ol>
              </HeightReveal>
            )}
          </AnimatePresence>
        </div>
      </div>
    </m.li>
  );
}

/**
 * 作業ログのタブ。エージェントの出力を、起動ごとの区切りに分けて、古い順に並べる。
 *
 * 区切りは、起動の名前と起動した時刻の見出しを持ち、押すと畳める。初めは、閉じている(例外は `sectionOpenOf`)。
 * エージェントの文は、Markdown として出す(リンクは押せない文字)。考えと道具の行は、1行(説明のあるコマンドだけは2行)にたたんであり、押すと中身が開く。
 * 上には、回を選ぶ欄(実行が2つ以上あるとき)と、その回が使った Claude Code の版を置く(`LogRunBar`)。
 * 進行中の実行では、画面が終わりにいて、いちばん後ろの区切りが開いているとき、増えた行に付いていく(`useFollowBottom`)。
 * 行は、件の鍵(`id`)で見分ける。読み直しで変わらない行は、描き直さない。
 *
 * 入力待ちのカードが、最後の文を全文で見せているときは、作業ログのその文を、状況のタブへのリンクの1行に替える(`linkedStatementId`)。
 *
 * @param itemId タスクの ID。状況のタブへのリンクの行き先に使う。
 * @param stop 状況のタブの入力待ちのカードが見せている止まり(`shownInputRequest`)。カードが出ていなければ null。
 * @param runs タスクの実行。新しい順。
 * @param run 見せている実行。実行がなければ null。
 * @param kind タスクの種別。区切りの起動の名前を、タスクの流れに合わせて書く。
 * @param log 見せている実行の作業ログ。実行がなければ null。
 * @param states 行(`logEntryKey`)と区切り(`logSectionKey`)の、開閉の状態の表。値は、開いているか。画面が持つので、タブを移っても、読み直しても残る。表にない行は閉じている。表にない区切りは、`sectionOpenOf` が決める。
 * @param onToggle 行か区切りを開閉したときに、鍵と、開いたかを渡す。描き直しをまたいで同じ関数を渡す。
 * @param onRecord 初めて見せた区切りの開閉(鍵は `logSectionKey`、値は開いているか)を渡す。画面は、状態の表へ書き残す。描き直しをまたいで同じ関数を渡す。
 * @param shown このログを見せているか。隣のタブに用意しているだけなら偽で、区切りの開閉を書き残さず、終わりへ付いていくこともしない。
 * @param focusLast 問い合わせ `at` が、最後の文を求めているか。求めていれば、読めた後に1回だけ、最後の文を含む区切りを開き、その文が見える位置へ、動かさずに移る(`revealTargetOf`)。人が区切りを閉じても、引き戻さない。
 * @param onSelectRun 回を選んだときに、実行の ID を渡す。
 * @param now 今の時刻(エポックからのミリ秒)。日付を書き分けるのに使う。
 */
export function WorkLogView({
  itemId,
  stop,
  runs,
  run,
  kind,
  log,
  states,
  onToggle,
  onRecord,
  shown,
  focusLast,
  onSelectRun,
  now,
}: {
  itemId: string;
  stop: Pick<
    NonNullable<WorkItemDetail["inputRequest"]>,
    "id" | "agentMessage" | "agentMessageTruncated"
  > | null;
  runs: readonly Run[];
  run: Pick<
    Run,
    "id" | "result" | "inputRequest" | "claudeCodeVersions"
  > | null;
  kind: WorkItemKind;
  log: WorkLog | null;
  states: ReadonlyMap<string, boolean>;
  onToggle: (key: string, open: boolean) => void;
  onRecord: (record: ReadonlyMap<string, boolean>) => void;
  shown: boolean;
  focusLast: boolean;
  onSelectRun: (runId: string) => void;
  now: number;
}) {
  const entries = log?.entries ?? [];
  const headCut = log?.headCut ?? false;
  const result = run?.result;
  const running = result === "running";
  const runId = run?.id ?? "";
  const pending = pendingToolIndexes(entries, running);
  const linkedId = linkedStatementId({ stop, run, entries });
  const { head, sections } = logBlocksOf(entries);
  const lastSection = sections.at(-1);
  // 最後の文へ移ったかを、実行の ID で覚える。描き直しでは忘れず、実行を替えるまで、もう移らない。
  const revealedRun = useRef<string | null>(null);
  const reveal = revealTargetOf({
    focusLast,
    loaded: log !== null,
    revealedRunId: revealedRun.current,
    runId,
    entries,
  });
  const { open: openSections, record } = sectionOpenOf({
    runId,
    sections,
    running,
    states,
    reveal: reveal?.sectionId ?? null,
  });
  // 初めて見せた区切りの開閉は、画面に描く前に書き残す(開いても閉じても)。描く前の決め方(`sectionOpenOf`)と同じ値なので、見た目は変わらない。
  // 描いた後(`useEffect`)だと、その前に、古い表から決め直す描画が割り込み、開いた区切りが1枠だけ閉じうる。
  // 書き残すと、次の描画で `record` は空になるので、繰り返さない。
  useLayoutEffect(() => {
    if (shown && record.size > 0) onRecord(record);
  });
  // リンクで着いたとき、最初の描画で開いた区切りを、状態の表へ書き、最後の文が見える位置へ移る。
  // 区切りは、描く時点で開いているので、高さの動きはなく、移る位置は描いた直後に決まる。
  // 書いた後の描画から `reveal` は null になり、人が閉じれば閉じたままになる。
  useLayoutEffect(() => {
    if (reveal === null) return;
    revealedRun.current = runId;
    if (reveal.sectionId !== null) {
      onToggle(logSectionKey(runId, reveal.sectionId), true);
    }
  });
  useLandOnLastStatement(reveal);
  useFollowBottom({
    shown,
    runId: run?.id ?? null,
    lastId: entries.at(-1)?.id ?? null,
    running,
    tailCollapsed:
      lastSection !== undefined && !openSections.has(lastSection.launch.id),
  });
  const emptyNotice = emptyNoticeOf({
    entryCount: entries.length,
    headCut,
    result,
  });
  const rowsOf = (members: readonly SectionMember[]) => {
    const layouts = rowLayoutsOf(members);
    return members.map(({ entry, index }, position) => {
      const layout = layouts[position];
      if (layout === undefined || !layout.visible) return null;
      const entryKey = logEntryKey(runId, entry.id);
      return (
        <EntryRow
          // 件の鍵は、ファイルの中の位置から決まるので、読む範囲が動いても変わらない。
          key={entry.id}
          entry={entry}
          entryKey={entryKey}
          itemId={itemId}
          linked={entry.id === linkedId}
          layout={layout}
          pending={pending.has(index)}
          open={states.get(entryKey) === true}
          onToggle={onToggle}
          now={now}
        />
      );
    });
  };
  const headRows = rowsOf(head);
  const hasHead = headRows.some((row) => row !== null);
  return (
    // 最後の文を求めて着いたときは、画面を移った後のフォーカスで、位置を引き戻させない(use-focus-on-navigation.ts)。
    <div data-keeps-scroll={focusLast}>
      {run !== null && (
        <LogRunBar
          runs={runs}
          run={run}
          hasEntries={entries.length > 0}
          onSelectRun={onSelectRun}
        />
      )}
      {emptyNotice !== null && (
        <p className="text-read text-muted-foreground">
          {WORK_LOG_TEXTS[emptyNotice]}
        </p>
      )}
      {showsHeadCutNote({ entryCount: entries.length, headCut }) && (
        <p className="mb-2 text-note text-muted-foreground">
          {WORK_LOG_TEXTS.headCut}
        </p>
      )}
      {/* 空の間は、読み上げから外す。実行を替えると、並びごと作り直す(最初から出ている行を動かさない)。 */}
      <ol
        key={run?.id}
        aria-label={WORK_LOG_TEXTS.list}
        aria-hidden={entries.length === 0 || undefined}
      >
        <AnimatePresence initial={false}>
          {headRows}
          {sections.map((section, position) => {
            const sectionKey = logSectionKey(runId, section.launch.id);
            const rows = rowsOf(section.members);
            const view = sectionViewOf({
              members: section.members,
              calls: section.launch.calls,
              running,
              last: section === lastSection,
            });
            const hasMembers = rows.some((row) => row !== null);
            return (
              <SectionView
                // 区切りの鍵は、起動の行の位置から決まるので、読む範囲が動いても変わらない。
                key={section.launch.id}
                section={section}
                label={launchLabelOf(section.launch.label, kind)}
                first={position === 0 && !hasHead}
                open={openSections.has(section.launch.id)}
                marks={view.marks}
                onToggle={onToggle}
                sectionKey={sectionKey}
                hasRows={view.hasRows}
                model={view.model}
                costText={view.costText}
                now={now}
              >
                <AnimatePresence initial={false}>
                  {rows}
                  {noteRows(view.notes, hasMembers)}
                </AnimatePresence>
              </SectionView>
            );
          })}
        </AnimatePresence>
      </ol>
    </div>
  );
}
