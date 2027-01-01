import {
  AUDIT_PREVENTABLE_STAGES,
  AUDIT_SEVERITIES,
} from "@/server/domain/audit-attribution";
import { auditDefectDraft } from "@/server/domain/audit-defect-draft";
import {
  type AuditPrePrReview,
  type PrePrFindingHandling,
} from "@/server/domain/audit-pre-pr-review";
import {
  AUDIT_PROPOSAL_DRAFT_FINDING_BODY_MAX,
  AUDIT_PROPOSAL_DRAFT_FINDING_TITLE_MAX,
  AUDIT_PROPOSAL_DRAFT_MAX,
  AUDIT_PROPOSALS_PROMPT_MAX,
  type AuditFindingText,
  type AuditSightingPlace,
  type KnownAuditProposal,
} from "@/server/domain/audit-proposal";
import { auditProposalDraft } from "@/server/domain/audit-proposal-draft";
import { auditProposalListLines } from "@/server/domain/audit-proposal-list";
import {
  AUDIT_REVIEW_FINDING_MAX_LENGTH,
  AUDIT_REVIEW_FINDINGS_MAX,
  type AuditReviewFinding,
} from "@/server/domain/audit-review-findings";
import type { ChangeSummary } from "@/server/domain/change-summary";
import {
  IMPROVABLE_FAILURE_KINDS,
  improvementProposalText,
} from "@/server/domain/improvement-proposal";
import {
  type AuditCandidate,
  type AuditEvidence,
  mergedAuditText,
} from "@/server/domain/merged-audit";
import { modelReviewText } from "@/server/domain/model-review";
import {
  PRE_PR_REVIEW_FAILURE_REASONS,
  PRE_PR_REVIEW_SKIP_REASONS,
} from "@/server/domain/pre-pr-review";
import { REVIEW_FLAG_KINDS } from "@/server/domain/review-flags";
import {
  DESCRIPTION_MAX_LENGTH,
  TITLE_MAX_LENGTH,
} from "@/server/domain/work-item";
import {
  childBackground,
  childDescription,
  type DesignChild,
} from "@/server/domain/work-item-split";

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
    depth: null,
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

// いまある提案。ないとき、あるとき、件数の上限で省くとき。
function proposalsOf({
  word,
  date,
}: Sample): readonly (readonly KnownAuditProposal[])[] {
  const proposal: KnownAuditProposal = {
    number: 1,
    title: word,
    stage: AUDIT_PREVENTABLE_STAGES[0],
    aspect: null,
    count: 1,
    lastSeenAt: null,
    createdAt: date,
  };
  return [
    [],
    [proposal],
    // 省いた件数が、いつも2桁になる数にする。
    times(AUDIT_PROPOSALS_PROMPT_MAX + 10, proposal),
  ];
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
    changeSummary: null,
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
  ) =>
    itemText(
      mergedAuditText(
        {
          candidate: { ...candidate, ...facts },
          evidence: { ...evidence, ...records },
          repository: word,
        },
        sampleNonce,
      ),
    );
  // 背景の「- 名前: 値」の行は、1行ずつ独立に決まるので、行ごとに最も長い値を選んでから、節の組み合わせに掛ける。
  const prUrl = longestOf(sample, [null, word], (one) =>
    render({ prUrl: one }, {}),
  );
  const changeSummary = longestOf<ChangeSummary | null>(
    sample,
    [
      null,
      {
        fileCount: number,
        addedLines: number,
        deletedLines: number,
        binaryFileCount: number,
        productionLines: number,
        flags: REVIEW_FLAG_KINDS.map((kind) => ({ kind, count: number })),
      },
    ],
    (one) => render({ changeSummary: one }, {}),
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
          yield render(
            { prUrl, changeSummary },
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
          );
        }
      }
    }
  }
}

