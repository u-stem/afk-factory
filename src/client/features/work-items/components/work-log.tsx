import { ChevronRightIcon, CircleXIcon } from "lucide-react";
import { AnimatePresence, m } from "motion/react";
import { memo, type ReactNode, useId } from "react";

import { HeightReveal } from "@/client/components/height-reveal";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/client/components/ui/select";
import type {
  Run,
  WorkLog,
  WorkLogEntry,
} from "@/client/features/work-items/api/work-items-api";
import { useFollowBottom } from "@/client/features/work-items/hooks/use-follow-bottom";
import {
  emptyNoticeOf,
  logEntryKey,
  logRunOptions,
  pendingToolIndexes,
  previewLine,
  sameLogEntry,
  showsHeadCutNote,
  showsRunPicker,
  toolMarkOf,
  type ToolResultView,
  toolResultView,
  WORK_LOG_TEXTS,
} from "@/client/features/work-items/lib/work-log";
import { ROW_PRESENCE, SIDEBAR_LABEL_TRANSITION } from "@/client/lib/motion";
import { cn } from "@/client/lib/utils";
import { formatDateTime } from "@/shared/date-format";

// 作業ログの文は、エージェントかリポジトリが書いたもの(信頼しないデータ)。
// Markdown にも、リンクにも、HTML にもせず、文字としてだけ出す。行の区切りは残す。
const PLAIN_TEXT = "whitespace-pre-wrap wrap-anywhere";

// 失敗の出力の箱(`FailureBody`)と同じ控えめな地と枠。
const BOX =
  "rounded-lg border border-border bg-muted/40 p-3 font-mono text-xs leading-relaxed";

// 回の左の縦の線と同じ。ダークでは、区切り線の色だと背景に沈むので、薄めた文字の色にする。
const RULE = "border-border dark:border-muted-foreground/30";

type ToolEntry = Extract<WorkLogEntry, { kind: "tool" }>;

// 起動と終了の、静かな区切りの行。文字と時刻の後ろに、細い線を引く。
function DividerRow({
  label,
  at,
  now,
}: {
  label: string;
  at: string | null;
  now: number;
}) {
  return (
    <div className="flex items-center gap-3 py-3 text-xs text-muted-foreground">
      <span className="font-medium">{label}</span>
      {at !== null && (
        <time dateTime={at} className="whitespace-nowrap tabular-nums">
          {formatDateTime(new Date(at), new Date(now))}
        </time>
      )}
      <span
        aria-hidden="true"
        className={cn("h-px flex-1 bg-border dark:bg-muted-foreground/30")}
      />
    </div>
  );
}

// 長いので省いたことを伝える、ファクトリーの1行。
function CutNote({ children }: { children: string }) {
  return <p className="mt-1 text-xs text-muted-foreground">{children}</p>;
}

