import type { z } from "zod";

import type {
  runRecord,
  workItemDetail,
} from "@/server/presentation/mcp-results";
import type { IssueLeftover, Run, WorkItemDetail } from "@/shared/api-types";
import { COMMAND_NAME } from "@/shared/app-name";

// 端末でない出力(エージェントが読みうる)から外す文を決める。
// 外すのは、レビューの結果の文と、その指摘に修正の実行が書いた文と、要件と設計の文と、ファクトリーがパターンを選んだ理由の文と、タスクの説明の要点の文と、PR に入れなかった部分の文である(docs/reference/safety.md の「PR のレビューについて」)。
// MCP の入口の結果(`mcp-results.ts`)に出ない項目は、下の表のどれかに入れる。入れ忘れると、型検査が通らない。
// MCP の入口に出る項目は、エージェントが書いた文を含まない作りなので、表に入れない。
// `shown` の項目に、エージェントの文を含むものがあるときは、出す理由を `why` に書く。
// 型検査が確かめるのは、最上位の項目の名前だけである。
// API と MCP の入口が、どちらも持つ項目の中にある文(たとえば `prePrReviews` の中)は、人が確かめる。

/** 項目の扱い。`withheld` は、端末でなく `--result` もないとき、文を外す。`shown` は、そのまま出す。`screen_only` は、画面だけの項目で、いつも外す。 */
type TextClass = {
  readonly kind: "withheld" | "shown" | "screen_only";
  readonly why: string;
};

type McpRun = z.infer<typeof runRecord>;
type McpDetail = z.infer<typeof workItemDetail>;
type PrePrReview = Run["prePrReviews"][number];
type McpPrePrReview = McpRun["prePrReviews"][number];
type Requirements = NonNullable<Run["requirements"]>;
type McpRequirements = NonNullable<McpRun["requirements"]>;
type Design = NonNullable<Run["design"]>;
type McpDesign = NonNullable<McpRun["design"]>;
type Entry = NonNullable<Run["changeRequest"]>["entries"][number];

const SAFETY =
  "docs/reference/safety.md, section about letting an agent use the CLI";
const SHOWN_BY_DESIGN = `Text of the agent or the repository, which ${COMMAND_NAME} show returns on purpose (${SAFETY}).`;
const FACTORY =
  "Made by the factory: a state word, a number, a time or a link.";

/**
 * 実行の項目のうち、MCP の入口が返さないもの。
 *
 * @testOnly API の項目に、分類の抜けがないかを、テストが突き合わせる
 */
export const RUN_TEXT: Readonly<
  Record<Exclude<keyof Run, keyof McpRun>, TextClass>
