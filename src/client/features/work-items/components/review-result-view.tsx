import {
  ChevronRightIcon,
  CircleAlertIcon,
  CircleCheckIcon,
  CircleQuestionMarkIcon,
  CircleSlashIcon,
  type LucideIcon,
  MessageSquareReplyIcon,
  WrenchIcon,
} from "lucide-react";
import { AnimatePresence, m } from "motion/react";
import { memo, type ReactNode, useId } from "react";

import {
  AgentMarkdown,
  type HeadingBase,
} from "@/client/components/agent-markdown";
import { ExternalLink } from "@/client/components/external-link";
import { proseHeadingClassName } from "@/client/components/markdown-prose";
import { PathText } from "@/client/components/path-text";
import { Phrases } from "@/client/components/phrases";
import { RenderGuard } from "@/client/components/render-guard";
import { sameReport } from "@/client/features/work-items/lib/investigation-result";
import { HEIGHT_REVEAL, SIDEBAR_LABEL_TRANSITION } from "@/client/lib/motion";
import { cn } from "@/client/lib/utils";
import type { ReviewReport, Run } from "@/shared/api-types";
import {
  FINDING_FIX_LABELS,
  FINDING_REPLY_LABELS,
  type FindingFixStatus,
} from "@/shared/finding-fix-text";
import {
  PRE_PR_FINDING_REPLY_LABELS,
  PRE_PR_UNCONFIRMED_LABEL,
  PRE_PR_UNFIXED_LABEL,
  type PrePrFindingFix,
} from "@/shared/pre-pr-review-text";
import {
  reviewPostLine,
  type ReviewPostView,
  reviewReadsNote,
  reviewUnreadFilesNote,
} from "@/shared/review-post-text";
import {
  findingLocationText,
  NO_FINDINGS_TEXT,
  REVIEW_FINDING_DEPTH_TEXT,
  REVIEW_FINDING_LABEL_TEXT,
  REVIEW_REPORT_HEADINGS,
} from "@/shared/review-report-text";
import { REPORT_TRUNCATED_TEXT } from "@/shared/run-labels";

// 指摘の直し方の状態。PR を出した後に、修正の実行が直した指摘の状態(`FindingFixStatus`)と、
// PR を出す前に、実装のセッションが直した指摘の状態(`PrePrFindingFix`)を、同じ行に出す。後者だけが、直せなかった(`unfixed`)を持つ。
type ShownFixStatus = FindingFixStatus | PrePrFindingFix["status"];

// 指摘の直し方の状態のアイコン。色では分けないので、アイコンと文字で示す。飾りなので、読み上げは隣の文字が担う。
const FINDING_FIX_ICONS = {
  fixing: WrenchIcon,
  fixed: CircleCheckIcon,
  declined: CircleSlashIcon,
  answered: MessageSquareReplyIcon,
  failed: CircleAlertIcon,
  unfixed: CircleAlertIcon,
  unconfirmed: CircleQuestionMarkIcon,
} as const satisfies Record<ShownFixStatus, LucideIcon>;

// 指摘の直し方の状態の表示名。
const SHOWN_FIX_LABELS = {
  ...FINDING_FIX_LABELS,
  unfixed: PRE_PR_UNFIXED_LABEL,
  unconfirmed: PRE_PR_UNCONFIRMED_LABEL,
} as const satisfies Record<ShownFixStatus, string>;

// 指摘の下に出す、修正の実行か実装のセッションが書いた文の見出し。文を持つ状態の見出しを、すべて持つ。
const SHOWN_REPLY_LABELS = {
  ...FINDING_REPLY_LABELS,
  ...PRE_PR_FINDING_REPLY_LABELS,
} as const;

// 指摘の直し方の状態。印の文字と同じ行に、同じ濃さの文字で置く。
// アイコンは、文字の行に載せる(flex にしない)。flex の箱は、アイコンの下端を基準にして、文字が上にずれるため。
function FindingFixLabel({ status }: { status: ShownFixStatus }) {
  const Icon = FINDING_FIX_ICONS[status];
  return (
    <span className="font-sans font-medium text-foreground">
      <Icon
        aria-hidden="true"
        className="mr-1 inline size-3.5 align-[-0.2em]"
      />
      {SHOWN_FIX_LABELS[status]}
    </span>
  );
}

