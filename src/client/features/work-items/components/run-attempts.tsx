import { Link } from "@tanstack/react-router";
import { ChevronRightIcon } from "lucide-react";
import { AnimatePresence, m } from "motion/react";
import { type ReactNode, useId } from "react";

import { ExternalLink } from "@/client/components/external-link";
import { Phrases } from "@/client/components/phrases";
import { RenderGuard } from "@/client/components/render-guard";
import { StateSwap } from "@/client/components/state-swap";
import type {
  Run,
  WorkItemDetail,
  WorkItemKind,
  WorkItemStatus,
} from "@/client/features/work-items/api/work-items-api";
import { AgentMarkdown } from "@/client/features/work-items/components/agent-markdown";
import { CloseReasonPicker } from "@/client/features/work-items/components/close-reason-picker";
import { PrePrReviews } from "@/client/features/work-items/components/pre-pr-reviews";
import { RunGateDocument } from "@/client/features/work-items/components/run-gate-document";
import { RunProgress } from "@/client/features/work-items/components/run-progress";
import { recordedDocumentsOf } from "@/client/features/work-items/lib/gate-review";
import { CONTINUATION_MARK } from "@/client/features/work-items/lib/input-request";
import { attemptReportNote } from "@/client/features/work-items/lib/investigation-result";
import {
  queuedAttemptNumber,
  REQUEST_CONTENT_LABEL,
} from "@/client/features/work-items/lib/revision";
import {
  type AttemptFailure,
  attemptFailureOf,
  attemptFigures,
  attemptModelLine,
  attemptPostNote,
  attemptPullRequestOf,
  attemptRereviewLimitNote,
  attemptThreadResolveLines,
  attemptVersionLine,
  continuationNoteOf,
  isAttemptExpandable,
  isAttemptOpen,
  isNewestRun,
  newestAttemptId,
  QUEUED_ATTEMPT_ID,
  redoNoteOf,
  STOP_MESSAGE_LINK_TEXT,
  stopMessageLinkOf,
} from "@/client/features/work-items/lib/run-attempts";
import {
  attemptText,
  pausedRunHint,
} from "@/client/features/work-items/lib/run-labels";
import {
  runStagesOfRun,
  stageProgress,
} from "@/client/features/work-items/lib/run-stages";
import type { CurrentPullRequest } from "@/client/features/work-items/lib/run-summary";
import {
  HEIGHT_REVEAL,
  ROW_PRESENCE,
  SIDEBAR_LABEL_TRANSITION,
} from "@/client/lib/motion";
import { TEXT_LINK_CLASS_NAME } from "@/client/lib/text-link";
import { cn } from "@/client/lib/utils";
import type { ReplyPost } from "@/shared/api-types";
import { formatDateTime } from "@/shared/date-format";
import {
  GATE_DOCUMENT_TEXTS,
  GATE_REDO_NOTE_LABEL,
  type GateDocument,
} from "@/shared/gate-document-text";
import { INPUT_REQUEST_TEXTS } from "@/shared/input-request-text";
import {
  REPLY_POST_LINK_LABEL,
  replyPostLine,
  threadResolveLine,
} from "@/shared/reply-post-text";
import {
  entrySourceWords,
  entryText,
  hasGithubEntry,
  WITHDRAW_GITHUB_NOTE,
} from "@/shared/request-entry-text";
import { reviewHandoffLine } from "@/shared/review-handoff-text";
import {
  isRevisionRun,
  REPLY_KIND_LABELS,
  REVISION_MARK,
  REVISION_QUEUED_RESULT,
  revisionMarkOf,
  runResultLabelOf,
} from "@/shared/run-labels";

/** 実行を始めていない修正依頼。詳細の応答の `changeRequest` で、中身と依頼した時刻(ISO 8601)を持つ。 */
type QueuedRequest = NonNullable<WorkItemDetail["changeRequest"]>;

// 「要件の確認」「設計の確認」の節が、文書を開いて出している実行と、その文書。
type GateShown = { readonly runId: string; readonly document: GateDocument };

/** 修正依頼の中身1件。修正の実行が答えを返していれば、`reply` を持つ。 */
type RequestEntry = QueuedRequest["entries"][number];

// 失敗した回の中身。理由の文、通らなかった検証の名前、出力の末尾を出す。何を出すかは attemptFailureOf が決める。
// 理由の文は、見出しの形(少し強い文字)にし、その下の説明の文と見分ける。知らせの帯に出ている回では省く。
// 出力の末尾は折り返さず、箱の中で横に流す。高さにも上限を付け、超えた分は縦に流す。
// 通らなかった検証が何も出力しなかったときは、空の箱の代わりに、そのことを文で出す(`failureOutput`)。
function FailureBody({ failure }: { failure: AttemptFailure }) {
  const { reason, check, output } = failure;
  return (
    <>
      {reason !== undefined && (
        <p className="text-sm font-medium text-pretty">
          <Phrases text={reason} />
        </p>
      )}
      {check !== null && (
        <dl className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px]">
          <dt className="text-muted-foreground">通らなかった検証</dt>
          <dd className="min-w-0">
            <code className="rounded-sm bg-muted px-1.5 py-0.5 font-mono break-all">
              {check}
            </code>
          </dd>
        </dl>
      )}
      {output === "no_output" && (
        <p className="text-[13px] text-pretty text-muted-foreground">
          <Phrases text="検証は何も出力しませんでした。" />
        </p>
      )}
      {output !== null && output !== "no_output" && (
        <pre className="max-h-80 overflow-auto rounded-lg border border-border bg-muted/40 p-3 font-mono text-xs leading-relaxed">
          <code>{output.output}</code>
        </pre>
      )}
    </>
  );
}