> = {
  failureDetail: { kind: "shown", why: SHOWN_BY_DESIGN },
  failedCheck: { kind: "shown", why: SHOWN_BY_DESIGN },
  limitStop: { kind: "shown", why: FACTORY },
  sessionId: { kind: "shown", why: SHOWN_BY_DESIGN },
  extensions: { kind: "shown", why: SHOWN_BY_DESIGN },
  // 実際の値は、エージェントの実行が送った記録の名前である。空白を含まず、100文字までの形に絞って残すので、文にはならない。
  efforts: {
    kind: "shown",
    why: "The effort that the factory asked for, and the name of the one that was used, limited to 100 characters without spaces.",
  },
  // モデルと effort の名前は、`efforts` の実際の値と同じ形に絞ってある。
  costBreakdown: {
    kind: "shown",
    why: "The cost of each step, with the names of the model and the effort that were used, limited to 100 characters without spaces.",
  },
  noCommitEnding: { kind: "shown", why: FACTORY },
  placeKind: { kind: "shown", why: FACTORY },
  resolvesConflict: { kind: "shown", why: FACTORY },
  // 閉じた入口は、ファクトリーが決めた語だけで、文はない。
  closeEntry: { kind: "shown", why: FACTORY },
  pushAllowedEntry: { kind: "shown", why: FACTORY },
  report: {
    kind: "shown",
    why: `The report of an investigation. ${SHOWN_BY_DESIGN}`,
  },
  reportUnreadable: { kind: "shown", why: FACTORY },
  reviewReport: {
    kind: "withheld",
    why: "The result of a review, written by the agent.",
  },
  reviewReportUnreadable: { kind: "shown", why: FACTORY },
  reviewPost: { kind: "shown", why: FACTORY },
  handoff: { kind: "shown", why: FACTORY },
  findingFixes: {
    kind: "withheld",
    why: "The reason and the answer that a fix run wrote for a finding of the review result.",
  },
  fixRereview: { kind: "shown", why: FACTORY },
  // 実行の止まりは、ID、状態、行き先と、最後の文があるかだけを持つ。文は、タスクの `inputRequest` にある。
  inputRequest: { kind: "shown", why: FACTORY },
  continuesInputRequest: {
    kind: "shown",
    why: `The note that a person gave to continue a stop. ${SHOWN_BY_DESIGN}`,
  },
  // 要件のやり直しの注文は、人か、人が判断を任せたエージェントが送った文で、実行のエージェントが書いた文ではない。設計のやり直しの注文と同じに、残す。
  requirementsRedo: {
    kind: "shown",
    why: `The note that a person, or the agent that the person delegated the decision to, gave to redo the requirements. ${SHOWN_BY_DESIGN}`,
  },
  requirementsRedone: { kind: "shown", why: FACTORY },
  requirementsRedoDigestAtDesign: { kind: "shown", why: FACTORY },
  // 設計のやり直しの注文は、人か、人が判断を任せたエージェントが送った文で、実行のエージェントが書いた文ではない。入力待ちの補足と同じに、残す。MCP の `get_work_item` は、どちらも返さない。
  designRedo: {
    kind: "shown",
    why: `The note that a person, or the agent that the person delegated the decision to, gave to redo a design. ${SHOWN_BY_DESIGN}`,
  },
  designRedone: { kind: "shown", why: FACTORY },
  mockupRevisions: {
    kind: "withheld",
    why: "The words of the mockup that a request points to, and the reason why a request was not followed, written by the agent. The notes that a person, or the agent that the person delegated the decision to, gave, the outcomes, and the reasons of the factory stay.",
  },
  recording: {
    kind: "screen_only",
    why: "The record of the screen recording, which only goes with the video. Only the screen plays the video (docs/development/entries.md).",
  },
  screenshots: {
    kind: "screen_only",
    why: "The record of the images of the screens, with names that an agent wrote. It only goes with the images, which only the screen shows (docs/development/entries.md).",
  },
  changeRequest: {
    kind: "withheld",
    why: "The body of a finding of the review result, and the answer that a fix run wrote to it. The requests that people wrote, and the answer that a fix run wrote to them, stay (docs/reference/safety.md).",
  },
};

/**
 * 実行の PR 前のレビューの項目のうち、MCP の入口が返さないもの。
 *
 * @testOnly API の項目に、分類の抜けがないかを、テストが突き合わせる
 */
export const PRE_PR_REVIEW_TEXT: Readonly<
  Record<Exclude<keyof PrePrReview, keyof McpPrePrReview>, TextClass>
> = {
  headSha: { kind: "shown", why: FACTORY },
  report: {
    kind: "withheld",
    why: "The report of a review before the pull request, written by the agent.",
  },
  activeMs: { kind: "shown", why: FACTORY },
  createdAt: { kind: "shown", why: FACTORY },
  fix: {
    kind: "withheld",
    why: "The reason that the agent wrote for each finding that it fixed, declined or answered. The counts of the findings stay.",
  },
};

/**
 * 実行の要件の項目のうち、MCP の入口が返さないもの。
 *
 * @testOnly API の項目に、分類の抜けがないかを、テストが突き合わせる
 */
export const REQUIREMENTS_TEXT: Readonly<
  Record<Exclude<keyof Requirements, keyof McpRequirements>, TextClass>