// 開閉する行。見出しの行のどこを押しても開閉する。中身は、高さごと出し入れする。
// 開いたときと読み直したときは、元からある中身を動かさない(外の `AnimatePresence` の `initial={false}`)。
function Disclosure({
  open,
  onToggle,
  label,
  preview,
  mark,
  children,
}: {
  open: boolean;
  onToggle: (open: boolean) => void;
  label: ReactNode;
  preview: string;
  mark?: ReactNode;
  children: ReactNode;
}) {
  const bodyId = useId();
  return (
    <div>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={bodyId}
        onClick={() => onToggle(!open)}
        className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-[13px] leading-5 transition-[background-color] outline-none hover:bg-accent/60 focus-visible:ring-[3px] focus-visible:ring-ring/50 active:bg-accent"
      >
        {/* 開くと下を向く。動きを減らす設定では、回る動きは MotionConfig がすぐ終わらせる。 */}
        <m.span
          aria-hidden="true"
          className="inline-flex shrink-0 text-muted-foreground"
          initial={false}
          animate={{ rotate: open ? 90 : 0 }}
          transition={SIDEBAR_LABEL_TRANSITION}
        >
          <ChevronRightIcon className="size-4" />
        </m.span>
        {label}
        <span className="min-w-0 flex-1 truncate text-muted-foreground">
          {preview}
        </span>
        {mark}
      </button>
      {/* `aria-controls` の先は、閉じている間も残す。 */}
      <div id={bodyId}>
        <AnimatePresence initial={false}>
          {open && (
            <HeightReveal key="body">
              <div className="pt-1 pr-2 pb-2 pl-8">{children}</div>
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
  return (
    <Disclosure
      open={open}
      onToggle={onToggle}
      label={
        entry.name === null ? (
          // 読めない名前は、信頼しない文に混ぜず、ファクトリーの文で伝える。
          <span className="shrink-0 text-xs text-muted-foreground">
            {WORK_LOG_TEXTS.unnamedTool}
          </span>
        ) : (
          <span className="shrink-0 font-mono text-xs font-medium">
            {entry.name}
          </span>
        )
      }
      preview={previewLine(entry.input)}
      mark={mark === null ? undefined : <ToolMark mark={mark} />}
    >
      <div className="flex flex-col gap-2">
        <div>
          <p className="mb-1 text-xs text-muted-foreground">
            {WORK_LOG_TEXTS.input}
          </p>
          <pre className={cn(BOX, PLAIN_TEXT, "max-h-60 overflow-auto")}>
            <code>{entry.input}</code>
          </pre>
          {entry.inputCut && <CutNote>{WORK_LOG_TEXTS.cut}</CutNote>}
        </div>
        {view.kind !== "pending" && (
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

function EntryBody({
  entry,
  pending,
  open,
  onToggle,
  now,
}: {
  entry: WorkLogEntry;
  pending: boolean;
  open: boolean;
  onToggle: (open: boolean) => void;
  now: number;
}) {
  switch (entry.kind) {
    case "launch":
      return (
        <DividerRow label={WORK_LOG_TEXTS.launch} at={entry.at} now={now} />
      );
    case "end":
      return (
        <DividerRow
          label={entry.ok ? WORK_LOG_TEXTS.end : WORK_LOG_TEXTS.endError}
          at={entry.at}
          now={now}
        />
      );
    case "text":
      return (
        <div className="py-1.5">
          <p className={cn("text-sm leading-relaxed", PLAIN_TEXT)}>
            {entry.text}
          </p>
          {entry.cut && <CutNote>{WORK_LOG_TEXTS.cut}</CutNote>}
        </div>
      );
    case "thinking":
      return (
        <Disclosure
          open={open}
          onToggle={onToggle}
          label={<span className="shrink-0">{WORK_LOG_TEXTS.thinking}</span>}
          preview={previewLine(entry.text)}
        >
          <p
            className={cn(
              "text-[13px] leading-relaxed text-muted-foreground",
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
  entry: WorkLogEntry;
  /** 開閉の状態の鍵。実行をまたいで重ならない(`logEntryKey`)。 */
  entryKey: string;
  pending: boolean;
  open: boolean;
  /** 描き直しをまたいで同じ関数を渡す。行は、自分の鍵を付けて呼ぶ。 */
  onToggle: (key: string, open: boolean) => void;
  now: number;
};

// 1件の行。新しい行は、高さ 0 から伸びて入る(回の並びと同じ `ROW_PRESENCE`)。下の行を飛ばさずに押し下げるため。
// サブエージェントの中の行は、左に細い線を引き、字下げする。色では分けない(返信の左の線と同じ)。
function EntryRowView({
  entry,
  entryKey,
  pending,
  open,
  onToggle,
  now,
}: EntryRowProps) {
  const nested =
    entry.kind === "text" || entry.kind === "thinking" || entry.kind === "tool"
      ? entry.nested
      : false;
  return (
    // はみ出しは切るが、切る縁を外へ広げ、見出しのボタンのフォーカスの輪を切らない。
    <m.li
      className="overflow-clip [overflow-clip-margin:4px]"
      initial={{ height: 0, opacity: 0 }}
      animate={{ height: "auto", opacity: 1 }}
      exit={{ height: 0, opacity: 0 }}
      transition={ROW_PRESENCE}
    >
      <div className={cn(nested && cn("ml-3 border-l-2 pl-3", RULE))}>
        <EntryBody
          entry={entry}
          pending={pending}
          open={open}
          onToggle={(next) => onToggle(entryKey, next)}
          now={now}
        />
      </div>
    </m.li>
  );
}

// 読み直しのたびに、すべての行を突き合わせないよう、同じ行は描き直さない。
// 件の中身は、足された後に変わらない。変わるのは、道具の結果が届くことと、開閉と、結果を待っているかだけである(`sameLogEntry`)。
// 時刻を書くのは、起動と終了の区切りの行だけなので、時計の進みは、その行にだけ伝える。
const EntryRow = memo(EntryRowView, (before, after) => {
  const usesNow = after.entry.kind === "launch" || after.entry.kind === "end";
  return (
    before.entryKey === after.entryKey &&
    before.open === after.open &&
    before.pending === after.pending &&
    before.onToggle === after.onToggle &&
    (!usesNow || before.now === after.now) &&
    sameLogEntry(before.entry, after.entry)
  );
});

// 回を選ぶ欄。選べる回が2つ以上あるときだけ出す。
function RunPicker({
  runs,
  value,
  onSelect,
}: {
  runs: readonly Run[];
  value: string;
  onSelect: (runId: string) => void;
}) {
  const labelId = useId();
  return (
    <div className="mb-4 flex items-center gap-2">
      <span id={labelId} className="text-[13px] text-muted-foreground">
        {WORK_LOG_TEXTS.runPicker}
      </span>
      <Select value={value} onValueChange={onSelect}>
        <SelectTrigger size="sm" aria-labelledby={labelId} className="min-w-40">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {logRunOptions(runs).map((option) => (
            <SelectItem key={option.id} value={option.id}>
              {option.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

/**
 * 作業ログのタブ。エージェントの出力を、古い順の行に並べる。
 *
 * 文はすべて、文字としてだけ出す。考えと道具の行は閉じていて、押すと中身が開く。
 * 実行が2つ以上あれば、上に回を選ぶ欄を置く。
 * 進行中の実行では、画面が終わりにいるとき、増えた行に付いていく(`useFollowBottom`)。
 * 行は、件の鍵(`id`)で見分ける。読み直しで変わらない行は、描き直さない。
 *
 * @param runs 作業項目の実行。新しい順。
 * @param run 見せている実行。実行がなければ null。
 * @param log 見せている実行の作業ログ。実行がなければ null。
 * @param open 開いている行の鍵(`logEntryKey`)。画面が持つので、タブを移っても、読み直しても残る。
 * @param onToggle 行を開閉したときに、鍵と開いたかを渡す。描き直しをまたいで同じ関数を渡す。
 * @param onSelectRun 回を選んだときに、実行の ID を渡す。
 * @param now 今の時刻(エポックからのミリ秒)。日付を書き分けるのに使う。
 */
export function WorkLogView({
  runs,
  run,
  log,
  open,
  onToggle,
  onSelectRun,
  now,
}: {
  runs: readonly Run[];
  run: Pick<Run, "id" | "result"> | null;
  log: WorkLog | null;
  open: ReadonlySet<string>;
  onToggle: (key: string, open: boolean) => void;
  onSelectRun: (runId: string) => void;
  now: number;
}) {
  const entries = log?.entries ?? [];
  const headCut = log?.headCut ?? false;
  const running = run?.result === "running";
  const pending = pendingToolIndexes(entries, running);
  useFollowBottom({
    runId: run?.id ?? null,
    lastId: entries.at(-1)?.id ?? null,
    running,
  });
  const emptyNotice = emptyNoticeOf({ entryCount: entries.length, headCut });
  return (
    <div>
      {run !== null && showsRunPicker(runs) && (
        <RunPicker runs={runs} value={run.id} onSelect={onSelectRun} />
      )}
      {emptyNotice !== null && (
        <p className="text-[15px] text-muted-foreground">
          {emptyNotice === "too_long"
            ? WORK_LOG_TEXTS.tooLong
            : WORK_LOG_TEXTS.empty}
        </p>
      )}
      {showsHeadCutNote({ entryCount: entries.length, headCut }) && (
        <p className="mb-2 text-[13px] text-muted-foreground">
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
          {entries.map((entry, index) => {
            const entryKey = logEntryKey(run?.id ?? "", entry.id);
            return (
              <EntryRow
                // 件の鍵は、ファイルの中の位置から決まるので、読む範囲が動いても変わらない。
                key={entry.id}
                entry={entry}
                entryKey={entryKey}
                pending={pending.has(index)}
                open={open.has(entryKey)}
                onToggle={onToggle}
                now={now}
              />
            );
          })}
        </AnimatePresence>
      </ol>
    </div>
  );
}