// 回の中身のうち、結果によって替わる部分。上の段階の並びとの間(pt-3)も、高さが動く箱の中に持たせる。
// はみ出しは切るが、切る縁を外へ広げ、リンクや出力の箱のフォーカスの輪を切らない。
function BodyPart({ children }: { children: ReactNode }) {
  return (
    <m.div
      className="overflow-clip [overflow-clip-margin:4px]"
      initial={{ height: 0, opacity: 0 }}
      animate={{ height: "auto", opacity: 1 }}
      exit={{ height: 0, opacity: 0 }}
      transition={HEIGHT_REVEAL}
    >
      <div className="pt-3">{children}</div>
    </m.div>
  );
}

// 回の見出しの、開始の日時、時間、金額の添え書き(attemptFigures)。
// 開始の日時(「12月5日 19:51」)と時間(「1 分」)は、途中で折り返さない。折り返すのは「·」の後だけにするため、「·」の前は改行しない空白(U+00A0)でつなぐ。
function AttemptMeta({ run, now }: { run: Run; now: number }) {
  const [time, cost] = attemptFigures(run, now);
  return (
    <span className="text-[13px] text-muted-foreground tabular-nums">
      <time dateTime={run.startedAt} className="whitespace-nowrap">
        {formatDateTime(new Date(run.startedAt), new Date(now))}
      </time>
      {"\u00a0· "}
      {/* 進んでいる回の時間は、1分ごとに変える(useMinuteClock)。毎秒は変えない。 */}
      <span className="whitespace-nowrap">{time}</span>
      {"\u00a0· "}
      <span className="whitespace-nowrap">{cost}</span>
    </span>
  );
}

// 回の見出しの下に付け足す、PR を開くリンクの行。一覧の行の「PR #n」と同じ見た目にする。
// 見出しのボタンを広げた面(after)より上に重ね、押しても開閉しないようにする。
function AttemptPullRequest({
  pullRequest,
}: {
  pullRequest: CurrentPullRequest;
}) {
  return (
    <p className="pt-0.5 text-[13px] text-muted-foreground tabular-nums">
      <span className="relative z-10">
        <ExternalLink href={pullRequest.url}>
          <Phrases text={`PR #${pullRequest.number}`} />
        </ExternalLink>
      </span>
    </p>
  );
}

// 止まりの回の中身に置く、作業ログの最後の文へのリンクの1行(`stopMessageLinkOf`)。全文は作業ログに1か所だけ置き、ここには同じ文を出さない。
// 見た目は、見出しの下の「調査結果を開く」(`AttemptReportNote`)と同じ控えめなリンクにする。行き先は、作業ログのタブで、この回を選んだ状態である。
// 回の中身にあり、見出しのボタンの面の外なので、重ねる指定(`relative z-10`)は要らない。
// 着く位置は、作業ログのタブが決める(`at`)。ルーターが、描いた後に先頭へ戻して、その位置を打ち消さないよう、スクロールは戻さない(`resetScroll`)。
function StopMessageLink({ itemId, runId }: { itemId: string; runId: string }) {
  return (
    <p className="text-[13px] text-muted-foreground">
      <Link
        to="/items/$id/log"
        params={{ id: itemId }}
        search={{ run: runId, at: "last" }}
        resetScroll={false}
        className={TEXT_LINK_CLASS_NAME}
      >
        {STOP_MESSAGE_LINK_TEXT}
      </Link>
    </p>
  );
}

// 調査とレビューの回の見出しの下に付け足す、報告への一行。報告の全文は、結果のタブ(「調査結果」と「レビュー結果」)にあるので、回の中には出さない。
// 報告を、そのタブが出している回には、そのタブへ移るリンクを置く。やり直しで破棄された報告には、文だけを置く。
// 見出しのボタンを広げた面(after)より上に重ね、押しても開閉しないようにする(PR のリンクと同じ)。
function AttemptReportNote({
  itemId,
  itemKind,
  note,
}: {
  itemId: string;
  itemKind: WorkItemKind;
  note: Exclude<ReturnType<typeof attemptReportNote>, "continued" | undefined>;
}) {
  return (
    <p className="pt-0.5 text-[13px] text-muted-foreground">
      {note === "open" ? (
        <Link
          to="/items/$id/result"
          params={{ id: itemId }}
          className={cn("relative z-10", TEXT_LINK_CLASS_NAME)}
        >
          {itemKind === "review" ? "レビュー結果を開く" : "調査結果を開く"}
        </Link>
      ) : (
        <Phrases text="この回の結果はやり直しで破棄されました" />
      )}
    </p>
  );
}

