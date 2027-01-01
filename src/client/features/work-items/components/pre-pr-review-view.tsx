import { ChevronRightIcon } from "lucide-react";
import { AnimatePresence, m } from "motion/react";
import type { ReactNode } from "react";

import { AgentMarkdown } from "@/client/components/agent-markdown";
import { RenderGuard } from "@/client/components/render-guard";
import { WrappedText } from "@/client/components/wrapped-text";
import {
  type FindingItem,
  FindingList,
} from "@/client/features/work-items/components/finding-list";
import { LimitPlaceNote } from "@/client/features/work-items/components/limit-place-note";
import {
  FindingBody,
  opensFinding,
  UnverifiedList,
} from "@/client/features/work-items/components/review-result-view";
import { HEIGHT_REVEAL, SIDEBAR_LABEL_TRANSITION } from "@/client/lib/motion";
import type { ReviewFinding } from "@/shared/api-types";
import {
  PRE_PR_REVIEW_WHOLE_TEXT,
  type PrePrFindingFix,
  prePrFindingFixes,
  prePrReviewLimitPlaceText,
  prePrReviewLine,
  type PrePrReviewView,
} from "@/shared/pre-pr-review-text";
import { findingLocationText, shortSha } from "@/shared/review-report-text";
import { REPORT_TRUNCATED_TEXT } from "@/shared/run-labels";

// 開いた中身の節の名前。文字を小さく、薄くして、本文と見分ける(修正の実行の文の名前と同じ字組み)。
function Caption({ children }: { children: ReactNode }) {
  return <p className="text-xs text-muted-foreground">{children}</p>;
}

// 報告の指摘を、一覧の行にする。開くと、指摘の本文と、直した結果の文を読める。
function findingItemsOf(
  findings: readonly ReviewFinding[],
  fixes: readonly PrePrFindingFix[],
): readonly FindingItem[] {
  return findings.map((finding, index) => {
    const fix = fixes[index];
    return {
      // 同じ報告からは、いつも同じ並びになるので、位置を鍵にしてよい。
      key: `${index}`,
      title: finding.title,
      label: finding.label,
      depth: finding.depth,
      location: finding.path === null ? null : findingLocationText(finding),
      status: fix?.status ?? null,
      alerts: [],
      body: opensFinding(finding, fix) ? (
        <FindingBody finding={finding} fix={fix} headingBase={4} size="card" />
      ) : null,
    };
  });
}

/**
 * 実行の回に出す、PR 前のレビュー1件。結果を1行で出し、報告があれば、行を押して読める。
 *
 * 結果の文は、ファクトリーが決めた数と理由だけである(`prePrReviewLine`)。概要と指摘の題と本文は、エージェントが書いた文である。
 * 開くと、概要、指摘の一覧、確かめていないこと、確かめたことの順に出す。指摘は、修正の実行に頼んだ指摘と同じ一覧(`FindingList`)で出す。題と、重さと場所を出し、本文は、行を押すと開く。
 * 文は、レビューの結果と同じ安全な Markdown の経路で出す。リンクは押せる形にしない。
 * 指摘は、直した結果(`fix`)があれば、行の左端のアイコンで、1件ずつの扱い(修正済み、見送り、回答済み、未修正)を示す。開くと、直した内容、見送りの理由、回答、直せなかった理由を読める。
 * 結果の1行は、直した件数と、直していない件数を言う(`prePrReviewLine`)。
 * 指摘がない報告でも、概要と確かめていないことがあるので、開ける。
 * 見送りと失敗は、報告がないので、文だけを出し、押せない。開く先がないため。
 * 指摘の場所がないときは、「変更全体」と言う(まだ PR がない)。
 * 先頭のコミットは、同じ回に記録が2つ以上あるとき(`showHead`)だけ、行の後ろに添える。
 * 開閉の状態は、呼ぶ側が持つ。
 */