// 場所の行の項目。前の項目との区切りの点を、後ろの項目と1つにして、折り返しても、点だけが行の端に残らないようにする。
export function MetaItem({ children }: { children: ReactNode }) {
  return (
    <span className="whitespace-nowrap">
      <span aria-hidden="true" className="px-1.5">
        ·
      </span>
      <span className="sr-only">、</span>
      {children}
    </span>
  );
}

// 引用の字組み。エージェントの文を、事実の欄で、ファクトリーの文と見分けるために、線を引く。

// 節の見出し(h2)。説明の `##` と同じ字組み。節の間は、節を囲む要素が取る。
function SectionHeading({ id, children }: { id: string; children: string }) {
  return (
    <h2 id={id} className={cn(proseHeadingClassName(2), "mt-0")}>
      {children}
    </h2>
  );
}

function Section({
  id,
  title,
  children,
}: {
  id: string;
  title: string;
  children: ReactNode;
}) {
  return (
    <section aria-labelledby={id} className="mt-12 first:mt-0">
      <SectionHeading id={id}>{title}</SectionHeading>
      {children}
    </section>
  );
}

// 見送った指摘と答えた指摘の下に出す、修正の実行が書いた文。見出しは、見送りの理由か、回答。エージェントの文なので、Markdown として出し、リンクは押せる形にしない。
// 指摘の本文と見分けるため、左に細い線を引く。色では分けない(依頼の答えと同じ字組み)。
export function FixReply({
  caption,
  reply,
}: {
  caption: string;
  reply: string;
}) {
  return (
    <div className="mt-3 border-l-2 border-border pl-3 dark:border-muted-foreground/30">
      <p className="text-xs text-muted-foreground">{caption}</p>
      <div className="mt-0.5">
        <RenderGuard
          resetKey={reply}
          fallback={
            <p className="text-sm/relaxed wrap-anywhere whitespace-pre-wrap">
              {reply}
            </p>
          }
        >
          <AgentMarkdown source={reply} headingBase={4} size="card" />
        </RenderGuard>
      </div>
    </div>
  );
}

type ReviewFinding = ReviewReport["findings"][number];

type FindingFix = Run["findingFixes"][number] | PrePrFindingFix;

// 指摘の場所の行の中身。場所、印、直し方の状態(渡した指摘だけ)を、点で区切って並べる。包む要素は、呼ぶ側が決める。
function FindingMeta({
  finding,
  fix,
  whole,
}: {
  finding: ReviewFinding;
  fix: FindingFix | undefined;
  whole: string | undefined;
}) {
  return (
    <>
      {finding.path === null ? (
        <span className="font-sans">{findingLocationText(finding, whole)}</span>
      ) : (
        <PathText text={findingLocationText(finding, whole)} />
      )}
      <MetaItem>
        <span className="font-sans font-medium text-foreground">
          {REVIEW_FINDING_LABEL_TEXT[finding.label]}
        </span>
      </MetaItem>
      {finding.depth !== null && (
        <MetaItem>
          <span className="font-sans">
            {REVIEW_FINDING_DEPTH_TEXT[finding.depth]}
          </span>
        </MetaItem>
      )}
      {fix !== undefined && (
        <MetaItem>
          <FindingFixLabel status={fix.status} />
        </MetaItem>
      )}
    </>
  );
}

// 指摘の本文と、見送った指摘と答えた指摘の下の、修正の実行が書いた文。
// `headingBase` は、本文の中の見出しの、いちばん上の段。指摘の見出しの、すぐ下の段から始める。
function FindingBody({
  finding,
  fix,
  headingBase,
}: {
  finding: ReviewFinding;
  fix: FindingFix | undefined;
  headingBase: HeadingBase;
}) {
  return (
    <>
      {finding.body !== "" && (
        <div className="mt-2">
          <AgentMarkdown source={finding.body} headingBase={headingBase} />
        </div>
      )}
      {finding.checked.length > 0 && (
        <div className="mt-3">
          <p className="text-xs text-muted-foreground">
            {REVIEW_REPORT_HEADINGS.checked}
          </p>
          <div className="mt-1">
            <UnverifiedList items={finding.checked} />
          </div>
        </div>
      )}
      {fix !== undefined && "reply" in fix && (
        <FixReply caption={SHOWN_REPLY_LABELS[fix.status]} reply={fix.reply} />
      )}
    </>
  );
}

// 縮めた一覧の行を、押して開けるか。本文か、確かめたことか、修正の実行の文(見送りの理由と回答)があるときだけ、開ける。
function opensFinding(finding: ReviewFinding, fix: FindingFix | undefined) {
  return (
    finding.body !== "" ||
    finding.checked.length > 0 ||
    (fix !== undefined && "reply" in fix)
  );
}