// 回の見出しの下に付け足す、小さな一行。リンクは付けないので、押しても回は開閉する。
// 次の一行に使う。文は、結果のタブと `afkctl show` と同じ決まりから作る。
// - 結果が破棄された回の、投稿の状態(`attemptPostNote`)
// - 指摘を元の項目の修正に渡したか(`reviewHandoffLine`)
// - 自動の再レビューが上限に達したこと(`attemptRereviewLimitNote`)
// - 再レビューが片づいたと判断した前の指摘のスレッドを、解決した結果(`attemptThreadResolveLines`)
// - 起動に使った claude の版と、前の回からの変更(`attemptVersionLine`)。見出しの数字には足さない。成功した回は開けないので、本文ではなく、見出しの下に置く
// - 頼んだモデルと違う系統のモデルだけが動いたこと(`attemptModelLine`)。食い違った回だけに出し、置き場は版の行と同じ
function AttemptNote({ text }: { text: string }) {
  return (
    <p className="pt-0.5 text-[13px] text-muted-foreground">
      <Phrases text={text} />
    </p>
  );
}

// 修正の実行と、入力を受けて続けた回を示す小さな印。回数と結果の間に置く。枠線は、色ではなく形で区別するため、控えめなトークンにする。
// 文字は終わり方で替わる(revisionMarkOf)。色は替えない。
function RevisionMark({ mark }: { mark: string }) {
  return (
    <span className="rounded-full border border-border px-2 text-[11px] leading-[18px] text-muted-foreground">
      {mark}
    </span>
  );
}

// 回の見出しの、回数と結果。修正の実行には、回数の後ろに印を置く。
function AttemptTitle({
  attempt,
  revisionMark,
  result,
}: {
  attempt: number;
  revisionMark: string | undefined;
  result: string;
}) {
  return (
    <span className="flex items-center gap-2">
      <span className="font-semibold">{attemptText(attempt)}</span>
      {revisionMark !== undefined && <RevisionMark mark={revisionMark} />}
      <span>{result}</span>
    </span>
  );
}

// GitHub への返信の投稿の状態を、小さく控えめな1行で出す。色は付けない。
// 書いたコメントがあれば、その後ろに、新しいタブで開くリンクを添える。リンクは、GitHub が返した同じリポジトリの URL だけである。
// 返信したスレッドを解決した結果があれば、その次の行に出す。
function ReplyPostNote({
  post,
  kind,
}: {
  post: ReplyPost;
  kind: "reply" | "notice";
}) {
  const { text, link } = replyPostLine(post, kind);
  const thread = threadResolveLine(post);
  return (
    <>
      <p className="mt-1 flex flex-wrap items-baseline gap-x-2 text-xs text-muted-foreground text-pretty">
        <span>
          <Phrases text={text} />
        </span>
        {link !== null && (
          <span className="whitespace-nowrap">
            <ExternalLink href={link}>{REPLY_POST_LINK_LABEL}</ExternalLink>
          </span>
        )}
      </p>
      {thread !== null && (
        <p className="mt-0.5 text-xs text-muted-foreground text-pretty">
          <Phrases text={thread} />
        </p>
      )}
    </>
  );
}

// 修正の実行が、依頼の中身1件に返した答え。種類の名前を小さく出し、その下に、そのままの文字で出す。
// 答えは、GitHub に書かれる文と同じ Markdown なので、Markdown として出す(`AgentMarkdown`)。リンクは、押せる形にしない。
// 描画が落ちても、画面全体を落とさない。落ちたときは、答えの文を、Markdown として読まない、そのままの文字で出す(`RenderGuard`)。
// 依頼の文と見分けるため、左に細い線を引く。色では分けない。
// ダークでは、区切り線の色だと背景に沈むので、薄めた文字の色にする(回の左の縦の線と同じ)。
// GitHub に返信した結果があれば、答えの文の下に1行で出す。
function EntryReply({ reply }: { reply: NonNullable<RequestEntry["reply"]> }) {
  return (
    <div className="mt-1.5 border-l-2 border-border pl-3 dark:border-muted-foreground/30">
      <p className="text-xs text-muted-foreground">
        {REPLY_KIND_LABELS[reply.kind]}
      </p>
      <div className="mt-0.5">
        <RenderGuard
          resetKey={reply.body}
          fallback={
            <p className="text-sm/relaxed wrap-anywhere whitespace-pre-wrap">
              {reply.body}
            </p>
          }
        >
          <AgentMarkdown source={reply.body} headingBase={4} size="card" />
        </RenderGuard>
      </div>
      {reply.post !== null && <ReplyPostNote post={reply.post} kind="reply" />}
    </div>
  );
}