export function PrePrReviewRow({
  review,
  showHead,
  bodyId,
  open,
  onToggle,
  openFindings,
  onToggleFinding,
}: {
  review: PrePrReviewView;
  /** 先頭のコミットを添えるか。 */
  showHead: boolean;
  /** 開く中身の `id`。ボタンの `aria-controls` が指す。呼ぶ側が、ページの中で重ならない値を渡す。 */
  bodyId: string;
  /** 中身が開いているか。 */
  open: boolean;
  onToggle: () => void;
  /** 開いている指摘の鍵(`FindingItem` の `key`)。 */
  openFindings: ReadonlySet<string>;
  /** 指摘の行を押したときに、その鍵を渡して呼ぶ。 */
  onToggleFinding: (key: string) => void;
}) {
  const { report } = review;
  const line = (
    <span className="min-w-0 flex-1 text-sm/5 text-pretty">
      <WrappedText text={prePrReviewLine(review)} />
      {showHead && (
        <span className="ml-2 font-mono text-xs text-muted-foreground">
          {shortSha(review.headSha)}
        </span>
      )}
    </span>
  );
  // 押せる行の中には入れない。行の名前の読み上げが、長くなりすぎるため。
  const place = <LimitPlaceNote text={prePrReviewLimitPlaceText(review)} />;
  if (report === null) {
    return (
      <div className="py-2">
        <div className="flex">{line}</div>
        {place}
      </div>
    );
  }
  return (
    <div>
      <div className="-mx-2">
        <button
          type="button"
          aria-expanded={open}
          aria-controls={bodyId}
          onClick={onToggle}
          className="group/row flex w-full items-start gap-2 rounded-md px-2 py-2 text-left transition-[background-color] outline-none hover:bg-accent/60 focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:ring-inset active:bg-accent"
        >
          {line}
          {/* 開くと下を向く。動きを減らす設定では、回る動きは MotionConfig がすぐ終わらせる。 */}
          <m.span
            aria-hidden="true"
            className="inline-flex h-5 shrink-0 items-center text-muted-foreground"
            initial={false}
            animate={{ rotate: open ? 90 : 0 }}
            transition={SIDEBAR_LABEL_TRANSITION}
          >
            <ChevronRightIcon className="size-4" />
          </m.span>
        </button>
      </div>
      {place}
      {/* `aria-controls` の先は、閉じている間も残す。 */}
      <div id={bodyId}>
        <AnimatePresence initial={false}>
          {open && (
            <m.div
              key="report"
              // はみ出しは切るが、切る縁を外へ広げ、リンクのフォーカスの輪を切らない。
              className="overflow-clip [overflow-clip-margin:4px]"
              initial={{ height: 0, opacity: 0 }}
              animate={{ height: "auto", opacity: 1 }}
              exit={{ height: 0, opacity: 0 }}
              transition={HEIGHT_REVEAL}
            >
              <div className="space-y-3 pt-1 pb-2">
                <div>
                  <Caption>概要</Caption>
                  <div className="mt-0.5">
                    <RenderGuard
                      resetKey={report.summary}
                      fallback={
                        <p className="text-sm/relaxed wrap-anywhere whitespace-pre-wrap">
                          {report.summary}
                        </p>
                      }
                    >
                      <AgentMarkdown
                        source={report.summary}
                        headingBase={4}
                        size="card"
                      />
                    </RenderGuard>
                  </div>
                </div>
                {report.findings.length > 0 && (
                  <div>
                    <Caption>指摘</Caption>
                    <div className="mt-1">
                      <FindingList
                        items={findingItemsOf(
                          report.findings,
                          prePrFindingFixes(review.fix),
                        )}
                        summed={false}
                        whole={PRE_PR_REVIEW_WHOLE_TEXT}
                        opened={openFindings}
                        onToggle={onToggleFinding}
                      />
                    </div>
                  </div>
                )}
                {report.unverified.length > 0 && (
                  <div>
                    <Caption>確認していないこと</Caption>
                    <div className="mt-1">
                      <UnverifiedList items={report.unverified} />
                    </div>
                  </div>
                )}
                {report.checked.length > 0 && (
                  <div>
                    <Caption>確認したこと</Caption>
                    <div className="mt-1">
                      <UnverifiedList items={report.checked} />
                    </div>
                  </div>
                )}
                {report.truncated && (
                  <p className="text-sm text-muted-foreground">
                    {REPORT_TRUNCATED_TEXT}
                  </p>
                )}
              </div>
            </m.div>
          )}
        </AnimatePresence>
      </div>
    </div>
  );
}