// 縮めた一覧の、指摘1件の行。場所、印、直し方の状態と、題を、1つの見出しの行に出す。
// 行のどこを押しても開閉する。開くと、本文と、修正の実行の文が、高さごと出る。
// 開く先がない行(本文も、確かめたことも、修正の実行の文もない指摘)は、押せない行として、文字だけを出す。
// 見送りと回答の状態は、閉じた行にも出る。開くと読める文があると、閉じたままで分かるため。
// 開く矢印は右端に置き、いつも見せる(状況のタブの回と同じ)。行の字の位置を動かさない。開く先のない行には、矢印を出さない。
// フォーカスの輪は、行の内側に描く(`ring-inset`)。外の箱に切られないため。
// 開いたときと読み直したときは、元からある中身を動かさない(外の `AnimatePresence` の `initial={false}`)。
export function CompactFinding({
  finding,
  fix,
  whole,
  open,
  onToggle,
}: {
  finding: ReviewFinding;
  fix: FindingFix | undefined;
  /** パスのない指摘の場所の言葉。省くと「PR 全体」(`findingLocationText`)。 */
  whole?: string | undefined;
  open: boolean;
  onToggle: () => void;
}) {
  const bodyId = useId();
  const heading = (
    <>
      <span className="block font-mono text-xs/5 text-muted-foreground">
        <FindingMeta finding={finding} fix={fix} whole={whole} />
      </span>
      {finding.title !== "" && (
        <span className="mt-0.5 block text-[15px]/6 font-medium text-pretty wrap-anywhere text-foreground">
          {finding.title}
        </span>
      )}
    </>
  );
  if (!opensFinding(finding, fix)) {
    return (
      <div className="-mx-2 px-2 py-2">
        <h3>{heading}</h3>
      </div>
    );
  }
  return (
    <div>
      <h3 className="-mx-2">
        <button
          type="button"
          aria-expanded={open}
          aria-controls={bodyId}
          onClick={onToggle}
          className="group/row flex w-full items-start gap-2 rounded-md px-2 py-2 text-left transition-[background-color] outline-none hover:bg-accent/60 focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:ring-inset active:bg-accent"
        >
          <span className="min-w-0 flex-1">{heading}</span>
          {/* 開くと下を向く。動きを減らす設定では、回る動きは MotionConfig がすぐ終わらせる。 */}
          <m.span
            aria-hidden="true"
            className="mt-0.5 inline-flex shrink-0 text-muted-foreground"
            initial={false}
            animate={{ rotate: open ? 90 : 0 }}
            transition={SIDEBAR_LABEL_TRANSITION}
          >
            <ChevronRightIcon className="size-4" />
          </m.span>
        </button>
      </h3>
      {/* `aria-controls` の先は、閉じている間も残す。 */}
      <div id={bodyId}>
        <AnimatePresence initial={false}>
          {open && (
            <m.div
              key="body"
              // はみ出しは切るが、切る縁を外へ広げ、リンクのフォーカスの輪を切らない。
              className="overflow-clip [overflow-clip-margin:4px]"
              initial={{ height: 0, opacity: 0 }}
              animate={{ height: "auto", opacity: 1 }}
              exit={{ height: 0, opacity: 0 }}
              transition={HEIGHT_REVEAL}
            >
              <div className="pb-3">
                {/* 行の見出しは、題がなくても、いつも h3 である。本文の見出しは h4 から始める。 */}
                <FindingBody finding={finding} fix={fix} headingBase={4} />
              </div>
            </m.div>
          )}
        </AnimatePresence>
      </div>
    </div>
  );
}

/**
 * 「確かめていないこと」と「確かめたこと」の項目の並び。項目は、エージェントが書いた文なので、Markdown として出す。
 *
 * @param props `items` は、項目の文。
 */
export function UnverifiedList({ items }: { items: readonly string[] }) {
  return (
    <ul className="space-y-2">
      {items.map((item, index) => (
        <li
          key={`${index}-${item}`}
          className="relative pl-4 before:absolute before:top-[.8em] before:left-0.5 before:size-1 before:rounded-full before:bg-muted-foreground"
        >
          <AgentMarkdown source={item} headingBase={4} size="item" />
        </li>
      ))}
    </ul>
  );
}