// GitHub のコメントの出どころ。小さく控えめな文字で、文の上に置く。「GitHub」、コメントを付けた場所、差分が変わった印の順である。
// 場所のファイルは、リポジトリが決めた名前なので、コードの字体で、どこでも折る。画面で打った中身には、何も出さない。
function EntrySource({
  words,
}: {
  words: NonNullable<ReturnType<typeof entrySourceWords>>;
}) {
  return (
    <p className="mb-0.5 flex flex-wrap items-baseline gap-x-2 text-xs text-muted-foreground">
      {words.map((word) => (
        <span
          key={word.text}
          className={word.path ? "font-mono break-all" : undefined}
        >
          {word.text}
        </span>
      ))}
    </p>
  );
}

// 修正の実行に頼んだことを、そのままの文字で出す。行の区切りを残し、Markdown や HTML としては読まない(信頼しないデータ)。
// 中身は、並び順に、1件ずつの段落にする。GitHub のコメントには、出どころを文の上に出す。答えがあれば、その中身の下に出す。
// 見た目は、失敗の出力の箱と同じ控えめなトークンにする。
// `withdrawNote` が真なら、並んでいる依頼の取り消しで、GitHub のコメントを受け取り直さないことを、箱の下に添える。
// `notice` があれば、失敗か中止で終わった依頼への、PR への知らせの投稿の状態を、中身の後に1行で出す。
function RequestContent({
  entries,
  notice = null,
  withdrawNote = false,
}: {
  entries: readonly RequestEntry[];
  notice?: ReplyPost | null;
  withdrawNote?: boolean;
}) {
  const labelId = useId();
  return (
    <div
      role="group"
      aria-labelledby={labelId}
      className="rounded-lg border border-border bg-muted/40 px-3 py-2.5"
    >
      <p id={labelId} className="text-xs text-muted-foreground">
        {REQUEST_CONTENT_LABEL}
      </p>
      {entries.map((entry, index) => {
        const words = entrySourceWords(entry);
        return (
          <div key={entry.id} className={cn(index === 0 ? "mt-1" : "mt-3")}>
            {words !== null && <EntrySource words={words} />}
            <p className="text-[13px] leading-relaxed text-pretty whitespace-pre-wrap">
              <Phrases text={entryText(entry)} />
            </p>
            {entry.reply !== null && <EntryReply reply={entry.reply} />}
          </div>
        );
      })}
      {notice !== null && (
        <div className="mt-3">
          <ReplyPostNote post={notice} kind="notice" />
        </div>
      )}
      {withdrawNote && hasGithubEntry(entries) && (
        <p className="mt-3 text-xs text-muted-foreground text-pretty">
          <Phrases text={WITHDRAW_GITHUB_NOTE} />
        </p>
      )}
    </div>
  );
}

// 入力を受けて続けた回に、人が渡した補足を、そのままの文字で出す。設計をやり直した回の、人が添えた注文も同じ。行の区切りを残し、Markdown や HTML としては読まない(信頼しないデータ)。
// 見た目は、修正の実行が頼まれたこと(`RequestContent`)と同じ控えめな箱にする。
// 設計をやり直した回にも、人が添えた注文を、同じ箱で出す。見出しだけが違う。
function HumanNote({ heading, note }: { heading: string; note: string }) {
  const labelId = useId();
  return (
    <div
      role="group"
      aria-labelledby={labelId}
      className="rounded-lg border border-border bg-muted/40 px-3 py-2.5"
    >
      <p id={labelId} className="text-xs text-muted-foreground">
        {heading}
      </p>
      <p className="mt-1 text-[13px] leading-relaxed text-pretty whitespace-pre-wrap">
        <Phrases text={note} />
      </p>
    </div>
  );
}

// 回の見出しの行。左に回数と結果、右に添え書き。幅が足りなければ、添え書きは次の行の左端に回る(justify-between)。
// 出す PR があれば(attemptPullRequestOf)、その下に PR の行を付け足す。
// 1行目の中央は、左の列の点の箱(mt-3 の 16px)の中央にそろえる(py-2.5 と 20px の行)。
// 右端の矢印の場所は、開けない回でも空けておく。添え書きの右端を、どの回でもそろえるため。
function AttemptHeaderRow({
  pullRequest,
  reportNote,
  title,
  meta,
  chevron,
  className,
}: {
  pullRequest: CurrentPullRequest | undefined;
  reportNote: ReactNode;
  title: ReactNode;
  meta: ReactNode;
  chevron: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "relative -mx-2 flex items-start gap-x-3 rounded-md px-2 py-2.5 text-sm leading-5",
        className,
      )}
    >
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-0.5">
          {title}
          {meta}
        </div>
        {pullRequest !== undefined && (
          <AttemptPullRequest pullRequest={pullRequest} />
        )}
        {reportNote}
      </div>
      <span className="flex h-5 shrink-0 items-center">{chevron}</span>
    </div>
  );
}

