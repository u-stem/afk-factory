import { RenderGuard } from "@/client/components/render-guard";
import type { WorkItemKind } from "@/client/features/work-items/api/work-items-api";
import { AddDefectButton } from "@/client/features/work-items/components/add-defect-button";
import { ReportView } from "@/client/features/work-items/components/report-view";
import { ReviewResult } from "@/client/features/work-items/components/review-result";
import type { AuditDefectSource } from "@/client/features/work-items/lib/audit-finding-defect";
import {
  type ReportData,
  reportPlainText,
  type ResultView,
} from "@/client/features/work-items/lib/investigation-result";
import { reviewPlainText } from "@/client/features/work-items/lib/review-plain-text";
import type { ReviewReport } from "@/shared/api-types";
import {
  REVIEW_EMPTY_TEXT,
  REVIEW_UNREADABLE_TEXT,
} from "@/shared/review-report-text";
import { REPORT_UNREADABLE_TEXT } from "@/shared/run-labels";

// 報告の Markdown を描けなかったときの代わり。報告の文を、そのままの文字で出す。
// 文字の組み立ては、代わりを出すときだけ行う(要素を作るだけでは、組み立てない)。
function PlainReport({ report }: { report: ReportData }) {
  return (
    <p className="text-[15px]/relaxed wrap-anywhere whitespace-pre-wrap">
      {reportPlainText(report)}
    </p>
  );
}

// レビュー報告を描けなかったときの、代わりの文。Markdown として読まない、そのままの文字で出す。
function PlainReview({ report }: { report: ReviewReport }) {
  return (
    <p className="text-[15px]/relaxed wrap-anywhere whitespace-pre-wrap">
      {reviewPlainText(report)}
    </p>
  );
}

// 結果を出せないときの1行。読み戻せなかったときと、まだないときで文が違う。
function emptyResultText(view: "unreadable" | "empty", kind: WorkItemKind) {
  if (kind === "review") {
    return view === "unreadable" ? REVIEW_UNREADABLE_TEXT : REVIEW_EMPTY_TEXT;
  }
  return view === "unreadable"
    ? REPORT_UNREADABLE_TEXT
    : "調査結果はまだありません。";
}

// 結果のタブの本文。タブの名前が「調査結果」か「レビュー結果」なので、見出しは付けない。
// 報告がまだなければ、状況のタブの空の文と同じ形の1行だけを出す。
// 結果を読める状態(確認待ちと完了)のときだけ、報告を出す(`resultViewOf`)。やり直した後は、前の回の報告を出さない。
// `onFail` は、報告を描けず、代わりの文を出したときに、その報告の実行の ID を渡して呼ぶ。目次は、代わりの文には移る先がないので、画面が外す。
export function DetailResult({
  itemId,
  view,
  kind,
  canRetry,
  defectSource,
  onFail,
}: {
  itemId: string;
  view: ResultView;
  kind: WorkItemKind;
  /** 帯に、「やり直す」の操作があるか。レビューの結果の文が、「やり直す」でやり直せることを添えるかを決める。 */
  canRetry: boolean;
  /** 元のタスクを指せる監査だけが持つ(`auditDefectSourceOf`)。指摘に「不具合のタスクを足す」を置くのに使う。 */
  defectSource: AuditDefectSource | undefined;
  onFail: (runId: string) => void;
}) {
  if (view.kind === "review") {
    // レビュー報告も、エージェントが書いた Markdown を描く。描画が落ちても、画面全体を落とさない。
    return (
      <RenderGuard
        resetKey={view.runId}
        onFail={onFail}
        fallback={<PlainReview report={view.report} />}
      >
        <ReviewResult
          // 見せる実行が替わったら、開いている指摘を閉じた状態に戻す。
          key={view.runId}
          itemId={itemId}
          runId={view.runId}
          report={view.report}
          reviewPost={view.reviewPost}
          findingFixes={view.findingFixes}
          canRetry={canRetry}
        />
      </RenderGuard>
    );
  }
  if (view.kind === "report") {
    // 報告の Markdown の描画が落ちても、画面全体を落とさない。
    // 上の帯の「完了にする」は、報告が描けなくても押せる。
    return (
      <RenderGuard
        resetKey={view.runId}
        onFail={onFail}
        fallback={<PlainReport report={view.report} />}
      >
        <ReportView
          report={view.report}
          defect={
            defectSource === undefined
              ? undefined
              : { source: defectSource, Button: AddDefectButton }
          }
        />
      </RenderGuard>
    );
  }
  return (
    <p className="text-[15px] text-muted-foreground">
      {emptyResultText(view.kind, kind)}
    </p>
  );
}