> = {
  summary: {
    kind: "withheld",
    why: "The summary of the requirements of a run, written by the agent from the repository.",
  },
  acceptanceCriteria: {
    kind: "withheld",
    why: "The acceptance criteria of a run, written by the agent from the repository.",
  },
  constraints: {
    kind: "withheld",
    why: "The conditions that the change of a run must keep, written by the agent from the repository.",
  },
  outOfScope: {
    kind: "withheld",
    why: "The things that the requirements of a run leave out, written by the agent from the repository.",
  },
  openQuestions: {
    kind: "withheld",
    why: "The points that the requirements of a run left open, written by the agent from the repository.",
  },
  digest: { kind: "shown", why: FACTORY },
  createdAt: { kind: "shown", why: FACTORY },
  approvedAt: { kind: "shown", why: FACTORY },
  approvedEntry: { kind: "shown", why: FACTORY },
  redoable: { kind: "shown", why: FACTORY },
};

/**
 * 実行の設計の項目のうち、MCP の入口が返さないもの。
 *
 * @testOnly API の項目に、分類の抜けがないかを、テストが突き合わせる
 */
export const DESIGN_TEXT: Readonly<
  Record<Exclude<keyof Design, keyof McpDesign>, TextClass>
> = {
  summary: {
    kind: "withheld",
    why: "The summary of the design of a run, written by the agent from the repository.",
  },
  approach: {
    kind: "withheld",
    why: "The approach of the design of a run, written by the agent from the repository.",
  },
  details: {
    kind: "withheld",
    why: "The impact and the sections of the design of a run, written by the agent from the repository.",
  },
  decision: {
    kind: "withheld",
    why: "What cannot be undone, what a person must do, what is left out and the rejected options of the design of a run, written by the agent from the repository.",
  },
  files: {
    kind: "withheld",
    why: "The paths that the design of a run expects to change, written by the agent from the repository.",
  },
  openQuestions: {
    kind: "withheld",
    why: "The points that the design of a run left open, written by the agent from the repository.",
  },
  overview: {
    kind: "withheld",
    why: "The overview of the design of a run, written by the agent from the design.",
  },
  answers: {
    kind: "withheld",
    why: "The questions that a person answered with the approval of a design, and the answers. The questions and the options were written by the agent.",
  },
  mockup: {
    kind: "withheld",
    why: "The reason why a change needs no mockup of its screens, and what the mockup assumes beyond the design, written by the agent. The outcome and the reasons of the factory stay.",
  },
  mockupVersion: { kind: "shown", why: FACTORY },
  mockupRedoable: { kind: "shown", why: FACTORY },
  digest: { kind: "shown", why: FACTORY },
  createdAt: { kind: "shown", why: FACTORY },
  approvedAt: { kind: "shown", why: FACTORY },
  approvedEntry: { kind: "shown", why: FACTORY },
  redoable: { kind: "shown", why: FACTORY },
};

/**
 * タスクの項目のうち、MCP の入口が返さないもの。
 *
 * @testOnly API の項目に、分類の抜けがないかを、テストが突き合わせる
 */
export const DETAIL_TEXT: Readonly<
  Record<Exclude<keyof WorkItemDetail, keyof McpDetail>, TextClass>