// 回の1つ分の枠。左の列に、回の点と、次の回へつなぐ縦の線を置く。右の列に、見出しと中身を置く。
// 新しい回は、高さ 0 から伸びて入る(一覧の行と同じ ROW_PRESENCE)。下の回を飛ばさずに押し下げるため。
// 開いたときと読み直したときは、元からある回を動かさない(外の AnimatePresence の initial={false})。
// 実行を始めていない依頼の回は、依頼を取り消したときと、実行に替わるときに、縮んで出る。
function AttemptItem({
  newest,
  last,
  children,
}: {
  newest: boolean;
  last: boolean;
  children: ReactNode;
}) {
  return (
    <m.li
      className="grid grid-cols-[1rem_minmax(0,1fr)] gap-x-3 overflow-clip [overflow-clip-margin:4px]"
      initial={{ height: 0, opacity: 0 }}
      animate={{ height: "auto", opacity: 1 }}
      exit={{ height: 0, opacity: 0 }}
      transition={ROW_PRESENCE}
    >
      <div aria-hidden="true" className="flex flex-col items-center">
        {/* 点の中心を、見出しの行(min-h-10)の中央にそろえる。 */}
        {/* 状態は見出しの結果の文で1回だけ伝えるので、点は回の並びだけを表す。一番新しい回を塗り、ほかは輪にする。 */}
        {/* 輪は、段階の並びのまだの段階の輪(StageMark)と同じ線にする。 */}
        <span className="mt-3 grid h-4 place-items-center">
          <span
            className={cn(
              "size-[9px] rounded-full",
              newest
                ? "bg-foreground"
                : "border-[1.5px] border-muted-foreground/50",
            )}
          />
        </span>
        {/* 線は、点の箱から mt-3 離して始める。次の回の点は、その回の上端から mt-3 と点の箱の余白の下にあるので、上と下の点との間がどちらも同じになる。 */}
        {/* ダークでは、区切り線の色だと背景に沈むので、薄めた文字の色にする。 */}
        {!last && (
          <span className="mt-3 w-px flex-1 bg-border dark:bg-muted-foreground/30" />
        )}
      </div>
      {/* 回どうしの間は、下の余白で取る。中身が高さごと動いても、間が一緒に動くため。 */}
      <div className={cn("min-w-0", !last && "pb-5")}>{children}</div>
    </m.li>
  );
}

// 回の見出し。開ける回は、見出しの行のどこを押しても開閉する。開けない回は、文字だけを出す。
function AttemptHeader({
  expandable,
  open,
  onToggle,
  bodyId,
  pullRequest,
  reportNote,
  title,
  meta,
}: {
  expandable: boolean;
  open: boolean;
  onToggle: (open: boolean) => void;
  bodyId: string;
  pullRequest: CurrentPullRequest | undefined;
  reportNote: ReactNode;
  title: ReactNode;
  meta: ReactNode;
}) {
  if (!expandable) {
    return (
      <AttemptHeaderRow
        pullRequest={pullRequest}
        reportNote={reportNote}
        title={title}
        meta={meta}
        chevron={<span aria-hidden="true" className="size-4 shrink-0" />}
      />
    );
  }
  return (
    <AttemptHeaderRow
      pullRequest={pullRequest}
      reportNote={reportNote}
      className="transition-[background-color] hover:bg-accent/60 active:bg-accent"
      title={
        // 見出しの行のどこを押しても開閉するよう、ボタンの押せる面(after)を行いっぱいに広げる。
        // 焦点の輪も、その面に出す。
        <button
          type="button"
          aria-expanded={open}
          aria-controls={bodyId}
          onClick={() => onToggle(!open)}
          className="text-left outline-none after:absolute after:inset-0 after:rounded-md focus-visible:after:ring-[3px] focus-visible:after:ring-ring/50"
        >
          {title}
        </button>
      }
      meta={meta}
      chevron={
        // 開くと下を向く。動きを減らす設定では、回る動きは MotionConfig がすぐ終わらせる。
        <m.span
          aria-hidden="true"
          className="inline-flex text-muted-foreground"
          initial={false}
          animate={{ rotate: open ? 90 : 0 }}
          transition={SIDEBAR_LABEL_TRANSITION}
        >
          <ChevronRightIcon className="size-4" />
        </m.span>
      }
    />
  );
}

// 回の中身を、高さごと出し入れする箱。開いたときと読み直したときは、元から開いている中身を動かさない。
// 中身は高さごと出し入れする。動きを減らす設定では、高さはすぐ変わり、不透明度だけが動く。
// 見出しとの間(pt-2)も、高さが動く箱の中に持たせる。
// はみ出しは切るが、切る縁を外へ広げ、リンクや出力の箱のフォーカスの輪を切らない。
function AttemptBody({
  show,
  children,
}: {
  show: boolean;
  children: ReactNode;
}) {
  return (
    <AnimatePresence initial={false}>
      {show && (
        <m.div
          key="body"
          className="overflow-clip [overflow-clip-margin:4px]"
          initial={{ height: 0, opacity: 0 }}
          animate={{ height: "auto", opacity: 1 }}
          exit={{ height: 0, opacity: 0 }}
          transition={HEIGHT_REVEAL}
        >
          <div className="pt-2">{children}</div>
        </m.div>
      )}
    </AnimatePresence>
  );
}

