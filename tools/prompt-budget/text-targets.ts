import { AUDIT_PREVENTABLE_STAGES } from "@/server/domain/audit-attribution";
import {
  type AuditPrePrReview,
  type PrePrFindingHandling,
} from "@/server/domain/audit-pre-pr-review";
import {
  AUDIT_PROPOSALS_PROMPT_MAX,
  type KnownAuditProposal,
} from "@/server/domain/audit-proposal";
import {
  AUDIT_REVIEW_FINDING_MAX_LENGTH,
  AUDIT_REVIEW_FINDINGS_MAX,
  type AuditReviewFinding,
} from "@/server/domain/audit-review-findings";
import {
  IMPROVABLE_FAILURE_KINDS,
  improvementProposalText,
} from "@/server/domain/improvement-proposal";
import {
  type AuditCandidate,
  type AuditEvidence,
  mergedAuditText,
} from "@/server/domain/merged-audit";
import {
  PRE_PR_REVIEW_FAILURE_REASONS,
  PRE_PR_REVIEW_SKIP_REASONS,
} from "@/server/domain/pre-pr-review";
import { RISK_REASON_CODES, RISK_TIERS } from "@/server/domain/risk-tier";
import {
  DESCRIPTION_MAX_LENGTH,
  TITLE_MAX_LENGTH,
} from "@/server/domain/work-item";

import { longestOf, sampleNonce } from "./measure";
import type { PromptSamples } from "./prompt-targets";
import { longerThan, type Sample, times } from "./sample";

// タイトルも、説明と一緒にエージェントに渡るので、合わせて数える。
const itemText = (item: {
  readonly title: string;
  readonly description: string;
}): string => `${item.title}\n${item.description}`;

// PR 前のレビューの結果の並び。記録がないとき、1回のとき、結果の種類ごとに1回ずつあるとき。
function prePrReviewsOf({
  word,
}: Sample): readonly (readonly AuditPrePrReview[])[] {
  const handlings: readonly PrePrFindingHandling[] = [
    { kind: "fixed", reply: word },
    { kind: "declined", reply: word },
    { kind: "answered", reply: word },
    { kind: "unfixed", reason: null },
    { kind: "no_fix_record" },
    { kind: "fix_unfinished" },
    { kind: "fix_unreadable" },
  ];
  const kinds: readonly AuditPrePrReview[] = [
    ...[false, true].flatMap((countable) =>
      [handlings, []].map((one) => ({
        outcome: "reviewed" as const,
        countable,
        handlings: one,
      })),
    ),
    ...PRE_PR_REVIEW_SKIP_REASONS.map((reason) => ({
      outcome: "skipped" as const,
      reason,
    })),
    ...PRE_PR_REVIEW_FAILURE_REASONS.map((reason) => ({
      outcome: "failed" as const,
      reason,
    })),
  ];
  return [[], ...kinds.map((one) => [one]), kinds];
}

// レビューの指摘。ないとき、あるとき、件数の上限で省き、長い指摘を切るとき。
function auditFindingsOf(
  sample: Sample,
): readonly (readonly AuditReviewFinding[])[] {
  const { word, body } = sample;
  const finding = (text: string): AuditReviewFinding => ({
    review: "pull_request",
    round: 1,
    index: 0,
    path: text,
    line: null,
    label: "must",
    title: text,
    body: text,
    handling: { kind: "handed_off", reply: { kind: "decline", body: text } },
  });
  return [
    [],
    [{ ...finding(word), body }],
    times(
      // 載る数は、文の長さで変わる。省いた件数が、いつも同じ桁の数になるように、上限よりずっと多く並べる。
      AUDIT_REVIEW_FINDINGS_MAX + 50,
      finding(longerThan(sample, AUDIT_REVIEW_FINDING_MAX_LENGTH)),
    ),
  ];
}

// いまある改善案。ないとき、あるとき、件数の上限で省くとき。
function proposalsOf({
  word,
  date,
}: Sample): readonly (readonly KnownAuditProposal[])[] {
  return AUDIT_PREVENTABLE_STAGES.slice(0, 1).flatMap((stage) =>
    // 省いた件数が、いつも2桁になる数にする。
    [0, 1, AUDIT_PROPOSALS_PROMPT_MAX + 10].map((count) =>
      times(count, {
        number: 1,
        title: word,
        stage,
        treatment: "open" as const,
        count: 1,
        lastSeenAt: null,
        createdAt: date,
      }),
    ),
  );
}