> = {
  changeRequest: {
    kind: "withheld",
    why: "The body of a finding of the review result. The requests that people wrote stay (docs/reference/safety.md).",
  },
  patternReason: {
    kind: "withheld",
    why: "The reason that the factory gave for choosing the pattern, written by the agent. It can echo the text of an Issue, which anyone may write.",
  },
  patternHardToUndo: { kind: "shown", why: FACTORY },
  finishedAt: { kind: "shown", why: FACTORY },
  patternJudgementPending: { kind: "shown", why: FACTORY },
  commentIntake: { kind: "shown", why: FACTORY },
  commentIntakeResumesAt: { kind: "shown", why: FACTORY },
  confirmRunId: { kind: "shown", why: FACTORY },
  splitParent: { kind: "shown", why: FACTORY },
  splitChild: { kind: "shown", why: FACTORY },
  childrenProgress: { kind: "shown", why: FACTORY },
  // サブタスクの題は、エージェントが分ける案に書いた文だが、足した後はタスクの題である。タスクの題は、MCP の入口も一覧で返す。
  parent: {
    kind: "shown",
    why: "A link to the parent work item: its id, number, title, state and the order of this child. MCP returns the titles of work items in the lists.",
  },
  siblingBlocks: {
    kind: "shown",
    why: "Links to the siblings that block a child and to the ones that wait for it: ids, numbers, titles and states. MCP returns the titles of work items in the lists.",
  },
  children: {
    kind: "shown",
    why: "Links to the child work items: ids, numbers, titles, states and orders. MCP returns the titles of work items in the lists.",
  },
  ciRepairs: { kind: "shown", why: FACTORY },
  openPointCount: { kind: "shown", why: FACTORY },
  inputRequest: {
    kind: "shown",
    why: `The stop that waits for input, with the last message of the agent. ${SHOWN_BY_DESIGN}`,
  },
  issue: { kind: "shown", why: FACTORY },
  pullRequest: { kind: "shown", why: FACTORY },
  cancelReason: { kind: "shown", why: FACTORY },
  rereviewPending: { kind: "shown", why: FACTORY },
  relabelKept: { kind: "shown", why: FACTORY },
  findingFixWait: { kind: "shown", why: FACTORY },
  continuationWait: { kind: "shown", why: FACTORY },
  factoryWait: { kind: "shown", why: FACTORY },
  pullRequestWait: { kind: "shown", why: FACTORY },
  runningFix: { kind: "shown", why: FACTORY },
  doneReason: { kind: "shown", why: FACTORY },
  issueClose: { kind: "shown", why: FACTORY },
  issueDecidedOverMcp: { kind: "shown", why: FACTORY },
  issueLeftover: {
    kind: "withheld",
    why: "The parts that the pull request left out, with the reasons, written by the agent. The state, the number of the parts and who left them out stay.",
  },
  review: { kind: "shown", why: FACTORY },
  audit: { kind: "shown", why: FACTORY },
  originItem: { kind: "shown", why: FACTORY },
  postMerge: { kind: "shown", why: FACTORY },
  overview: {
    kind: "withheld",
    why: "The overview of the description, written by the agent from it. The description itself stays.",
  },
  images: { kind: "shown", why: FACTORY },
  imageFailures: { kind: "shown", why: FACTORY },
};

// 指摘の依頼の中身は、本文と、それへの答えの文を空にする。題は、「見出しだけを出す」と決めてあるので、残す(docs/factory/pipeline.md の「中身」)。
// 人が書いた依頼と、修正の実行がそれに書いた答えは、残す(docs/reference/safety.md)。
function withoutFindingText(entry: Entry): Entry {
  if (entry.kind !== "review_finding" && entry.finding === null) return entry;
  return {
    ...entry,
    body: "",
    reply: entry.reply === null ? null : { ...entry.reply, body: "" },
  };
}

function withoutObjectionText(refutation: Design["refutation"]) {
  return refutation === null
    ? null
    : {
        ...refutation,
        objections: refutation.objections.map((objection) => ({
          ...objection,
          title: "",
          body: "",
          evidence: [],
          answer:
            objection.answer === null
              ? null
              : { ...objection.answer, reason: "" },
        })),
        dropped: refutation.dropped.map((one) => ({ ...one, title: "" })),
      };
}

// 画面がない変更だという理由と、仮に決めたことだけが、エージェントの文である。
function mockupWithoutText(mockup: Design["mockup"]): Design["mockup"] {
  switch (mockup?.outcome) {
    case "not_needed":
      return { ...mockup, reason: "" };
    case "drawn":
      return { ...mockup, assumptions: [] };
    default:
      return mockup;
  }
}