function Attempt({
  itemId,
  itemKind,
  runs,
  run,
  newest,
  last,
  open,
  onToggle,
  fixLimit,
  itemStatus,
  rereviewPending,
  currentPrUrl,
  originNumber,
  shownStopId,
  gate,
  now,
}: {
  itemId: string;
  itemKind: WorkItemKind;
  runs: readonly Run[];
  run: Run;
  newest: boolean;
  last: boolean;
  open: boolean;
  onToggle: (open: boolean) => void;
  fixLimit: number | undefined;
  itemStatus: WorkItemStatus;
  rereviewPending: "reply" | "relabel" | "fix" | null | undefined;
  currentPrUrl: string | null;
  originNumber: number | null;
  shownStopId: string | null;
  gate: GateShown | null;
  now: number;
}) {
  const bodyId = useId();
  const pullRequest = attemptPullRequestOf(run, currentPrUrl);
  const failure = attemptFailureOf(run, newest, itemStatus);
  const expandable = isAttemptExpandable(run, itemKind);
  const continuationNote = continuationNoteOf(run);
  const redoNote = redoNoteOf(run);
  const reportNote = attemptReportNote(
    { kind: itemKind, status: itemStatus, rereviewPending },
    runs,
    run.id,
  );
  const postNote = attemptPostNote(run, reportNote);
  const limitNote = attemptRereviewLimitNote(run, newest);
  const threadLines = attemptThreadResolveLines(run);
  const versionLine = attemptVersionLine(runs, run.id);
  const modelLine = attemptModelLine(run);
  // 指摘を渡したかの一行は、ファクトリーが作った PR のレビュー(元の項目を持つ項目)だけに出す。
  const handoffNote =
    originNumber === null
      ? null
      : reviewHandoffLine(
          run.handoff,
          { number: originNumber },
          {
            fixRereview: run.fixRereview,
            afterFix: run.reviewPost?.trigger === "fix",
          },
        );
  return (
    <AttemptItem newest={newest} last={last}>
      <AttemptHeader
        expandable={expandable}
        open={open}
        onToggle={onToggle}
        bodyId={bodyId}
        pullRequest={pullRequest}
        reportNote={
          <>
            {reportNote !== undefined && reportNote !== "continued" && (
              <AttemptReportNote
                itemId={itemId}
                itemKind={itemKind}
                note={reportNote}
              />
            )}
            {postNote !== undefined && <AttemptNote text={postNote} />}
            {handoffNote !== null && <AttemptNote text={handoffNote} />}
            {limitNote !== undefined && <AttemptNote text={limitNote} />}
            {threadLines.map((line) => (
              <AttemptNote key={line} text={line} />
            ))}
            {versionLine !== undefined && <AttemptNote text={versionLine} />}
            {modelLine !== undefined && <AttemptNote text={modelLine} />}
          </>
        }
        title={
          <AttemptTitle
            attempt={run.attempt}
            revisionMark={
              isRevisionRun(run)
                ? revisionMarkOf(run)
                : run.continuesInputRequest !== null
                  ? CONTINUATION_MARK
                  : run.requirementsRedo !== null
                    ? GATE_DOCUMENT_TEXTS.requirements.redoMark
                    : run.designRedo === null
                      ? undefined
                      : GATE_DOCUMENT_TEXTS.design.redoMark
            }
            result={runResultLabelOf(run)}
          />
        }
        meta={<AttemptMeta run={run} now={now} />}
      />
      {/* PR を閉じた回は、見出しの下に閉じた理由を選ぶ並びを置く。成功した回は開けないので、いつも見える所に置く。 */}
      {run.prClosed && (
        <CloseReasonPicker
          itemId={itemId}
          runId={run.id}
          recorded={run.closeReason}
        />
      )}
      {/* `aria-controls` の先は、閉じている間も残す。 */}
      {/* 進行中の回が成功して開けなくなったときも、中身は高さごと畳む。消えた瞬間に、下の回が跳ばないため。 */}
      <div id={bodyId}>
        <AttemptBody show={expandable && open}>
          {/* 修正の実行は、頼まれたことを段階の並びの上に出す。 */}
          {run.changeRequest !== null && (
            <div className="pb-3">
              <RequestContent
                entries={run.changeRequest.entries}
                notice={run.changeRequest.notice}
              />
            </div>
          )}
          {/* 入力を受けて続けた回は、人が渡した補足を、段階の並びの上に出す。 */}
          {continuationNote !== undefined && (
            <div className="pb-3">
              <HumanNote
                heading={INPUT_REQUEST_TEXTS.noteHeading}
                note={continuationNote}
              />
            </div>
          )}
          {/* 要件か設計をやり直した回は、人が添えた注文を、段階の並びの上に出す。 */}
          {redoNote !== undefined && (
            <div className="pb-3">
              <HumanNote heading={GATE_REDO_NOTE_LABEL} note={redoNote} />
            </div>
          )}
          <RunProgress
            progress={stageProgress(
              run,
              fixLimit,
              runStagesOfRun(itemKind, run),
            )}
          />
          {/* 結果ごとの中身は、それぞれ高さごと出し入れする。進行中の回が失敗したとき、下の回を一度に跳ばさないため。 */}
          <AnimatePresence initial={false}>
            {/* 要件と設計は、実装の前のことなので、PR 前のレビューより上に置く。 */}
            {/* 「要件の確認」「設計の確認」の節が同じ文書を開いて出している間は、閉じた行を重ねて出さない。承認して節が消えると、行が現れる。 */}
            {recordedDocumentsOf(run, gate).map((recorded) => (
              <BodyPart key={recorded.document}>
                <RunGateDocument {...recorded} now={now} />
              </BodyPart>
            ))}
            {/* PR 前のレビューは、PR を作る前のことなので、後に起きる失敗や一時停止の文より上に置く。 */}
            {run.prePrReviews.length > 0 && (
              <BodyPart key="pre-pr-review">
                <PrePrReviews reviews={run.prePrReviews} />
              </BodyPart>
            )}
            {failure !== undefined && (
              <BodyPart key="failure">
                <div className="flex flex-col gap-3">
                  <FailureBody failure={failure} />
                </div>
              </BodyPart>
            )}
            {/* 止まりの回は、止まった理由であるエージェントの最後の文を、作業ログで読むリンクを置く。入力待ちのカードが同じ文を出している間は、置かない。 */}
            {stopMessageLinkOf(run, shownStopId) && (
              <BodyPart key="stop-message">
                <StopMessageLink itemId={itemId} runId={run.id} />
              </BodyPart>
            )}
            {/* 一時停止と中止は、回の見出しの結果で伝わるので、ここでは続きから進むきっかけと、やり直したときのことだけを伝える。 */}
            {/* 一時停止の理由は、知らせの帯に出す。 */}
            {run.result === "paused" && (
              <BodyPart key="paused">
                {/* 「承認して進める」を押した後は文が替わるので、知らせの帯の文と同じく、その場で置き換える。 */}
                <StateSwap
                  as="p"
                  swapKey={pausedRunHint(run)}
                  className="text-[13px] text-pretty text-muted-foreground"
                >
                  <Phrases text={pausedRunHint(run)} />
                </StateSwap>
              </BodyPart>
            )}
            {/* 修正の実行を中止すると、項目は確認待ちに戻る。やり直す操作はないので、最初から進める文は出さない。 */}
            {/* 要件か設計のやり直しで終えた回は、次の回が文書を書き直しているので、この文は出さない。 */}
            {run.result === "canceled" &&
              !isRevisionRun(run) &&
              !run.requirementsRedone &&
              !run.designRedone && (
                <BodyPart key="canceled">
                  <p className="text-[13px] text-pretty text-muted-foreground">
                    <Phrases text="やり直すと新しい回として最初から進めます。" />
                  </p>
                </BodyPart>
              )}
          </AnimatePresence>
        </AttemptBody>
      </div>
    </AttemptItem>
  );
}