/**
 * 「レビュー結果」のタブの本文。レビュー報告を、概要、指摘、確かめていないこと、確かめたことの節に、1つの文書として組む。
 *
 * エージェントが書いた文は、GitHub に書かれる文と同じ Markdown なので、Markdown として出す(`AgentMarkdown`)。リンクは、押せる形にしない。
 * 指摘の題だけは、見出しに出す1行なので、平文のまま出す。
 * 先頭に出すのは、ふつうでないことだけである。方式とレビューした版は、GitHub に書いたレビューの本文にあるので、ここには出さない。
 * 色では分けない。指摘の印は、文字で伝える。
 *
 * - 概要: エージェントが書いた総評。決まった形で書けなかった報告(`unstructured`)は、書いた平文がここに入る
 * - 指摘: 1件ごとに、場所(`path:line`)、印、直し方の状態(渡した指摘だけ)、題、本文、確かめたこと(あるときだけ)。見送った指摘には、修正の実行が書いた理由を添える。なければ「指摘はありません。」の1行
 * - 確かめていないこと、確かめたこと: 項目がなければ、節ごと出さない
 * - 投稿: GitHub に書いていないとき(まだ、頼んだ、止めた、失敗、下書き)だけ、その文を出す。書いたときは何も出さない。あとから投稿できるレビューには、「GitHub に投稿する」のボタン(`postAction`)を、文の下に添える
 *   - 結果のタブには「投稿」のラベルがないので、文は、GitHub か投稿を名指しして、文だけで読める
 *   - 「やり直す」でやり直せることは、やり直せるとき(`canRetry`)だけ、文の次の行に添える
 * - 読んだ場所: 作業のフォルダの外を読んだ(読んだかどうか分からない)ときだけ、注意の一文を出す。読んだ場所のために投稿を止めたときは、止めた文が言っているので出さない
 * - 読まなかったファイル: PR で変わったファイルのうち、ファクトリーが差分を返していないものがあるときだけ、一文と、パスの一覧を出す(`reviewUnreadFilesNote`)。縮めて出すときも出す
 *
 * 先頭の文は、文節の切れ目でだけ折り返す(`Phrases`)。
 *
 * 縮めて出すか(`compact`)は、呼ぶ側が決める。GitHub に送られているとき(`reviewIsOnGithub`)に、縮める。
 * 概要、確かめていないこと、確かめたことは、GitHub のレビューにあり、リンクが投稿の行にあるので、出さない。
 * 指摘は、1件1行の一覧にし(場所、印、直し方の状態、題)、本文と、修正の実行の文は、行を押すと、その場で開く。
 * 開いているかは、呼ぶ側が持つ(`openFindings`、`onToggleFinding`)。見せる実行が替わったら、呼ぶ側が持ち直す。
 * 送られていないとき(投稿していない、書けなかった、止めた、下書き)は、すべてを出す。
 *
 * 報告の中身が同じ間は、描き直さない。親が、スクロールの現在地や、分ごとの時計で描き直されても、ここには届かない。
 */
