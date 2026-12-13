import {
  CircleAlertIcon,
  CircleCheckIcon,
  CircleSlashIcon,
  type LucideIcon,
  MessageSquareReplyIcon,
  WrenchIcon,
} from "lucide-react";
import { memo, type ReactNode } from "react";

import { ExternalLink } from "@/client/components/external-link";
import { PathText } from "@/client/components/path-text";
import { RenderGuard } from "@/client/components/render-guard";
import { AgentMarkdown } from "@/client/features/work-items/components/agent-markdown";
import { proseHeadingClassName } from "@/client/features/work-items/components/markdown-prose";
import { sameReport } from "@/client/features/work-items/lib/investigation-result";
import { cn } from "@/client/lib/utils";
import type { ReviewReport, Run } from "@/shared/api-types";
import {
  FINDING_FIX_LABELS,
  FINDING_REPLY_LABELS,
  type FindingFixStatus,
} from "@/shared/finding-fix-text";
import {
  rereviewFacts,
  REVIEW_POST_LABEL,
  REVIEW_READS_LABEL,
  REVIEW_RERUN_LABEL,
  reviewPostFacts,
  type ReviewPostView,
  reviewReadsText,
} from "@/shared/review-post-text";
import {
  findingLocationText,
  NO_FINDINGS_TEXT,
  REVIEW_FINDING_LABEL_TEXT,
  reviewModeText,
  reviewStopReasonLabel,
  shortSha,
} from "@/shared/review-report-text";
import { REPORT_TRUNCATED_TEXT } from "@/shared/run-labels";

// 指摘の直し方の状態のアイコン。色では分けないので、アイコンと文字で示す。飾りなので、読み上げは隣の文字が担う。
const FINDING_FIX_ICONS = {
  fixing: WrenchIcon,
  fixed: CircleCheckIcon,
  declined: CircleSlashIcon,
  answered: MessageSquareReplyIcon,
  failed: CircleAlertIcon,
} as const satisfies Record<FindingFixStatus, LucideIcon>;

// 指摘の直し方の状態。印の文字と同じ行に、同じ濃さの文字で置く。
// アイコンは、文字の行に載せる(flex にしない)。flex の箱は、アイコンの下端を基準にして、文字が上にずれるため。
function FindingFixLabel({ status }: { status: FindingFixStatus }) {
  const Icon = FINDING_FIX_ICONS[status];
  return (
    <span className="font-sans font-medium text-foreground">
      <Icon
        aria-hidden="true"
        className="mr-1 inline size-3.5 align-[-0.2em]"
      />
      {FINDING_FIX_LABELS[status]}
    </span>
  );
}

// 場所の行の項目。前の項目との区切りの点を、後ろの項目と1つにして、折り返しても、点だけが行の端に残らないようにする。
function MetaItem({ children }: { children: ReactNode }) {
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
const QUOTE = "border-l-2 border-border pl-3 text-muted-foreground";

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

// 事実の1行。ファクトリーが決めた事実(方式、レビューした版など)で、エージェントの文ではない。
function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex gap-x-4">
      <dt className="w-24 shrink-0 text-muted-foreground">{label}</dt>
      <dd className="min-w-0 wrap-anywhere">{children}</dd>
    </div>
  );
}

