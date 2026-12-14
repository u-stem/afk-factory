import { ChevronRightIcon } from "lucide-react";
import { AnimatePresence, m } from "motion/react";

import { Phrases } from "@/client/components/phrases";
import type { Run } from "@/client/features/work-items/api/work-items-api";
import { CompactFinding } from "@/client/features/work-items/components/review-result-view";
import { HEIGHT_REVEAL, SIDEBAR_LABEL_TRANSITION } from "@/client/lib/motion";
import { prePrReviewLine } from "@/shared/pre-pr-review-text";
import { shortSha } from "@/shared/review-report-text";

/** 実行の PR 前のレビューの記録1件。 */
export type PrePrReview = Run["prePrReviews"][number];

// 指摘を渡さないので、直し方の状態はない。
const NO_FIX = undefined;

/**
 * 実行の回に出す、PR 前のレビュー1件。結果を1行で出し、指摘があれば、行を押して読める。
 *
 * 結果の文は、ファクトリーが決めた数と理由だけである(`prePrReviewLine`)。指摘の題と本文は、エージェントが書いた文である。
 * 開くと、レビューの結果と同じ縮めた一覧(`CompactFinding`)で出す。場所、印、題を1行に出し、本文は、行を押すと開く。
 * 本文は、レビューの結果と同じ安全な Markdown の経路で出す。リンクは押せる形にしない。
 * 指摘がないレビュー、見送り、失敗は、文だけを出し、押せない。開く先がないため。
 * 先頭のコミットは、同じ回に記録が2つ以上あるとき(`showHead`)だけ、行の後ろに添える。
 * 開閉の状態は、呼ぶ側が持つ。
 */
export function PrePrReviewView({
  review,
  showHead,
  bodyId,
  open,
  onToggle,
  openFindings,
  onToggleFinding,
}: {
  review: PrePrReview;
  /** 先頭のコミットを添えるか。 */
  showHead: boolean;
  /** 指摘の一覧の `id`。ボタンの `aria-controls` が指す。呼ぶ側が、ページの中で重ならない値を渡す。 */
  bodyId: string;
  /** 指摘の一覧が開いているか。 */
  open: boolean;
  onToggle: () => void;
  /** 開いている指摘の、報告の中での位置。 */
  openFindings: ReadonlySet<number>;
  /** 指摘の行を押したときに、その位置を渡して呼ぶ。 */
  onToggleFinding: (index: number) => void;
}) {
  const findings = review.report?.findings ?? [];
  const line = (
    <span className="min-w-0 flex-1 text-sm/5 text-pretty">
      <Phrases text={prePrReviewLine(review)} />
      {showHead && (
        <span className="ml-2 font-mono text-xs text-muted-foreground">
          {shortSha(review.headSha)}
        </span>
      )}
    </span>
  );
  if (findings.length === 0) {
    return <div className="-mx-2 flex px-2 py-2">{line}</div>;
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
      {/* `aria-controls` の先は、閉じている間も残す。 */}
      <div id={bodyId}>
        <AnimatePresence initial={false}>
          {open && (
            <m.div
              key="findings"
              // はみ出しは切るが、切る縁を外へ広げ、リンクのフォーカスの輪を切らない。
              className="overflow-clip [overflow-clip-margin:4px]"
              initial={{ height: 0, opacity: 0 }}
              animate={{ height: "auto", opacity: 1 }}
              exit={{ height: 0, opacity: 0 }}
              transition={HEIGHT_REVEAL}
            >
              <ol className="space-y-1 pt-1">
                {findings.map((finding, index) => (
                  // 同じ報告からは、いつも同じ並びになるので、位置を key にしてよい。
                  <li key={`${index}-${finding.path}-${finding.title}`}>
                    <CompactFinding
                      finding={finding}
                      fix={NO_FIX}
                      open={openFindings.has(index)}
                      onToggle={() => onToggleFinding(index)}
                    />
                  </li>
                ))}
              </ol>
            </m.div>
          )}
        </AnimatePresence>
      </div>
    </div>
  );
}