function withoutReviewTextOfRun(run: Run): Run {
  return {
    ...run,
    reviewReport: null,
    findingFixes: run.findingFixes.map((fix) =>
      "reply" in fix ? { ...fix, reply: "" } : fix,
    ),
    requirements:
      run.requirements === null
        ? null
        : {
            ...run.requirements,
            summary: "",
            acceptanceCriteria: [],
            constraints: [],
            outOfScope: [],
            openQuestions: [],
          },
    design:
      run.design === null
        ? null
        : {
            ...run.design,
            summary: "",
            approach: "",
            files: [],
            openQuestions: [],
            details: null,
            decision: null,
            overview: null,
            answers: [],
            mockup: mockupWithoutText(run.design.mockup),
            // 分ける案は、サブタスクの題と説明と、分けない理由を空にする。番号(受け持つ受け入れ条件、順番、ブロック元)は残す。
            split:
              run.design.split === null
                ? null
                : {
                    children: run.design.split.children.map((child) => ({
                      ...child,
                      title: "",
                      description: "",
                    })),
                    noSplitReason: "",
                  },
            // 反証は、反論と答えの文と、証拠と、受け取らなかった反論の見出しを空にする。件数と、印と、答えの語と、理由の語は残す。
            // 欄を持たない古いサーバーの応答では undefined である。
            refutation: withoutObjectionText(run.design.refutation ?? null),
          },
    // 直しの注文は、人が書いた文なので残す。場所の文と見出しと、直さなかった理由だけが、エージェントの文である。
    // 欄を持たない古いサーバーの応答では undefined である。
    mockupRevisions: (run.mockupRevisions ?? []).map((revision) => ({
      ...revision,
      places:
        revision.places?.map(({ number }) => ({
          number,
          label: "",
          heading: null,
        })) ?? null,
      result:
        revision.result?.outcome === "declined"
          ? { ...revision.result, reason: "" }
          : revision.result,
    })),
    prePrReviews: run.prePrReviews.map((review) => ({
      ...review,
      report: null,
      fix:
        review.fix === null
          ? null
          : {
              ...review.fix,
              findings: review.fix.findings.map((finding) => ({
                ...finding,
                reply: finding.reply === null ? null : "",
              })),
            },
    })),
    changeRequest:
      run.changeRequest === null
        ? null
        : {
            ...run.changeRequest,
            entries: run.changeRequest.entries.map(withoutFindingText),
          },
  };
}

/**
 * 元の Issue が残っていることの知らせから、PR に入れなかった部分の文を外す。形は変えない。
 *
 * 部分と理由を、空の文字列にする。部分の数と、誰が外したかは残す。
 *
 * @param leftover 知らせ。渡した値は変えない。
 */
export function withoutOmissionText(leftover: IssueLeftover): IssueLeftover {
  const { omissions } = leftover;
  if (omissions.kind === "unknown") return leftover;
  return {
    ...leftover,
    omissions: {
      ...omissions,
      parts: omissions.parts.map((part) => ({
        ...part,
        part: "",
        reason: part.reason === null ? null : "",
      })),
    },
  };
}

function withoutReviewTextOfDetail(detail: WorkItemDetail): WorkItemDetail {
  return {
    ...detail,
    patternReason: null,
    overview: null,
    issueLeftover:
      detail.issueLeftover === null
        ? null
        : withoutOmissionText(detail.issueLeftover),
    changeRequest:
      detail.changeRequest === null
        ? null
        : {
            ...detail.changeRequest,
            entries: detail.changeRequest.entries.map(withoutFindingText),
          },
  };
}

/**
 * タスクと実行の記録から、レビューの結果の文を外す。形は変えない。
 *
 * 外すのは、レビュー報告、PR 前のレビューの報告、要件と設計の文(設計の分ける案の文と、反証の反論と答えの文を含む)、指摘に修正の実行が書いた理由と答え、指摘の依頼の本文と答え、パターンを選んだ理由、タスクの説明の要点、PR に入れなかった部分と理由である。
 * 文は、報告とパターンを選んだ理由とタスクの説明の要点は null に、要件と設計は空の文字列と空の並びに、ほかは空の文字列にする。状態の語と、数と、費用と、要件と設計の指紋は残す。
 *
 * @param value タスクと、その実行の記録。
 * @returns 文を外したタスクと実行の記録。渡した値は変えない。
 */
export function withoutReviewText(value: {
  readonly item: WorkItemDetail;
  readonly runs: readonly Run[];
}): { item: WorkItemDetail; runs: Run[] } {
  return {
    item: withoutReviewTextOfDetail(value.item),
    runs: value.runs.map(withoutReviewTextOfRun),
  };
}