// 実行を始めていない依頼の回。実行の枠が空くまで、一番上に、回数、印、「修正待ち」と、頼んだことを出す。
// 実行を始めると、この回は、実行の回に替わる。取り消すと、縮んで消える。
function QueuedAttempt({
  attempt,
  request,
  open,
  onToggle,
  now,
}: {
  attempt: number;
  request: QueuedRequest;
  open: boolean;
  onToggle: (open: boolean) => void;
  now: number;
}) {
  const bodyId = useId();
  return (
    <AttemptItem newest last={false}>
      <AttemptHeader
        expandable
        open={open}
        onToggle={onToggle}
        bodyId={bodyId}
        pullRequest={undefined}
        reportNote={undefined}
        title={
          <AttemptTitle
            attempt={attempt}
            revisionMark={REVISION_MARK}
            result={REVISION_QUEUED_RESULT}
          />
        }
        meta={
          <span className="text-[13px] text-muted-foreground tabular-nums">
            <time dateTime={request.requestedAt} className="whitespace-nowrap">
              {formatDateTime(new Date(request.requestedAt), new Date(now))}
            </time>
          </span>
        }
      />
      <div id={bodyId}>
        <AttemptBody show={open}>
          <RequestContent entries={request.entries} withdrawNote />
        </AttemptBody>
      </div>
    </AttemptItem>
  );
}