function* audits(sample: Sample): Iterable<string> {
  const { word, body, number, date } = sample;
  const candidate: AuditCandidate = {
    runId: word,
    workItemId: word,
    repository: word,
    prNumber: number,
    prUrl: null,
    mergeCommitSha: word,
    mergedAt: date,
    risk: null,
  };
  const evidence: AuditEvidence = {
    originalTitle: word,
    originalDescription: body,
    reviewFindingCount: number,
    reviewHandoffCount: number,
    prePrReviews: [],
    reviewFindings: [],
    unreadableReviewReportCount: 0,
    withheldReviewReportCount: 0,
    humanCommitCount: null,
    changeRequestCount: number,
    postMergeCi: null,
  };
  const render = (
    facts: Partial<AuditCandidate>,
    records: Partial<AuditEvidence>,
    proposals: readonly KnownAuditProposal[] = [],
  ) =>
    itemText(
      mergedAuditText(
        {
          candidate: { ...candidate, ...facts },
          evidence: { ...evidence, ...records },
          repository: word,
          proposals,
        },
        sampleNonce,
      ),
    );
  // 背景の「- 名前: 値」の行は、1行ずつ独立に決まるので、行ごとに最も長い値を選んでから、節の組み合わせに掛ける。
  const prUrl = longestOf(sample, [null, word], (one) =>
    render({ prUrl: one }, {}),
  );
  const risk = longestOf(
    sample,
    [null, ...RISK_TIERS.map((tier) => ({ tier, reasons: RISK_REASON_CODES }))],
    (one) => render({ risk: one }, {}),
  );
  const humanCommitCount = longestOf(sample, [null, number], (one) =>
    render({}, { humanCommitCount: one }),
  );
  const postMergeCi = longestOf(
    sample,
    [null, "passed", "failed", "none"] as const,
    (one) => render({}, { postMergeCi: one }),
  );
  // PR 前のレビューの結果は、背景の行と、載せる指摘がないときの節の文を決める。指摘があるときと、ないときの、それぞれで最も長いものを選ぶ。
  const prePrReviewsFor = (reviewFindings: readonly AuditReviewFinding[]) =>
    longestOf(sample, prePrReviewsOf(sample), (one) =>
      render({}, { prePrReviews: one, reviewFindings }),
    );
  // 閉じていない HTML のコメントと、上限を超える長さは、それぞれ、除いたことと切ったことを書き添えさせる。
  const textsOf = (max: number) => [
    word,
    `${word}<!--`,
    longerThan(sample, max),
    `${longerThan(sample, max)}<!--`,
  ];
  for (const reviewFindings of auditFindingsOf(sample)) {
    const prePrReviews = prePrReviewsFor(reviewFindings);
    for (const originalTitle of textsOf(TITLE_MAX_LENGTH)) {
      for (const originalDescription of textsOf(DESCRIPTION_MAX_LENGTH)) {
        for (const reports of [0, number]) {
          for (const proposals of proposalsOf(sample)) {
            yield render(
              { prUrl, risk },
              {
                originalTitle,
                originalDescription,
                prePrReviews,
                reviewFindings,
                unreadableReviewReportCount: reports,
                withheldReviewReportCount: reports,
                humanCommitCount,
                postMergeCi,
              },
              proposals,
            );
          }
        }
      }
    }
  }
}

/** 測る、作業項目の説明としてエージェントに渡る文。鍵は、文を作る関数の名前である。 */
export const TEXT_TARGETS = {
  mergedAuditText: audits,
  improvementProposalText: ({ word, number }) =>
    IMPROVABLE_FAILURE_KINDS.flatMap((failureKind) =>
      [null, word].map((failedCheck) =>
        itemText(
          improvementProposalText({
            productId: word,
            repository: word,
            failureKind,
            failedCheck,
            runCount: number,
            workItemCount: number,
          }),
        ),
      ),
    ),
} as const satisfies Record<string, PromptSamples>;
