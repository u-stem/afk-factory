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
import { memo, type ReactNode, useId } from "react";

import { HeightReveal } from "@/client/components/height-reveal";
import { RenderGuard } from "@/client/components/render-guard";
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
import { AgentMarkdown } from "@/client/features/work-items/components/agent-markdown";
import { useFollowBottom } from "@/client/features/work-items/hooks/use-follow-bottom";
import {
  emptyNoticeOf,
  logEntryKey,
  logRunOptions,
  pendingToolIndexes,
  previewLine,
  type RowGap,
  type RowLayout,
  rowLayoutsOf,
  sameLogEntry,
  showsHeadCutNote,
  showsResultSection,
  showsRunPicker,
  type ToolKind,
  toolKindOf,
  toolMarkOf,
  type ToolResultView,
  toolResultView,
  WORK_LOG_TEXTS,
} from "@/client/features/work-items/lib/work-log";
import { ROW_PRESENCE, SIDEBAR_LABEL_TRANSITION } from "@/client/lib/motion";
import { cn } from "@/client/lib/utils";
import { formatDateTime } from "@/shared/date-format";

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
  small: "pt-2",
  normal: "pt-4",
  large: "pt-6",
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

// 起動の区切り。時刻を小さく添え、前に起動があるときだけ、その後ろに細い線を引く。見える文字に、起動という言葉は書かない。
// 読み上げには、「起動」の文字を添える(時刻だけでは、何の時刻か分からない)。描かない起動は、行を作らない(`rowLayoutsOf`)。
function LaunchBoundary({
  at,
  rule,
  now,
}: {
  at: string | null;
  rule: boolean;
  now: number;
}) {
  return (
    <div className="flex items-center gap-3 text-xs text-muted-foreground">
      <span className="sr-only">{WORK_LOG_TEXTS.launch}</span>
      {at !== null && (
        <time dateTime={at} className="whitespace-nowrap tabular-nums">
          {formatDateTime(new Date(at), new Date(now))}
        </time>
      )}
      {rule && (
        <span
          aria-hidden="true"
          className="h-px flex-1 bg-border dark:bg-muted-foreground/30"
        />
      )}
    </div>
  );
}

// エラーで終わった起動の知らせ。色だけで伝えず、アイコンと文字を添える。正常な終わりは何も描かない。
function ErrorEnd({ at, now }: { at: string | null; now: number }) {
  return (
    <p className="flex items-center gap-1.5 text-[13px] text-destructive">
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

// 長いので省いたことを伝える、ファクトリーの1行。
function CutNote({ children }: { children: string }) {
  return <p className="mt-1 text-xs text-muted-foreground">{children}</p>;
}

// 開閉する行。見出しの行のどこを押しても開閉する。中身は、高さごと出し入れする。
// 行の字は、文より小さく控えめにする。先頭の印は文と同じ左の縁にそろえ、地(ホバー)だけを左右へ広げる。
// フォーカスの輪は、行の内側に描く(`ring-inset`)。行は左右に 8px はみ出すので、外側の輪は、外の箱の切る縁(`EntryRowView`)で切れうるため。
// 開く矢印は右端に置き、行の字の位置を、文と動かさない。押せることは、ホバーとフォーカスのときと、ホバーのない端末で見せる。
// 開いたときと読み直したときは、元からある中身を動かさない(外の `AnimatePresence` の `initial={false}`)。
function Disclosure({
  open,
  onToggle,
  icon: Icon,
  summary,
  mark,
  children,
}: {
  open: boolean;
  onToggle: (open: boolean) => void;
  icon: LucideIcon;
  summary: ReactNode;
  mark?: ReactNode;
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
          className="group/row flex min-h-[26px] w-full items-center gap-2 rounded-md px-2 py-[3px] text-left text-[13px] leading-5 text-muted-foreground transition-[background-color] outline-none hover:bg-accent/60 focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:ring-inset active:bg-accent aria-expanded:text-foreground"
        >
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
      <span
        className={cn(
          "min-w-0 flex-1 truncate",
          summary.mono && "font-mono text-xs",
        )}
      >
        {summary.text}
      </span>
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
          <p className={cn("text-[15px] leading-relaxed", PLAIN_TEXT)}>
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

function EntryBody({
  entry,
  rule,
  pending,
  open,
  onToggle,
  now,
}: {
  entry: WorkLogEntry;
  rule: boolean;
  pending: boolean;
  open: boolean;
  onToggle: (open: boolean) => void;
  now: number;
}) {
  switch (entry.kind) {
    case "launch":
      return <LaunchBoundary at={entry.at} rule={rule} now={now} />;
    case "end":
      // 正常な終わりは描かない(`rowLayoutsOf`)。ここへ来るのは、エラーで終わった起動だけ。
      return <ErrorEnd at={entry.at} now={now} />;
    case "text":
      return <Statement entry={entry} />;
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
    // はみ出しは切るが、切る縁を 8px 外へ広げ、見出しのボタンのホバーの地(左右に 8px 広げる)を切らない。
    // フォーカスの輪は、ボタンの内側に描くので、この縁には掛からない。
    <m.li
      className="overflow-clip [overflow-clip-margin:8px]"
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
              rule={layout.rule}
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
// 件の中身は、足された後に変わらない。変わるのは、道具の結果が届くことと、開閉と、結果を待っているかだけである(`sameLogEntry`)。
// 時刻を書くのは、起動の区切りとエラーの終了の行だけなので、時計の進みは、その行にだけ伝える。
// 行の置き方(`rowLayoutsOf`)は、前の件で決まるので、足された件の後ろでも、前の件の置き方は変わらない。
const EntryRow = memo(EntryRowView, (before, after) => {
  const usesNow = after.entry.kind === "launch" || after.entry.kind === "end";
  return (
    before.entryKey === after.entryKey &&
    before.layout.gap === after.layout.gap &&
    before.layout.rule === after.layout.rule &&
    before.layout.joined === after.layout.joined &&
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
 * エージェントの文は、Markdown として出す(リンクは押せない文字)。考えと道具の行は、1行にたたんであり、押すと中身が開く。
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
  const layouts = rowLayoutsOf(entries);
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
            const layout = layouts[index];
            if (layout === undefined || !layout.visible) return null;
            const entryKey = logEntryKey(run?.id ?? "", entry.id);
            return (
              <EntryRow
                // 件の鍵は、ファイルの中の位置から決まるので、読む範囲が動いても変わらない。
                key={entry.id}
                entry={entry}
                entryKey={entryKey}
                layout={layout}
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