/**
 * 状況のタブの、回の並び。新しい順に、回ごとの結果、時間、金額、PR と、開くと中身を出す。
 *
 * 見出しのボタンで開閉する。一番新しい回は、既定で開いている(`isAttemptOpen`)。
 * 開いている回の中身は、段階の並びと、失敗した回なら失敗の詳細、一時停止と中止した回なら1つの文である。
 * 止まりの回には、エージェントの最後の文を作業ログで読むリンクを、1行置く(`stopMessageLinkOf`)。
 * 成功した回には、見出しより多く出すものがないので、開けない。ただし、修正の実行は、頼まれたことを出すので、開ける。要件か設計を持つ回(`RunGateDocument`)と、PR 前のレビューの記録を持つ回も、結果を出すので、開ける(`PrePrReviews`)。
 * 修正の実行の回には、回数の後ろに「修正」の印を置き、開くと、頼まれたこと(「依頼の内容」)を段階の並びの上に出す。
 * 実行を始めていない修正依頼があれば、一番上に、その回を足す(「修正待ち」)。回数は、実行の回数に続ける。
 * PR を閉じた回は、見出しの下に、閉じた理由を選ぶ並びを置く。
 * 右の欄に出ているもの(今の PR、知らせの帯の失敗の理由)は、回の中で繰り返さない。
 * 開閉の状態は、画面が持つ。タブを移っても、読み直しても、変わらない。
 *
 * 実行がまだなければ、空の文を出す。並びの枠は残し、最初の回も、伸びて入るようにする。
 *
 * @param itemId 作業項目の ID。閉じた理由を送る先に使う。
 * @param runs 作業項目の実行。新しい順。
 * @param queued 実行を始めていない修正依頼。なければ null。
 * @param toggled 人が開閉した回の、実行の ID と開いているか。実行を始めていない依頼の回は、`QUEUED_ATTEMPT_ID`。
 * @param onToggle 回を開閉したときに呼ぶ。
 * @param fixLimit 直しの上限。ファクトリーの状態が読めていなければ undefined で、直しの分母を省く。
 * @param itemStatus 作業項目の状態。知らせの帯に失敗の理由が出ているかの判断に使う。
 * @param rereviewPending 待機中のレビューの項目が、再レビューを待っているときの、きっかけ。待っている間も、前の回の報告を、結果のタブが出す。
 * @param itemKind 作業項目の種別。段階の並びを決める(調査は、準備、調査、報告。レビューは、準備、レビュー、報告)。
 * @param currentPrUrl 右の欄の「PR」に出している PR の URL。出していなければ null。
 * @param shownStopId 入力待ちのカードが見せている止まりの ID(`shownInputRequest`)。その止まりで止まった回には、最後の文へのリンクを置かない。カードが出ていなければ null。
 * @param gate 「要件の確認」「設計の確認」の節が、文書を開いて出している実行の ID と、その文書。その回には、その文書の閉じた行を出さない。出していなければ null。
 * @param now 今の時刻(エポックからのミリ秒)。進んでいる回の時間に使う。
 */
export function RunAttempts({
  itemId,
  runs,
  queued,
  toggled,
  onToggle,
  fixLimit,
  itemStatus,
  rereviewPending,
  itemKind,
  currentPrUrl,
  originNumber,
  shownStopId,
  gate,
  now,
}: {
  itemId: string;
  runs: readonly Run[];
  queued: QueuedRequest | null;
  toggled: ReadonlyMap<string, boolean>;
  onToggle: (runId: string, open: boolean) => void;
  fixLimit: number | undefined;
  itemStatus: WorkItemStatus;
  rereviewPending?: "reply" | "relabel" | "fix" | null | undefined;
  itemKind: WorkItemKind;
  currentPrUrl: string | null;
  /** レビューの項目の、元の項目の番号。ファクトリーが作った PR のレビューでなければ null。 */
  originNumber: number | null;
  /** 入力待ちのカードが見せている止まりの ID。カードが出ていなければ null。 */
  shownStopId: string | null;
  /** 「要件の確認」「設計の確認」の節が、文書を開いて出している実行の ID と、その文書。出していなければ null。その回には、その文書の閉じた行を重ねて出さない。 */
  gate: GateShown | null;
  now: number;
}) {
  // 一番新しい回は、実行を始めていない依頼があればその回、なければ最新の実行である。既定で開くのは、その回だけ。
  const newestId = newestAttemptId(runs, queued !== null);
  return (
    <>
      {runs.length === 0 && (
        <p className="text-[15px] text-muted-foreground">
          実行はまだありません。
        </p>
      )}
      {/* 空の間は、読み上げから外す。空の並びを読み上げないため。最初の回が伸びて入れるよう、枠は残す。 */}
      <ol
        aria-label="実行の回"
        aria-hidden={(runs.length === 0 && queued === null) || undefined}
      >
        <AnimatePresence initial={false}>
          {queued !== null && (
            <QueuedAttempt
              key={QUEUED_ATTEMPT_ID}
              attempt={queuedAttemptNumber(runs)}
              request={queued}
              open={isAttemptOpen(QUEUED_ATTEMPT_ID, newestId, toggled)}
              onToggle={(open) => onToggle(QUEUED_ATTEMPT_ID, open)}
              now={now}
            />
          )}
          {runs.map((run, index) => (
            <Attempt
              key={run.id}
              itemId={itemId}
              itemKind={itemKind}
              runs={runs}
              run={run}
              newest={isNewestRun(index, queued !== null)}
              last={index === runs.length - 1}
              open={isAttemptOpen(run.id, newestId, toggled)}
              onToggle={(open) => onToggle(run.id, open)}
              fixLimit={fixLimit}
              itemStatus={itemStatus}
              rereviewPending={rereviewPending}
              currentPrUrl={currentPrUrl}
              originNumber={originNumber}
              shownStopId={shownStopId}
              gate={gate}
              now={now}
            />
          ))}
        </AnimatePresence>
      </ol>
    </>
  );
}
