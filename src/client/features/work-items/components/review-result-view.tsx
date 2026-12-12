import { memo, type ReactNode } from "react";

import { ExternalLink } from "@/client/components/external-link";
import { PathText } from "@/client/components/path-text";
import { AgentMarkdown } from "@/client/features/work-items/components/agent-markdown";
import { proseHeadingClassName } from "@/client/features/work-items/components/markdown-prose";
import { sameReport } from "@/client/features/work-items/lib/investigation-result";
import { cn } from "@/client/lib/utils";
import type { ReviewReport } from "@/shared/api-types";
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
  REVIEW_SEVERITY_LABELS,
  reviewModeText,
  reviewStopReasonLabel,
  shortSha,
} from "@/shared/review-report-text";
import { REPORT_TRUNCATED_TEXT } from "@/shared/run-labels";
import { issueReference } from "@/shared/source-label";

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

// 事実の1行。ファクトリーが決めた事実(方式、レビューした版、PR)で、エージェントの文ではない。
function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex gap-x-4">
      <dt className="w-24 shrink-0 text-muted-foreground">{label}</dt>
      <dd className="min-w-0 wrap-anywhere">{children}</dd>
    </div>
  );
}

/**
 * 「レビュー結果」のタブの本文。レビュー報告を、概要、指摘、確かめていないことの節に、1つの文書として組む。
 *
 * エージェントが書いた文は、GitHub に書かれる文と同じ Markdown なので、Markdown として出す(`AgentMarkdown`)。リンクは、押せる形にしない。
 * 指摘の題だけは、見出しに出す1行なので、平文のまま出す。
 * 方式、レビューした版、PR は、ファクトリーが決めた事実なので、エージェントの文とは分けて、先頭の事実の欄に出す。
 * 動かさなかった理由は、エージェントが書いた文を含むので、事実の行には混ぜず、引用として別の行に出す。
 * 色では分けない。指摘の重さは、文字で伝える。
 *
 * - 事実の欄: コードを動かしたか、動かさなかった理由(あれば、引用で)、レビューした版(先頭のコミット)、再レビューなら始まり方、PR へのリンク
 * - 概要: エージェントが書いた総評。決まった形で書けなかった報告(`unstructured`)は、書いた平文がここに入る
 * - 指摘: 1件ごとに、場所(`path:line`)、重さ、題、本文。なければ「指摘はありません。」の1行
 * - 確かめていないこと: 項目がなければ、節ごと出さない
 * - 投稿: GitHub に書いたか、書いていないか、その理由。書いたレビューへのリンク(あれば)
 * - 読んだ場所: 読むだけの実行で、作業のフォルダの外を読んだか
 *
 * 報告の中身が同じ間は、描き直さない。親が、スクロールの現在地や、分ごとの時計で描き直されても、ここには届かない。
 */
export const ReviewResultView = memo(
  function ReviewResultView({
    report,
    reviewPost,
    pullRequest,
  }: {
    report: ReviewReport;
    reviewPost: ReviewPostView | null;
    pullRequest: {
      readonly repository: string;
      readonly number: number;
      readonly url: string;
    } | null;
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
            </Fact>
          )}
          {reads !== null && <Fact label={REVIEW_READS_LABEL}>{reads}</Fact>}
          {pullRequest !== null && (
            <Fact label="PR">
              <ExternalLink href={pullRequest.url}>
                {issueReference(pullRequest)}
              </ExternalLink>
            </Fact>
          )}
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
                {report.findings.map((finding, index) => (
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
                      <span aria-hidden="true" className="px-1.5">
                        ·
                      </span>
                      <span className="sr-only">、</span>
                      <span className="font-sans font-medium whitespace-nowrap text-foreground">
                        {REVIEW_SEVERITY_LABELS[finding.severity]}
                      </span>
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
                  </li>
                ))}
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
    before.pullRequest?.url === after.pullRequest?.url &&
    JSON.stringify(before.reviewPost) === JSON.stringify(after.reviewPost) &&
    sameReport(before.report, after.report),
);