// 見送った指摘と答えた指摘の下に出す、修正の実行が書いた文。見出しは、見送りの理由か、回答。エージェントの文なので、Markdown として出し、リンクは押せる形にしない。
// 指摘の本文と見分けるため、左に細い線を引く。色では分けない(依頼の答えと同じ字組み)。
function FixReply({ caption, reply }: { caption: string; reply: string }) {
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

/**
 * 「レビュー結果」のタブの本文。レビュー報告を、概要、指摘、確かめていないことの節に、1つの文書として組む。
 *
 * エージェントが書いた文は、GitHub に書かれる文と同じ Markdown なので、Markdown として出す(`AgentMarkdown`)。リンクは、押せる形にしない。
 * 指摘の題だけは、見出しに出す1行なので、平文のまま出す。
 * 方式、レビューした版は、ファクトリーが決めた事実なので、エージェントの文とは分けて、先頭の事実の欄に出す。
 * 動かさなかった理由は、エージェントが書いた文を含むので、事実の行には混ぜず、引用として別の行に出す。
 * 色では分けない。指摘の印は、文字で伝える。
 *
 * - 事実の欄: コードを動かしたか、動かさなかった理由(あれば、引用で)、レビューした版(先頭のコミット)、再レビューなら始まり方
 * - 概要: エージェントが書いた総評。決まった形で書けなかった報告(`unstructured`)は、書いた平文がここに入る
 * - 指摘: 1件ごとに、場所(`path:line`)、印、直し方の状態(渡した指摘だけ)、題、本文。見送った指摘には、修正の実行が書いた理由を添える。なければ「指摘はありません。」の1行
 * - 確かめていないこと: 項目がなければ、節ごと出さない
 * - 投稿: GitHub に書いたか、書いていないか、その理由。書いたレビューへのリンク(あれば)。あとから投稿できるレビューには、「GitHub に投稿する」のボタン(`postAction`)を、文の下に添える
 * - 読んだ場所: 読むだけの実行で、作業のフォルダの外を読んだか
 *
 * 報告の中身が同じ間は、描き直さない。親が、スクロールの現在地や、分ごとの時計で描き直されても、ここには届かない。
 */
export const ReviewResultView = memo(
  function ReviewResultView({
    report,
    reviewPost,
    findingFixes,
    postAction,
  }: {
    report: ReviewReport;
    reviewPost: ReviewPostView | null;
    /** 指摘ごとの、直し方の状態。状態を言えない指摘は含まない。 */
    findingFixes: Run["findingFixes"];
    /** 投稿の行の、文の下に添える操作。「GitHub に投稿する」。出さないときは null。 */
    postAction: ReactNode;
  }) {
    const post = reviewPost === null ? null : reviewPostFacts(reviewPost);
    const reads = reviewPost === null ? null : reviewReadsText(reviewPost);
    const rerun = reviewPost === null ? null : rereviewFacts(reviewPost);
    return (
      <div className="text-[15px]/relaxed">
        <dl className="mb-12 space-y-1 text-[13px]/6">
          <Fact label="方式">{reviewModeText(report)}</Fact>
          {report.stopReason !== null && (
            // 理由は、エージェントが書いた文を含む。ファクトリーが決めた方式の行とは分け、引用として出す。
            <Fact label={reviewStopReasonLabel(report)}>
              <blockquote className={QUOTE}>
                <AgentMarkdown
                  source={report.stopReason}
                  headingBase={4}
                  size="card"
                />
              </blockquote>
            </Fact>
          )}
          <Fact label="レビューした版">
            <code className="font-mono" title={report.headSha}>
              {shortSha(report.headSha)}
            </code>
          </Fact>
          {rerun !== null && (
            <Fact label={REVIEW_RERUN_LABEL}>
              {rerun.map((line) => (
                <p key={line}>{line}</p>
              ))}
            </Fact>
          )}
          {post !== null && (
            <Fact label={REVIEW_POST_LABEL}>
              {post.lines.map((line) => (
                <p key={line}>{line}</p>
              ))}
              {post.url !== null && (
                <p>
                  <ExternalLink href={post.url}>GitHub で開く</ExternalLink>
                </p>
              )}
              {postAction !== null && <div className="mt-2">{postAction}</div>}
            </Fact>
          )}
          {reads !== null && <Fact label={REVIEW_READS_LABEL}>{reads}</Fact>}
        </dl>
        <Section id="review-summary" title="概要">
          <AgentMarkdown source={report.summary} headingBase={3} />
        </Section>
        {!report.unstructured && (
          <Section id="review-findings" title="指摘">
            {report.findings.length === 0 ? (
              <p className="text-muted-foreground">{NO_FINDINGS_TEXT}</p>
            ) : (
              <ol className="space-y-8">
                {report.findings.map((finding, index) => {
                  const fix = findingFixes.find(
                    (entry) => entry.index === index,
                  );
                  return (
                    // 同じ報告からは、いつも同じ並びになるので、位置を key にしてよい。
                    <li key={`${index}-${finding.path}-${finding.title}`}>
                      <p className="font-mono text-xs/5 text-muted-foreground">
                        {finding.path === null ? (
                          <span className="font-sans">
                            {findingLocationText(finding)}
                          </span>
                        ) : (
                          <PathText text={findingLocationText(finding)} />
                        )}
                        <MetaItem>
                          <span className="font-sans font-medium text-foreground">
                            {REVIEW_FINDING_LABEL_TEXT[finding.label]}
                          </span>
                        </MetaItem>
                        {fix !== undefined && (
                          <MetaItem>
                            <FindingFixLabel status={fix.status} />
                          </MetaItem>
                        )}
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
                      {finding.body !== "" && (
                        <div className="mt-2">
                          <AgentMarkdown
                            source={finding.body}
                            headingBase={finding.title === "" ? 3 : 4}
                          />
                        </div>
                      )}
                      {fix !== undefined && "reply" in fix && (
                        <FixReply
                          caption={FINDING_REPLY_LABELS[fix.status]}
                          reply={fix.reply}
                        />
                      )}
                    </li>
                  );
                })}
              </ol>
            )}
          </Section>
        )}
        {report.unverified.length > 0 && (
          <Section id="review-unverified" title="確かめていないこと">
            <ul className="space-y-2">
              {report.unverified.map((item, index) => (
                <li
                  key={`${index}-${item}`}
                  className="relative pl-4 before:absolute before:top-[.8em] before:left-0.5 before:size-1 before:rounded-full before:bg-muted-foreground"
                >
                  <AgentMarkdown source={item} headingBase={4} size="item" />
                </li>
              ))}
            </ul>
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
    before.postAction === after.postAction &&
    sameReport(before.report, after.report),
);