export const ReviewResultView = memo(
  function ReviewResultView({
    report,
    reviewPost,
    findingFixes,
    compact,
    openFindings,
    onToggleFinding,
    postAction,
    canRetry,
  }: {
    report: ReviewReport;
    reviewPost: ReviewPostView | null;
    /** 指摘ごとの、直し方の状態。状態を言えない指摘は含まない。 */
    findingFixes: Run["findingFixes"];
    /** 縮めて出すか。呼ぶ側が決める(`reviewIsOnGithub`)。開いている間に、送った状態に変わっても、並びが替わらないよう、呼ぶ側が、開いたときの値を持つ。 */
    compact: boolean;
    /** 縮めた一覧で、開いている指摘の、報告の中での位置。 */
    openFindings: ReadonlySet<number>;
    /** 縮めた一覧の指摘を押したときに、その位置を渡して呼ぶ。 */
    onToggleFinding: (index: number) => void;
    /** 投稿の行の、文の下に添える操作。「GitHub に投稿する」。出さないときは null。 */
    postAction: ReactNode;
    /** 読む人が、項目を「やり直す」で、やり直せるか。止まった投稿の文に、「やり直す」でやり直せることを添えるかを決める。 */
    canRetry: boolean;
  }) {
    const post =
      reviewPost === null ? null : reviewPostLine(reviewPost, canRetry);
    const readsNote = reviewPost === null ? null : reviewReadsNote(reviewPost);
    const unread =
      reviewPost === null ? null : reviewUnreadFilesNote(reviewPost);
    const hasHead =
      (post !== null && (post.lines.length > 0 || post.url !== null)) ||
      postAction !== null ||
      readsNote !== null ||
      unread !== null;
    return (
      <div className="text-[15px]/relaxed">
        {hasHead && (
          // 先頭に出すのは、ふつうでないことだけである。ふつうの場合(読んだ場所は中だけ、GitHub に送った)は、何も出さない。
          // 方式とレビューした版は、GitHub に書いたレビューの本文にある。
          <div className="mb-12 space-y-3">
            {post !== null &&
              post.lines.map((line) => (
                <p key={line} className="text-[15px]/relaxed">
                  <Phrases text={line} />
                </p>
              ))}
            {post !== null && post.url !== null && (
              <p className="text-[13px]/6">
                <ExternalLink href={post.url}>GitHub で開く</ExternalLink>
              </p>
            )}
            {postAction !== null && <div>{postAction}</div>}
            {readsNote !== null && (
              <p className="text-[13px]/6 text-muted-foreground">
                <Phrases text={readsNote} />
              </p>
            )}
            {unread !== null && (
              <div className="space-y-1">
                <p className="text-[15px]/relaxed">
                  <Phrases text={unread.sentence} />
                </p>
                <ul
                  aria-label="差分を読まなかったファイル"
                  className="space-y-0.5 text-[13px]/6"
                >
                  {unread.files.map((file) => (
                    <li key={file} className="font-mono">
                      <PathText text={file} />
                    </li>
                  ))}
                  {unread.omitted > 0 && (
                    <li className="text-muted-foreground">
                      ほか{unread.omitted}件
                    </li>
                  )}
                </ul>
              </div>
            )}
          </div>
        )}
        {!compact && (
          <Section id="review-summary" title={REVIEW_REPORT_HEADINGS.summary}>
            <AgentMarkdown source={report.summary} headingBase={3} />
          </Section>
        )}
        {!report.unstructured && (
          <Section id="review-findings" title={REVIEW_REPORT_HEADINGS.findings}>
            {report.findings.length === 0 ? (
              <p className="text-muted-foreground">{NO_FINDINGS_TEXT}</p>
            ) : (
              <ol className={compact ? "space-y-1" : "space-y-8"}>
                {report.findings.map((finding, index) => {
                  const fix = findingFixes.find(
                    (entry) => entry.index === index,
                  );
                  return (
                    // 同じ報告からは、いつも同じ並びになるので、位置を key にしてよい。
                    <li key={`${index}-${finding.path}-${finding.title}`}>
                      {compact ? (
                        <CompactFinding
                          finding={finding}
                          fix={fix}
                          open={openFindings.has(index)}
                          onToggle={() => onToggleFinding(index)}
                        />
                      ) : (
                        <>
                          <p className="font-mono text-xs/5 text-muted-foreground">
                            <FindingMeta
                              finding={finding}
                              fix={fix}
                              whole={undefined}
                            />
                          </p>
                          {finding.title !== "" && (
                            <h3
                              className={cn(
                                proseHeadingClassName(3),
                                "mt-1 text-pretty wrap-anywhere",
                              )}
                            >
                              {finding.title}
                            </h3>
                          )}
                          <FindingBody
                            finding={finding}
                            fix={fix}
                            headingBase={finding.title === "" ? 3 : 4}
                          />
                        </>
                      )}
                    </li>
                  );
                })}
              </ol>
            )}
          </Section>
        )}
        {!compact && report.unverified.length > 0 && (
          <Section
            id="review-unverified"
            title={REVIEW_REPORT_HEADINGS.unverified}
          >
            <UnverifiedList items={report.unverified} />
          </Section>
        )}
        {!compact && report.checked.length > 0 && (
          <Section id="review-checked" title={REVIEW_REPORT_HEADINGS.checked}>
            <UnverifiedList items={report.checked} />
          </Section>
        )}
        {report.truncated && (
          <p className="mt-12 text-muted-foreground">{REPORT_TRUNCATED_TEXT}</p>
        )}
      </div>
    );
  },
  (before, after) =>
    JSON.stringify(before.reviewPost) === JSON.stringify(after.reviewPost) &&
    JSON.stringify(before.findingFixes) ===
      JSON.stringify(after.findingFixes) &&
    before.compact === after.compact &&
    before.openFindings === after.openFindings &&
    before.onToggleFinding === after.onToggleFinding &&
    before.postAction === after.postAction &&
    before.canRetry === after.canRetry &&
    sameReport(before.report, after.report),
);