// 提案から作る下書き。指摘は、読めたものと読めないものを、1件ずつまで並べる。
function* proposalDrafts(sample: Sample): Iterable<string> {
  const { word, number, date } = sample;
  // 引用は区切りの外に出る。途中で切れた見本の値が残らないように、値の後ろの空白で、上限を超えさせる。
  const textsOf = (max: number) => {
    const long = `${word}${" ".repeat(max)}`;
    return [word, `${word}<!--`, long, `${long}<!--`];
  };
  const readable = textsOf(AUDIT_PROPOSAL_DRAFT_FINDING_TITLE_MAX).flatMap(
    (title) =>
      textsOf(AUDIT_PROPOSAL_DRAFT_FINDING_BODY_MAX).map((body) => ({
        title,
        body,
      })),
  );
  const unreadable: readonly (AuditFindingText | undefined)[] = [undefined];
  const shownTexts = [
    [],
    unreadable,
    ...readable.flatMap((text) => [[text], [text, undefined]]),
  ];
  const sighting: AuditSightingPlace = {
    workItemId: word,
    workItemNumber: number,
    pullRequest: word,
    startedAt: date,
    findingIndex: 0,
    severity: "critical",
    at: date,
  };
  // 前に対応していない案と、対応した後に始めた作業でも挙がった案。
  const fix = { workItemNumber: number, pullRequest: word };
  const fixed = {
    id: word,
    number,
    status: "done",
    finishedAt: new Date(date.getTime() - 1),
    deleted: false,
  } as const;
  const histories = [
    { workItem: null, fixes: [] },
    { workItem: fixed, fixes: [fix] },
    { workItem: fixed, fixes: [fix, { ...fix, pullRequest: null }] },
  ];
  // 1件で下書きの上限を超えるので、大きさのために省いたと書き添えさせる。
  const oversized = {
    sighting: {
      ...sighting,
      pullRequest: longerThan(sample, AUDIT_PROPOSAL_DRAFT_MAX),
    },
    text: undefined,
  };
  for (const title of [word, ""]) {
    for (const stage of AUDIT_PREVENTABLE_STAGES) {
      for (const severity of AUDIT_SEVERITIES) {
        for (const pullRequest of [null, word]) {
          for (const texts of shownTexts) {
            const one = { ...sighting, severity, pullRequest };
            const shown = texts.map((text) => ({ sighting: one, text }));
            for (const findings of [shown, [...shown, oversized]]) {
              for (const { workItem, fixes } of histories) {
                yield itemText(
                  auditProposalDraft({
                    source: {
                      number,
                      title,
                      stage,
                      treatment: "open",
                      workItem,
                      sightings: [one],
                    },
                    findings,
                    fixes,
                  }),
                );
              }
            }
          }
        }
      }
    }
  }
}

// 監査が見つけた不具合から追加するタスク。文を切ったとき、隠れた HTML を除いたときも測る。
function defectDrafts({ word, number }: Sample): readonly string[] {
  // 途中で切れた見本の値が残らないように、値の後ろの空白で、上限を超えさせる。
  const long = `${word}${" ".repeat(DESCRIPTION_MAX_LENGTH)}`;
  return [
    { title: word, body: word, references: [word] },
    { title: "", body: word, references: [] },
    { title: long, body: long, references: [word] },
    { title: word, body: `${word}<!--`, references: [word] },
  ].flatMap((texts) =>
    [null, word].map((pullRequest) =>
      itemText(
        auditDefectDraft(
          { ...texts, severity: "critical" },
          { auditNumber: number, pullRequest },
        ),
      ),
    ),
  );
}

// 分けたサブタスクの説明。
function childItems({ word }: Sample): readonly string[] {
  return [
    itemText({
      title: word,
      description: childDescription({
        child: { description: word, criteria: [1] },
        acceptanceCriteria: [word],
      }),
    }),
  ];
}

// 分けたサブタスクの説明の後ろに、実行のたびに足す文。ブロック元のないときと、あるとき。
function childBackgrounds({ word }: Sample): readonly string[] {
  const first: DesignChild = {
    title: word,
    description: word,
    criteria: [1],
    order: 1,
    dependsOn: [],
  };
  const second = { ...first, order: 2 };
  return [second, { ...second, dependsOn: [1] }].map((child) =>
    childBackground({
      child,
      children: [first, child],
      design: { summary: word, approach: word },
      parentTitle: word,
    }),
  );
}

/** 測る、タスクの説明としてエージェントに渡る文。鍵は、文を作る関数の名前である。 */
export const TEXT_TARGETS = {
  mergedAuditText: audits,
  auditProposalDraft: proposalDrafts,
  auditDefectDraft: defectDrafts,
  auditProposalListLines: (sample) =>
    proposalsOf(sample).map((proposals) =>
      auditProposalListLines(proposals, sampleNonce).join("\n"),
    ),
  childDescription: childItems,
  childBackground: childBackgrounds,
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
  modelReviewText: ({ word }) => [itemText(modelReviewText(word))],
} as const satisfies Record<string, PromptSamples>;
