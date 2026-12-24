import type { ReviewReport } from "@/shared/api-types";
import {
  findingLocationText,
  NO_FINDINGS_TEXT,
  REVIEW_FINDING_DEPTH_TEXT,
  REVIEW_FINDING_LABEL_TEXT,
  REVIEW_REPORT_HEADINGS,
  reviewStopReasonLabel,
} from "@/shared/review-report-text";

/**
 * レビュー報告を、Markdown として読まない、そのままの文字にする。
 *
 * 報告の描画が落ちたときの、代わりの文である。エージェントが書いた文は、書かれたまま出す。
 * 節は、止めた理由、概要、指摘、確かめていないこと、確かめたことの順で、空の節は出さない。
 *
 * @param report レビュー報告。
 */
export function reviewPlainText(report: ReviewReport): string {
  const findings = report.findings.map((finding) =>
    [
      [
        findingLocationText(finding),
        REVIEW_FINDING_LABEL_TEXT[finding.label],
        ...(finding.depth === null
          ? []
          : [REVIEW_FINDING_DEPTH_TEXT[finding.depth]]),
      ].join(" "),
      finding.title,
      finding.body.trim(),
      ...finding.checked.map((item) => `- ${item}`),
    ]
      .filter((line) => line !== "")
      .join("\n"),
  );
  return [
    report.stopReason === null
      ? ""
      : `${reviewStopReasonLabel(report)}\n${report.stopReason}`,
    `${REVIEW_REPORT_HEADINGS.summary}\n${report.summary}`,
    report.unstructured
      ? ""
      : `${REVIEW_REPORT_HEADINGS.findings}\n${findings.length === 0 ? NO_FINDINGS_TEXT : findings.join("\n\n")}`,
    report.unverified.length === 0
      ? ""
      : `${REVIEW_REPORT_HEADINGS.unverified}\n${report.unverified.map((item) => `- ${item}`).join("\n")}`,
    report.checked.length === 0
      ? ""
      : `${REVIEW_REPORT_HEADINGS.checked}\n${report.checked.map((item) => `- ${item}`).join("\n")}`,
  ]
    .filter((part) => part !== "")
    .join("\n\n");
}
