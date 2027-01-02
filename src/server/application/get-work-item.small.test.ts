import { describe, expect, test } from "bun:test";

import { marksOf } from "@/server/application/change-request-marks.test-support";
import type { FactoryStop } from "@/server/application/factory-stops";
import { createGetWorkItem } from "@/server/application/get-work-item";
import type { CiRepair } from "@/server/application/ports/ci-repair-store";
import type { SkippedRereview } from "@/server/application/ports/fix-rereview-store";
import type { IssueLocation } from "@/server/application/ports/issue-intake-store";
import type {
  IssueLeftoverTarget,
  LeftoverDecision,
} from "@/server/application/ports/issue-leftover-store";
import type {
  Audited,
  AuditLookup,
} from "@/server/application/ports/merged-audit-store";
import type { PostMergeRecord } from "@/server/application/ports/post-merge-watch-store";
import type { PullRequestTarget } from "@/server/application/ports/pull-request-intake-store";
import type { RepoConfigIssues } from "@/server/application/ports/repo-config";
import type { Run } from "@/server/application/ports/run-repository";
import type { WorkItemRepository } from "@/server/application/ports/work-item-repository";
import type { SplitChildLink } from "@/server/application/ports/work-item-split-repository";
import {
  createPullRequestWaits,
  type PullRequestWaits,
} from "@/server/application/pull-request-waits";
import type {
  OriginItemLink,
  ReviewLink,
} from "@/server/application/resolve-review-origin";
import {
  createStartBlocks,
  type StartBlocks,
} from "@/server/application/start-blocks";
import type { ChangeRequest } from "@/server/domain/change-request";
import type { CommentHold } from "@/server/domain/comment-intake";
import type { DecisionEntry } from "@/server/domain/decision-entry";
import { DEFAULT_FACTORY_SETTINGS } from "@/server/domain/factory-settings";
import type { FindingFixWait } from "@/server/domain/finding-fix-status";
import type { InputBrief } from "@/server/domain/input-brief";
import type {
  InputRequest,
  InputRequestFacts,
} from "@/server/domain/input-request";
import type { InvestigationReport } from "@/server/domain/investigation";
import type { IssueChanges } from "@/server/domain/issue-change";
import type { IssueClosureRecord } from "@/server/domain/issue-closure";
import type { ItemOverview } from "@/server/domain/item-overview";
import { omissionsSection } from "@/server/domain/pr-omissions";
import type { Product } from "@/server/domain/product";
import type { RunResult } from "@/server/domain/run";
import type { StartBlocker } from "@/server/domain/start-blocker";
import type { WorkItem, WorkItemLink } from "@/server/domain/work-item";
import type { SplitChild } from "@/server/domain/work-item-split";
import type { StatusChangeReason } from "@/server/domain/work-item-status";

const NOW = new Date("2026-12-01T09:00:00.000Z");

const IMAGES = [
  { id: "image-1", mediaType: "image/png", byteSize: 8 },
] as const;
const IMAGE_FAILURES = [{ reason: "too_large", count: 1 }] as const;

const OVERVIEW: ItemOverview = {
  before: "It stops.",
  after: "It retries.",
  changes: ["The log tells why"],
  figure: null,
  cautions: [],
  undecided: [],
  notDoing: [],
};

const ITEM: WorkItem = {
  id: "id-1",
  source: "ui",
  number: 1,
  title: "Add a work item",
  kind: "feature",
  description: "",
  productId: null,
  repository: null,
  status: "todo",
  position: 0,
  effectiveProductId: null,
  createdAt: NOW,
  updatedAt: new Date("2026-12-01T10:30:00.000Z"),
};

// リポジトリが1つだけのプロダクト。選んでいなくても、そのリポジトリを使う。
const PRODUCT: Product = {
  id: "product-a",
  name: "ブログ",
  createdAt: NOW,
  updatedAt: NOW,
  repositories: [
    { id: "repository-web", fullName: "acme/web", githubId: null },
  ],
  extension: null,
  workItemCount: 1,
};

// リポジトリのないプロダクトと、2つあるプロダクト。着手できない理由を出し分けるため。
const EMPTY_PRODUCT: Product = {
  ...PRODUCT,
  id: "product-empty",
  repositories: [],
};
const TWO_PRODUCT: Product = {
  ...PRODUCT,
  id: "product-two",
  repositories: [
    { id: "repository-web", fullName: "acme/web", githubId: null },
    { id: "repository-api", fullName: "acme/api", githubId: null },
  ],
};

const RUN: Run = {
  extensionRepository: null,
  extensionSha: null,
  id: "run-1",
  workItemId: "id-1",
  attempt: 1,
  repository: "acme/web",
  branch: "feature/afk-1",
  startedAt: NOW,
  startSha: "a".repeat(40),
  phase: "implementing",
  fixCount: 0,
  result: "canceled",
  failureKind: null,
  failureDetail: null,
  failedCheck: null,
  finishedAt: NOW,
  activeMs: 0,
  costUsd: 0,
  sessionId: "session-1",
  prNumber: null,
  prUrl: null,
  extensions: null,
  pauseReason: null,
  pausedAt: NOW,
  resumeAt: null,
  resumeRequestedAt: null,
  pausedMs: 0,
  defaultBranch: null,
  heldSha: null,
  heldAt: null,
  pushAllowedSha: null,
  pushAllowedAt: null,
  pushAllowedEntry: null,
  closeReason: null,
  closeEntry: null,
  humanCommitCount: null,
  originRunId: null,
  continuesRunId: null,
  baseSha: null,
  pushedSha: null,
  report: null,
  reportUnreadable: false,
  reviewReport: null,
  reviewReportUnreadable: false,
  changeSummary: null,
  autoReviewReasons: null,
  targetSha: null,
  conflictHeadSha: null,
  placeKind: null,
};

type Mark = ReturnType<StartBlocks["get"]>;

const MISSING_CONFIG: Mark = {
  reason: "missing_config",
  repository: "acme/web",
};
const INVALID_CONFIG: Mark = {
  reason: "invalid_config",
  repository: "acme/web",
  issues: {
    items: [{ kind: "shape", path: "checks.0.run", problem: "empty" }],
    omitted: 3,
  },
};

const QUEUED_REQUEST: ChangeRequest = {
  id: "request-1",
  workItemId: "id-1",
  originRunId: "run-1",
  entries: [
    {
      id: "entry-1",
      kind: "screen",
      github: null,
      body: "Fix the title.",
      reply: null,
    },
  ],
  requestedAt: new Date("2026-12-02T00:00:00.000Z"),
  runId: null,
  withdrawnAt: null,
};

// 指摘を持つ、確認待ちのレビューのタスクへのリンク。
const REVIEW_LINK: ReviewLink = {
  id: "review-1",
  number: 2,
  status: "reported",
  findingCount: 2,
  rereviewPending: false,
};

// 開いた入力待ちの止まり。中身は、このテストでは読まれない。
const OPEN_STOP: InputRequest = {
  id: "input-1",
  workItemId: "id-1",
  runId: "run-1",
  failureKind: "checks_failed",
  facts: null,
  factsUnreadable: true,
  brief: null,
  agentMessage: null,
  agentMessageTruncated: false,
  askedAt: new Date("2026-12-02T00:00:00.000Z"),
  note: null,
  answeredAt: null,
  answeredEntry: null,
  continuationRunId: null,
  closedAt: null,
};

// `mark` は、着手の確かめがタスクに付けた印。`latestRunResult` は、タスクの最新の実行の結果。null なら、実行はない。
// `queued` は、タスクに並んでいる修正依頼。`newer` は、最新の実行より新しい、修正の実行。
// `intake` は、GitHub のコメントの受け取りを決める、実行を始めた依頼(新しい順)と、先頭が違うための止めの印。
// `conflictingRunIds` は、PR が衝突している印を持つ、PR を作った実行の ID。
function setUp(
  stored: WorkItem,
  mark?: Mark,
  latestRunResult: RunResult | null = null,
  queued?: ChangeRequest,
  newer: readonly Run[] = [],
  intake: {
    started?: readonly ChangeRequest[];
    hold?: CommentHold;
    prNumber?: number | null;
    /** 最新の実行が持つ調査報告。 */
    report?: InvestigationReport;
    /** PR を作った実行の ID ごとの、CI の失敗。 */
    ciRepairs?: Readonly<Record<string, readonly CiRepair[]>>;
    /** GitHub への問い合わせを控える時刻(ミリ秒)。 */
    backoffUntilMs?: number;
    /** PR が衝突している印を持つ、PR を作った実行の ID。 */
    conflictingRunIds?: readonly string[];
    /** PR の本文の控え。新しい順。 */
    prBody?: string | readonly string[] | undefined;
    /** 記録が結んでいる、元の Issue。省くと、結んでいない。 */
    issue?: IssueLocation;
    /** 記録が持つ、元の Issue の変化。省くと、ない。 */
    issueChanges?: IssueChanges;
    /** タスクが最後に中止へ移ったのが、Issue が閉じられたためか。省くと、違う。 */
    canceledForClosedIssue?: boolean;
    /** 記録が結んでいる、元の PR。省くと、結んでいない。 */
    pullRequest?: PullRequestTarget;
    /** 元のタスクとレビューのタスクを引く関数が返す、レビューへのリンクと元のタスクへのリンク。省くと、どちらもない。 */
    review?: ReviewLink;
    originItem?: OriginItemLink;
    /** タスクが最後に中止へ移った理由が、元の PR のものなら、その理由。省くと、違う。 */
    pullRequestCancelReason?: "pr_closed" | "pr_taken";
    /** 設定の「指摘の自動修正」が入っているか。省くと、入っている。 */
    findingFix?: boolean;
    /** 指摘だけの依頼の、ラベルの確かめの結果。省くと、まだ確かめていない。 */
    findingLabel?: "present" | "gone";
    /** 衝突の自動の解消が、レビューの指摘の扱いが決まるのを待つか。省くと、待たない。 */
    reviewHeld?: boolean;
    /** 「PR のレビュー」と「レビューの投稿」が入っているか。省くと、どちらも入っている。 */
    reviewSettings?: { readonly review?: boolean; readonly posting?: boolean };
    /** PR のレビューのタスクが持つ、PR の記録。省くと、ない。 */
    reviewPullRequest?: PullRequestTarget;
    /** 人が頼んでいない作業を、今は始められない理由(`automatedWorkIdle`)。省くと、始められる。 */
    automatedIdle?: ReturnType<
      Parameters<typeof createGetWorkItem>[0]["automatedIdle"]
    >;
    /** ファクトリー全体の理由。省くと、ない。 */
    factoryStops?: readonly FactoryStop[];
    /** 印の置き場。確かめの印と待ちの印を、両方付けるときに渡す。省くと、1つの印だけを返す。 */
    blocks?: StartBlocks;
    /** タスクに、開いた入力待ちの止まりがあるか。 */
    openStop?: boolean;
    /** タスクが、設計でサブタスクに分けた親か。省くと、分けていない。 */
    splitParent?: boolean;
    /** 分けた親のサブタスクのリンク。省くと、サブタスクはない。 */
    childLinks?: readonly SplitChildLink[];
    /** タスクが分けたサブタスクのときの、親の ID と、このサブタスクの分割の行。省くと、分けたサブタスクでない。 */
    splitChild?: SplitChild;
    /** 開いた止まりに、人が答えた時刻。省くと、答えていない。 */
    answeredAt?: Date;
    /** 開いた止まりに、人が渡した補足。省くと、補足なし。 */
    note?: string;
    /** 開いた止まりの事実。省くと、読み戻せなかった止まり。 */
    facts?: InputRequestFacts;
    /** 開いた止まりの要点。省くと、要点なし。 */
    brief?: InputBrief;
    /** 止まった実行の着手のコミット。省くと、実行の既定の値。 */
    startSha?: string | null;
    /** 元の Issue を閉じる予定の記録。省くと、予定がない(人が閉じないと選んだ)。 */
    closure?: IssueClosureRecord;
    /** 元の Issue が残っていないかを確かめる対象。省くと、対象でない。 */
    leftover?: IssueLeftoverTarget;
    /** マージの後に残った Issue について、選んだこと。省くと、何も選んでいない。 */
    decision?: LeftoverDecision;
    /** 状態の履歴の最後の1行の理由。省くと、履歴がない。 */
    lastReason?: StatusChangeReason | undefined;
    /** 状態の履歴の最後の1行の入口。省くと、残っていない。 */
    lastEntry?: DecisionEntry;
    /** ID で引ける、ほかのタスク。原因のタスクを引くのに使う。 */
    others?: readonly WorkItem[];
    /** タスクを原因として結んだ、不具合のタスクへのリンク。省くと、ない。 */
    defects?: readonly WorkItemLink[];
    /** 指摘の修正の読みが返す待ち。省くと、待っていない。 */
    findingFixWait?: FindingFixWait;
    /** ファクトリーが進めるのを待っているかの読み。省くと、待っていない。 */
    factoryWait?: PullRequestWaits["factoryWaitOf"];
    /** PR の待ちの読み。省くと、待つものがない。 */
    pullRequestWait?: PullRequestWaits["waitOf"];
    /** 並んでいる修正依頼の待ちの読み。省くと、枠を待つだけである。 */
    requestWait?: PullRequestWaits["requestWaitOf"];
    /** 人が頼み直したときの待ちの読み。省くと、枠を待つだけである。 */
    askedWait?: PullRequestWaits["askedWaitOf"];
    /** マージの後の CI の記録を読む保存先が返す値。省くと、記録がない。 */
    postMergeRecord?: PostMergeRecord;
    /** 監査の保存先が、マージした PR について返す答え。省くと、マージされた PR ではない。 */
    auditLookup?: AuditLookup;
    /** 監査の保存先が返す、監査が見直した PR と、それを作ったタスク。省くと、監査の記録がない。 */
    audited?: Audited;
    /** 省いて完了にした再レビューの記録。省くと、ない。 */
    skippedRereview?: Partial<SkippedRereview> | undefined;
    /** 生きているプロダクトに登録しているリポジトリ。省くと、プロダクトの `acme/web`。 */
    registered?: readonly string[];
  } = {},
) {
  const repository: WorkItemRepository = {
    add: () => {},
    listUnfinished: () => [],
    listFinished: () => [],
    countFinished: () => new Map(),
    findById: (id) =>
      [stored, ...(intake.others ?? [])].find((item) => item.id === id),
    findIdByNumber: () => undefined,
    update: () => {},
    markDeleted: () => false,
    restore: () => false,
    purgeDeletedBefore: () => 0,
    move: () => "moved",
    setStatus: () => false,
    finish: () => false,
    listStartCandidates: () => [],
    countByStatus: () => 0,
    countUnfinishedBySource: () => 0,
    markPatternJudged: () => false,
    clearPatternJudged: () => false,
    chooseRoutedPattern: () => false,
    startRevision: () => false,
    parkForInput: () => false,
    startContinuation: () => false,
    redoGate: () => false,
    redoMockup: () => false,
    approveSplit: () => false,
    lastStatusChange: () =>
      intake.lastReason === undefined
        ? undefined
        : {
            from: "awaiting_input",
            to: "done",
            entry: intake.lastEntry ?? null,
            reason: intake.lastReason,
            runId: "run-1",
          },
    countOpenPullRequests: () => 0,
    listDefects: (id) => (id === stored.id ? [...(intake.defects ?? [])] : []),
  };
  const blocks: Pick<StartBlocks, "get" | "reasonOf"> = intake.blocks ?? {
    get: () => mark,
    reasonOf: () => mark?.reason,
  };
  return createGetWorkItem({
    itemOverviews: { find: () => OVERVIEW },
    images: { list: () => IMAGES, listFailures: () => IMAGE_FAILURES },
    ciRepairsOf: (originRunId) => intake.ciRepairs?.[originRunId] ?? [],
    repository,
    splits: {
      findByParent: (parentId) =>
        intake.splitParent === true
          ? {
              parentId,
              runId: "run-1",
              approvedDigest: "digest-1",
              createdAt: NOW,
            }
          : undefined,
      findParentOf: (childId) =>
        intake.splitChild?.childId === childId
          ? intake.splitChild.parentId
          : undefined,
      listChildLinks: () => intake.childLinks ?? [],
    },
    products: {
      findRepository: () => undefined,
      findById: (id) =>
        [PRODUCT, EMPTY_PRODUCT, TWO_PRODUCT].find(
          (product) => product.id === id,
        ),
      listRegisteredRepositories: () =>
        (intake.registered ?? ["acme/web"]).map((fullName, index) => ({
          id: `repository-${index}`,
          productId: PRODUCT.id,
          fullName,
          githubId: null,
        })),
    },
    issues: {
      findByWorkItem: () => intake.issue,
      findChanges: () => intake.issueChanges ?? null,
      wasCanceledForClosedIssue: () => intake.canceledForClosedIssue === true,
    },
    postMerge: { findRecord: () => intake.postMergeRecord ?? null },
    audits: {
      findCandidate: () => intake.auditLookup ?? { kind: "not_merged" },
      findAudited: (auditWorkItemId) =>
        auditWorkItemId === stored.id ? intake.audited : undefined,
    },
    pullRequests: {
      findByWorkItem: (id) =>
        id === REVIEW_LINK.id ? intake.reviewPullRequest : intake.pullRequest,
      pullRequestCancelReason: () => intake.pullRequestCancelReason ?? null,
    },
    leftovers: {
      findTarget: () => intake.leftover,
      decisionOf: () => intake.decision,
    },
    runs: {
      // 控えは、PR を作った実行の ID で引く。ほかの ID では、何もない。
      prBodies: (originRunId) =>
        "prBody" in intake
          ? originRunId === RUN.id
            ? [intake.prBody ?? []].flat()
            : []
          : [omissionsSection([])],
      listByWorkItem: () => [
        ...newer,
        ...(latestRunResult === null
          ? []
          : [
              {
                ...RUN,
                startSha:
                  intake.startSha === undefined
                    ? RUN.startSha
                    : intake.startSha,
                result: latestRunResult,
                prNumber: intake.prNumber ?? null,
                report: intake.report ?? null,
              },
            ]),
      ],
    },
    closures: { findByWorkItem: () => intake.closure },
    inputRequests: {
      findOpen: () =>
        intake.openStop === true
          ? {
              ...OPEN_STOP,
              answeredAt: intake.answeredAt ?? null,
              note: intake.note ?? null,
              brief: intake.brief ?? null,
              ...(intake.facts === undefined
                ? {}
                : { facts: intake.facts, factsUnreadable: false }),
            }
          : undefined,
    },
    changeRequests: {
      findQueued: () => queued,
      findByRunId: (runId) =>
        intake.started?.find((request) => request.runId === runId),
      listMarksByPullRequest: (_workItemId, originRunId) =>
        marksOf(
          [
            ...(queued === undefined ? [] : [queued]),
            ...(intake.started ?? []),
          ],
          originRunId,
        ),
    },
    blocks,
    holds: { holdOf: () => intake.hold ?? null },
    conflicts: {
      has: (id) => intake.conflictingRunIds?.includes(id) ?? false,
    },
    backoff: { untilMs: () => intake.backoffUntilMs ?? 0 },
    automatedIdle: () => intake.automatedIdle,
    factoryStops: () => intake.factoryStops ?? [],
    findingHolds: { labelOf: () => intake.findingLabel },
    reviewHold: () => intake.reviewHeld ?? false,
    findingFixes: {
      waitOf: () => intake.findingFixWait ?? null,
    },
    pullRequestWaits: {
      reviewWaitOf: () => null,
      factoryWaitOf: intake.factoryWait ?? (() => null),
      waitOf: (item, runs) =>
        intake.pullRequestWait === undefined
          ? null
          : intake.pullRequestWait(item, runs),
      requestWaitOf: (request, origin) =>
        intake.requestWait === undefined
          ? null
          : intake.requestWait(request, origin),
      askedWaitOf: (workItemId, origin) =>
        intake.askedWait === undefined
          ? null
          : intake.askedWait(workItemId, origin),
    },
    fixRereviews: {
      findSkipped: (reviewItemId) =>
        intake.skippedRereview === undefined
          ? undefined
          : {
              reviewRunId: "run-1",
              reviewItemId,
              currentReview: true,
              pullRequest: PULL_REQUEST,
              fixRun: { id: "run-fix", pushedSha: "b".repeat(40) },
              pullRequestEnded: false,
              ...intake.skippedRereview,
            },
    },
    reviewLinks: {
      reviewOf: () => intake.review ?? null,
      originItemOf: () => intake.originItem ?? null,
      originForHandoff: () => null,
    },
    settings: {
      get: () => ({
        ...DEFAULT_FACTORY_SETTINGS,
        pullRequestReview: intake.reviewSettings?.review ?? true,
        pullRequestReviewPosting: intake.reviewSettings?.posting ?? true,
        reviewFindingFix: intake.findingFix ?? true,
      }),
    },
    clock: { now: () => NOW },
  });
}

const ISSUE: IssueLocation = {
  id: "I_1",
  repository: "acme/blog",
  repositoryId: "R_1",
  number: 12,
  url: "https://github.com/acme/blog/issues/12",
};

const PULL_REQUEST: PullRequestTarget = {
  id: "PR_1",
  repository: "acme/blog",
  repositoryId: "R_1",
  number: 31,
  url: "https://github.com/acme/blog/pull/31",
  headShaAtLabel: "a".repeat(40),
  superseded: false,
  rereviewPending: null,
  relabelKept: false,
};

describe("createGetWorkItem", () => {
  test("returns the item with the id", () => {
    const getWorkItem = setUp(ITEM);

    const result = getWorkItem("id-1");

    expect(result).toEqual({
      ...ITEM,
      effectiveRepository: null,
      startBlocker: "no_product",
      configIssues: null,
      extensionIssues: null,
      canceledMidRun: false,
      patternJudgementPending: true,
      inputRequest: null,
      commentIntake: null,
      commentIntakeResumesAtMs: null,
      confirmRunId: null,
      splitParent: false,
      split: null,
      parent: null,
      siblingBlocks: null,
      children: [],
      childrenProgress: null,
      changeRequest: null,
      pullRequestConflicting: false,
      ciRepairs: [],
      openPointCount: 0,
      issue: null,
      pullRequest: null,
      cancelReason: null,
      rereviewPending: null,
      relabelKept: false,
      findingFixWait: null,
      continuationWait: null,
      factoryWait: null,
      pullRequestWait: null,
      runningFix: null,
      doneReason: null,
      issueClose: null,
      issueDecidedOverMcp: null,
      issueLeftover: null,
      review: null,
      audit: null,
      auditRequestable: false,
      rereviewRequestable: false,
      originItem: null,
      cause: null,
      defects: [],
      postMerge: null,
      overview: OVERVIEW,
      images: IMAGES,
      imageFailures: IMAGE_FAILURES,
    });
  });

  test.each<
    [
      string,
      WorkItem["status"],
      StatusChangeReason | undefined,
      "no_change_needed" | "pr_merged" | "pr_closed" | null,
    ]
  >([
    [
      "a done item that a person completed without a change",
      "done",
      "no_change_needed",
      "no_change_needed",
    ],
    ["a done item that a person confirmed", "done", "confirmed", null],
    ["a done item whose pull request was merged", "done", "pr_merged", null],
    ["a done item with no history", "done", undefined, null],
    ["an item that is not done", "canceled", "no_change_needed", null],
  ])(
    "gives the reason of a done item (%s)",
    (_case, status, lastReason, expected) => {
      const getWorkItem = setUp(
        { ...ITEM, status },
        undefined,
        "failed",
        undefined,
        [],
        {
          lastReason,
        },
      );

      expect(getWorkItem("id-1")?.doneReason).toBe(expected);
    },
  );

  test.each([
    ["no_change_needed", "mcp", "no_change_needed_over_mcp"],
    ["no_change_needed", "phone", "no_change_needed"],
    ["confirmed", "mcp", "confirmed_over_mcp"],
    ["confirmed", "screen", null],
  ] as const)(
    "gives the reason of an item that was done with %s from %s",
    (lastReason, lastEntry, expected) => {
      const getWorkItem = setUp(
        { ...ITEM, status: "done" },
        undefined,
        "failed",
        undefined,
        [],
        { lastReason, lastEntry },
      );

      expect(getWorkItem("id-1")?.doneReason).toBe(expected);
    },
  );

  describe("the re-label that was kept while the review ran", () => {
    function kept(
      status: WorkItem["status"],
      options: {
        readonly relabelKept?: boolean;
        readonly review?: boolean;
        readonly posting?: boolean;
      } = {},
    ) {
      return setUp(
        { ...ITEM, status, source: "github_pull_request" },
        undefined,
        "failed",
        undefined,
        [],
        {
          pullRequest: {
            ...PULL_REQUEST,
            relabelKept: options.relabelKept ?? true,
          },
          reviewSettings: options,
        },
      )("id-1")?.relabelKept;
    }

    test("tells that a reported item has a kept re-label that waits for the post", () => {
      expect(kept("reported")).toBe(true);
    });

    test("tells nothing for an item that is not reported", () => {
      expect(kept("running")).toBe(false);
    });

    test("tells nothing for an item that has no kept re-label", () => {
      expect(kept("reported", { relabelKept: false })).toBe(false);
    });

    test("tells nothing when the posting is off, since the re-review starts at once", () => {
      expect(kept("reported", { posting: false })).toBe(false);
    });

    test("tells nothing when the review of pull requests is off", () => {
      expect(kept("reported", { review: false })).toBe(false);
    });

    test("tells nothing for an item that has no pull request record", () => {
      expect(setUp({ ...ITEM, status: "reported" })("id-1")?.relabelKept).toBe(
        false,
      );
    });
  });

  describe("the re-review that an item waits for", () => {
    function waiting(
      status: WorkItem["status"],
      pending: PullRequestTarget["rereviewPending"],
    ) {
      return setUp(
        { ...ITEM, status, source: "github_pull_request" },
        undefined,
        "failed",
        undefined,
        [],
        { pullRequest: { ...PULL_REQUEST, rereviewPending: pending } },
      )("id-1")?.rereviewPending;
    }

    test.each(["reply", "relabel"] as const)(
      "gives the trigger of a waiting item (%s)",
      (pending) => {
        expect(waiting("todo", pending)).toBe(pending);
      },
    );

    test("gives nothing for an item that is not waiting", () => {
      expect(waiting("running", "reply")).toBeNull();
    });

    test("gives nothing for an item that waits for no re-review", () => {
      expect(waiting("todo", null)).toBeNull();
    });

    test("gives nothing for an item that has no pull request record", () => {
      expect(
        setUp({ ...ITEM, status: "todo" })("id-1")?.rereviewPending,
      ).toBeNull();
    });
  });

  test.each(["review_clean", "review_nits_fixed"] as const)(
    "gives the reason of a review item that the factory finished by itself (%s)",
    (lastReason) => {
      const getWorkItem = setUp(
        { ...ITEM, status: "done", source: "github_pull_request" },
        undefined,
        "failed",
        undefined,
        [],
        { lastReason },
      );

      expect(getWorkItem("id-1")?.doneReason).toBe(lastReason);
    },
  );

  test.each([
    ["the re-review was skipped", {}, true],
    ["another reason finished it", { lastReason: "review_clean" }, false],
    [
      "no skipped re-review is on record",
      { skippedRereview: undefined },
      false,
    ],
    [
      "another review took its place",
      { skippedRereview: { currentReview: false } },
      false,
    ],
    [
      "the pull request ended",
      { skippedRereview: { pullRequestEnded: true } },
      false,
    ],
    [
      "the review of pull requests is off",
      { reviewSettings: { review: false } },
      false,
    ],
    ["the fix of findings is off", { findingFix: false }, false],
  ] as const)(
    "says whether the user may ask for the re-review when %s",
    (_case, overrides, expected) => {
      const getWorkItem = setUp(
        { ...ITEM, status: "done", source: "github_pull_request" },
        undefined,
        "failed",
        undefined,
        [],
        { lastReason: "review_nits_fixed", skippedRereview: {}, ...overrides },
      );

      expect(getWorkItem("id-1")?.rereviewRequestable).toBe(expected);
    },
  );

  test("gives no reason of an audit that something else finished", () => {
    const getWorkItem = setUp(
      { ...ITEM, status: "done", kind: "investigation", source: "audit" },
      undefined,
      "failed",
      undefined,
      [],
      { lastReason: "pr_merged" },
    );

    expect(getWorkItem("id-1")?.doneReason).toBeNull();
  });

  test("gives the reason of an audit that the factory finished because it found no problem", () => {
    const getWorkItem = setUp(
      { ...ITEM, status: "done", kind: "investigation", source: "audit" },
      undefined,
      "failed",
      undefined,
      [],
      { lastReason: "audit_clean" },
    );

    expect(getWorkItem("id-1")?.doneReason).toBe("audit_clean");
  });

  test("gives the reason of an audit that the factory finished after recording its findings", () => {
    const getWorkItem = setUp(
      { ...ITEM, status: "done", kind: "investigation", source: "audit" },
      undefined,
      "failed",
      undefined,
      [],
      { lastReason: "audit_recorded" },
    );

    expect(getWorkItem("id-1")?.doneReason).toBe("audit_recorded");
  });

  test("gives no reason for an item that is not an audit even with the reason of a recorded audit", () => {
    const getWorkItem = setUp(
      { ...ITEM, status: "done", kind: "investigation", source: "ui" },
      undefined,
      "failed",
      undefined,
      [],
      { lastReason: "audit_recorded" },
    );

    expect(getWorkItem("id-1")?.doneReason).toBeNull();
  });

  test("gives no reason for an item that is not an audit even with the reason of an audit", () => {
    const getWorkItem = setUp(
      { ...ITEM, status: "done", kind: "investigation", source: "ui" },
      undefined,
      "failed",
      undefined,
      [],
      { lastReason: "audit_clean" },
    );

    expect(getWorkItem("id-1")?.doneReason).toBeNull();
  });

  test("gives no reason for an audit that a person confirmed", () => {
    const getWorkItem = setUp(
      { ...ITEM, status: "done", kind: "investigation", source: "audit" },
      undefined,
      "failed",
      undefined,
      [],
      { lastReason: "confirmed" },
    );

    expect(getWorkItem("id-1")?.doneReason).toBeNull();
  });

  test.each([
    ["merged", "pr_merged"],
    ["closed", "pr_closed"],
  ] as const)(
    "gives the reason of a review item that was finished because its pull request was %s",
    (_case, reason) => {
      const getWorkItem = setUp(
        { ...ITEM, status: "done", source: "github_pull_request" },
        undefined,
        "failed",
        undefined,
        [],
        { lastReason: reason },
      );

      expect(getWorkItem("id-1")?.doneReason).toBe(reason);
    },
  );

  describe("what happens to the Issue of an item completed without a change", () => {
    const AT = new Date("2026-12-11T09:00:00.000Z");
    const PENDING: IssueClosureRecord = {
      requestedAt: AT,
      commentedAt: null,
      closedAt: null,
      gaveUpAt: null,
    };

    function issueClose(
      overrides: {
        source?: WorkItem["source"];
        lastReason?: StatusChangeReason;
        lastEntry?: "mcp";
        closure?: IssueClosureRecord;
        status?: WorkItem["status"];
        withIssue?: boolean;
      } = {},
    ) {
      const {
        source = "github_issue",
        status = "done",
        withIssue = true,
      } = overrides;
      const getWorkItem = setUp(
        { ...ITEM, source, status },
        undefined,
        "failed",
        undefined,
        [],
        {
          lastReason: overrides.lastReason ?? "no_change_needed",
          ...(withIssue ? { issue: ISSUE } : {}),
          ...(overrides.lastEntry === undefined
            ? {}
            : { lastEntry: overrides.lastEntry }),
          ...(overrides.closure === undefined
            ? {}
            : { closure: overrides.closure }),
        },
      );
      return getWorkItem("id-1")?.issueClose;
    }

    test("says that the person chose to keep the Issue open when no plan was recorded", () => {
      expect(issueClose()).toBe("keep_open");
    });

    test("tells the same of an item that was completed over MCP", () => {
      expect(issueClose({ lastEntry: "mcp" })).toBe("keep_open");
    });

    test.each([
      ["a plan that is not settled", PENDING, "pending"],
      ["a plan that closed the Issue", { ...PENDING, closedAt: AT }, "closed"],
      ["a plan that gave up", { ...PENDING, gaveUpAt: AT }, "failed"],
    ] as const)("tells %s", (_case, closure, expected) => {
      expect(issueClose({ closure })).toBe(expected);
    });

    test.each([
      ["an item that did not come from an Issue", { source: "ui" as const }],
      ["an item whose Issue is not tied to it any more", { withIssue: false }],
      [
        "an item completed for another reason",
        { lastReason: "confirmed" as const },
      ],
      ["an item that is not done", { status: "canceled" as const }],
    ])("tells nothing for %s", (_case, overrides) => {
      expect(issueClose({ ...overrides, closure: PENDING })).toBeNull();
    });
  });

  test("tells that the Issue of a merged item stayed open", () => {
    const getWorkItem = setUp(
      { ...ITEM, source: "github_issue", status: "done" },
      undefined,
      "succeeded",
      undefined,
      [],
      {
        issue: ISSUE,
        leftover: {
          workItemId: "id-1",
          workItemNumber: 1,
          title: "Title",
          runId: "run-1",
          mergedAt: NOW,
          pullRequest: {
            repository: "acme/blog",
            repositoryId: "R_1",
            number: 31,
            url: PULL_REQUEST.url,
          },
          issue: ISSUE,
          record: {
            openSeenAt: NOW,
            unreadableAt: null,
            closedSeenAt: null,
            keptAt: null,
          },
          closure: undefined,
        },
      },
    );

    expect(getWorkItem("id-1")?.issueLeftover).toEqual({
      state: "open",
      closable: true,
      omissions: { kind: "listed", parts: [] },
      pullRequestUrl: PULL_REQUEST.url,
    });
  });

  test("returns the Issue that an item from an Issue came from", () => {
    const getWorkItem = setUp(
      { ...ITEM, source: "github_issue" },
      undefined,
      null,
      undefined,
      [],
      { issue: ISSUE },
    );

    expect(getWorkItem("id-1")?.issue).toEqual({
      repository: "acme/blog",
      number: 12,
      url: "https://github.com/acme/blog/issues/12",
      changes: null,
    });
  });

  test("returns no Issue for an item from an Issue whose link is gone", () => {
    const getWorkItem = setUp({ ...ITEM, source: "github_issue" });

    expect(getWorkItem("id-1")?.issue).toBeNull();
  });

  test("returns no Issue for an item that did not come from an Issue", () => {
    const getWorkItem = setUp(ITEM, undefined, null, undefined, [], {
      issue: ISSUE,
    });

    expect(getWorkItem("id-1")?.issue).toBeNull();
  });

  describe("the changes of the Issue", () => {
    const EDITED = new Date("2026-12-10T09:00:00.000Z");
    const COMMENTED = new Date("2026-12-10T10:00:00.000Z");
    const CHANGES: IssueChanges = {
      bodyEditedAt: EDITED,
      newComments: 2,
      latestCommentAt: COMMENTED,
    };

    function changesOf(
      status: WorkItem["status"],
      issueChanges: IssueChanges | undefined,
    ) {
      const getWorkItem = setUp(
        { ...ITEM, source: "github_issue", status },
        undefined,
        null,
        undefined,
        [],
        {
          issue: ISSUE,
          ...(issueChanges === undefined ? {} : { issueChanges }),
        },
      );
      return getWorkItem("id-1")?.issue?.changes;
    }

    test("tells the edit, the count of the comments and the latest time", () => {
      expect(changesOf("todo", CHANGES)).toEqual({
        bodyEditedAt: EDITED,
        newComments: 2,
        latestAt: COMMENTED,
      });
    });

    test("tells the edit as the latest time when there are no comments", () => {
      expect(
        changesOf("todo", {
          bodyEditedAt: EDITED,
          newComments: 0,
          latestCommentAt: null,
        })?.latestAt,
      ).toEqual(EDITED);
    });

    test("tells nothing when there is no change", () => {
      expect(changesOf("todo", undefined)).toBeNull();
    });

    test("tells nothing when the change has no time", () => {
      expect(
        changesOf("todo", {
          bodyEditedAt: null,
          newComments: 1,
          latestCommentAt: null,
        }),
      ).toBeNull();
    });

    test.each(["done", "canceled"] as const)(
      "tells nothing for an item that is %s",
      (status) => {
        expect(changesOf(status, CHANGES)).toBeNull();
      },
    );

    test.each(["running", "in_review", "failed"] as const)(
      "tells the change of an item that is %s",
      (status) => {
        expect(changesOf(status, CHANGES)).not.toBeNull();
      },
    );
  });

  test("tells that a canceled item was canceled because its Issue was closed", () => {
    const getWorkItem = setUp(
      { ...ITEM, source: "github_issue", status: "canceled" },
      undefined,
      null,
      undefined,
      [],
      { issue: ISSUE, canceledForClosedIssue: true },
    );

    expect(getWorkItem("id-1")?.cancelReason).toBe("issue_closed");
  });

  test("returns the pull request that a review item came from", () => {
    const getWorkItem = setUp(
      { ...ITEM, source: "github_pull_request" },
      undefined,
      null,
      undefined,
      [],
      { pullRequest: PULL_REQUEST },
    );

    expect(getWorkItem("id-1")?.pullRequest).toEqual({
      repository: "acme/blog",
      number: 31,
      url: "https://github.com/acme/blog/pull/31",
    });
  });

  test("returns no pull request for an item whose link is gone", () => {
    const getWorkItem = setUp({ ...ITEM, source: "github_pull_request" });

    expect(getWorkItem("id-1")?.pullRequest).toBeNull();
  });

  test("returns no pull request for an item that did not come from one", () => {
    const getWorkItem = setUp(ITEM, undefined, null, undefined, [], {
      pullRequest: PULL_REQUEST,
    });

    expect(getWorkItem("id-1")?.pullRequest).toBeNull();
  });

  test("tells that a canceled review item was canceled because a newer item reviews its pull request", () => {
    const getWorkItem = setUp(
      { ...ITEM, source: "github_pull_request", status: "canceled" },
      undefined,
      null,
      undefined,
      [],
      { pullRequest: PULL_REQUEST, pullRequestCancelReason: "pr_taken" },
    );

    expect(getWorkItem("id-1")?.cancelReason).toBe("pr_taken");
  });

  test("does not offer to undo the cancel for a newer item", () => {
    const getWorkItem = setUp(
      { ...ITEM, source: "github_pull_request", status: "canceled" },
      undefined,
      null,
      undefined,
      [{ ...RUN, result: "canceled" }],
      { pullRequest: PULL_REQUEST, pullRequestCancelReason: "pr_taken" },
    );

    expect(getWorkItem("id-1")?.canceledMidRun).toBe(false);
  });

  test("tells that a canceled review item was canceled because its pull request was closed", () => {
    const getWorkItem = setUp(
      { ...ITEM, source: "github_pull_request", status: "canceled" },
      undefined,
      null,
      undefined,
      [],
      { pullRequest: PULL_REQUEST, pullRequestCancelReason: "pr_closed" },
    );

    expect(getWorkItem("id-1")?.cancelReason).toBe("pr_closed");
  });

  test("does not take a review item canceled for a closed pull request as canceled mid run, although its run was canceled", () => {
    const getWorkItem = setUp(
      { ...ITEM, source: "github_pull_request", status: "canceled" },
      undefined,
      "canceled",
      undefined,
      [],
      { pullRequest: PULL_REQUEST, pullRequestCancelReason: "pr_closed" },
    );

    expect(getWorkItem("id-1")?.canceledMidRun).toBe(false);
  });

  test("gives no reason for a canceled review item that a person canceled", () => {
    const getWorkItem = setUp({
      ...ITEM,
      source: "github_pull_request",
      status: "canceled",
    });

    expect(getWorkItem("id-1")?.cancelReason).toBeNull();
  });

  test("ignores the pull request reason for an item that is not from a pull request", () => {
    const getWorkItem = setUp(
      { ...ITEM, status: "canceled" },
      undefined,
      null,
      undefined,
      [],
      {
        pullRequestCancelReason: "pr_closed",
      },
    );

    expect(getWorkItem("id-1")?.cancelReason).toBeNull();
  });

  test("gives no reason for a canceled item that a person canceled", () => {
    const getWorkItem = setUp({ ...ITEM, status: "canceled" });

    expect(getWorkItem("id-1")?.cancelReason).toBeNull();
  });

  test("gives no reason for an item that is not canceled, also when it was canceled before", () => {
    const getWorkItem = setUp(ITEM, undefined, null, undefined, [], {
      canceledForClosedIssue: true,
    });

    expect(getWorkItem("id-1")?.cancelReason).toBeNull();
  });

  test("fills the queued change request", () => {
    const getWorkItem = setUp(ITEM, undefined, null, QUEUED_REQUEST);

    expect(getWorkItem("id-1")?.changeRequest).toEqual({
      entries: QUEUED_REQUEST.entries,
      requestedAt: QUEUED_REQUEST.requestedAt,
      willStart: true,
      wait: null,
      outlook: {
        neverStarts: false,
        mayBecomeFindings: false,
        keepsFindingsWaiting: false,
        reviewMayFollow: false,
      },
      askedWait: null,
    });
  });

  test("tells what the pull request waits for, read from the item and all of its runs", () => {
    const wait = {
      reason: "review_blocked",
      cause: "ci_running",
      actor: "factory",
    } as const;
    const asked: unknown[] = [];
    const item: WorkItem = { ...ITEM, status: "in_review" };
    const getWorkItem = setUp(item, undefined, null, undefined, [RUN], {
      pullRequestWait: (...args) => {
        asked.push(args);
        return wait;
      },
    });

    expect(getWorkItem("id-1")?.pullRequestWait).toEqual(wait);
    expect(asked).toEqual([[item, [RUN]]]);
  });

  test.each([
    ["in_review", "gave_up", 1],
    ["in_review", "fixing", 1],
    ["running", "fixing", 1],
    ["paused", "fixing", 1],
    ["running", "gave_up", 0],
    ["paused", "pushed", 0],
    ["done", "gave_up", 0],
  ] as const)(
    "tells the failed CI of the pull request in review and while it is fixed: %s, %s",
    (status, state, count) => {
      const failure: CiRepair = {
        id: "repair-1",
        workItemId: "id-1",
        originRunId: RUN.id,
        headSha: "a".repeat(40),
        state,
        cause: "undecided",
        reason: "cause_undecided",
        rerun: null,
        detectedAt: RUN.startedAt,
        diagnosedAt: null,
        finishedAt: null,
      };
      const getWorkItem = setUp(
        { ...ITEM, status },
        undefined,
        null,
        undefined,
        [RUN],
        { ciRepairs: { [RUN.id]: [failure] } },
      );

      expect(getWorkItem("id-1")?.ciRepairs).toHaveLength(count);
    },
  );

  test("tells no failed CI while the first run makes the pull request", () => {
    const getWorkItem = setUp(
      { ...ITEM, status: "running" },
      undefined,
      null,
      undefined,
      [RUN],
    );

    expect(getWorkItem("id-1")?.ciRepairs).toEqual([]);
  });

  test("answers the detail when the re-review record of the review cannot be read", () => {
    const rereviewError = new Error("Invalid fix re-review row");
    const errors: unknown[] = [];
    const waits = createPullRequestWaits({
      ciRepair: () => undefined,
      workItems: { findById: () => undefined },
      products: { findById: () => undefined },
      runs: {
        listByWorkItem: () => [],
        listPaused: () => [],
        listLatest: () => new Map([["review-1", { id: "review-run-1" }]]),
      },
      pullRequests: { findByWorkItem: () => undefined },
      conflicts: { has: () => false, awaitsReview: () => false },
      changeRequests: { findQueued: () => undefined },
      inputRequests: { findOpen: () => undefined },
      fixRereviews: {
        listByWorkItem: () => {
          throw rereviewError;
        },
      },
      settings: {
        get: () => ({
          ...DEFAULT_FACTORY_SETTINGS,
          pullRequestReview: true,
          reviewFindingFix: true,
        }),
      },
      blocks: createStartBlocks(),
      findingHolds: { labelOf: () => "present" },
      reviewHold: () => false,
      reviewLinks: {
        reviewItemsOf: () => ({
          items: [
            {
              ...ITEM,
              id: "review-1",
              number: 2,
              kind: "review",
              status: "reported",
            },
          ],
          verified: true,
        }),
      },
      findingFixes: { readWaitOf: () => null, handoffUndecided: () => false },
      cleanReviews: { postPending: () => false },
      automatedIdle: () => undefined,
      factoryStops: () => [],
      overlapOf: () => undefined,
      clock: { now: () => NOW },
      onError: (error) => errors.push(error),
    });
    const item: WorkItem = { ...ITEM, status: "in_review" };
    const getWorkItem = setUp(
      item,
      undefined,
      null,
      undefined,
      [{ ...RUN, prNumber: 7 }],
      {
        pullRequestWait: waits.waitOf,
      },
    );

    expect(getWorkItem("id-1")).toMatchObject({
      id: "id-1",
      pullRequestWait: null,
    });
    expect(errors).toEqual([rereviewError]);
  });

  test("tells what stops the queued request, read from the run that made the pull request", () => {
    const stop = { cause: "auto_run_off", actor: "person" } as const;
    const asked: unknown[] = [];
    const revision: Run = { ...RUN, id: "run-2", originRunId: "run-1" };
    const getWorkItem = setUp(
      { ...ITEM, status: "in_review" },
      undefined,
      null,
      QUEUED_REQUEST,
      [revision, RUN],
      {
        requestWait: (request, origin) => {
          asked.push(request.id, origin?.id);
          return stop;
        },
      },
    );

    expect(getWorkItem("id-1")?.changeRequest?.wait).toEqual(stop);
    expect(asked).toEqual(["request-1", "run-1"]);
  });

  test("tells what stops the request after a person asks again, read from the run that made the pull request", () => {
    const stop = { cause: "usage_limited", actor: "factory" } as const;
    const asked: unknown[] = [];
    const getWorkItem = setUp(
      { ...ITEM, status: "in_review" },
      undefined,
      "succeeded",
      QUEUED_REQUEST,
      [],
      {
        askedWait: (workItemId, origin) => {
          asked.push(workItemId, origin?.id);
          return stop;
        },
      },
    );

    expect(getWorkItem("id-1")?.changeRequest?.askedWait).toEqual(stop);
    expect(asked).toEqual(["id-1", "run-1"]);
  });

  describe("what can happen after the queued request", () => {
    const requestWith = (
      kind: ChangeRequest["entries"][number]["kind"],
    ): ChangeRequest => ({
      ...QUEUED_REQUEST,
      entries: [
        { id: "entry-k", kind, github: null, body: "Do it.", reply: null },
      ],
    });
    const outlookOf = (
      request: ChangeRequest,
      intake: Parameters<typeof setUp>[5],
      item: Partial<WorkItem> = { status: "in_review" },
    ) =>
      setUp({ ...ITEM, ...item }, undefined, "succeeded", request, [], {
        prNumber: 12,
        ...intake,
      })("id-1")?.changeRequest?.outlook;

    test("keeps the findings of a reported review waiting behind a request of a human", () => {
      expect(outlookOf(QUEUED_REQUEST, { review: REVIEW_LINK })).toEqual({
        neverStarts: false,
        mayBecomeFindings: false,
        keepsFindingsWaiting: true,
        reviewMayFollow: false,
      });
    });

    test.each<[string, ChangeRequest, Partial<ReviewLink>]>([
      ["the review is done", QUEUED_REQUEST, { status: "done" }],
      ["the review has no findings", QUEUED_REQUEST, { findingCount: 0 }],
      ["the count is not known", QUEUED_REQUEST, { findingCount: null }],
      ["the request holds only findings", requestWith("review_finding"), {}],
      [
        "the request holds only the resolution of the factory",
        requestWith("auto_conflict"),
        {},
      ],
    ])("keeps no findings waiting when %s", (_case, request, review) => {
      expect(
        outlookOf(request, { review: { ...REVIEW_LINK, ...review } })
          ?.keepsFindingsWaiting,
      ).toBe(false);
    });

    test("lets the resolution of the factory become findings only while they are undecided", () => {
      const request = requestWith("auto_conflict");

      expect(
        [true, false].map(
          (reviewHeld) =>
            outlookOf(request, { review: REVIEW_LINK, reviewHeld })
              ?.mayBecomeFindings,
        ),
      ).toEqual([true, false]);
    });

    test("lets a review follow a request while the review waits to start", () => {
      expect(
        outlookOf(QUEUED_REQUEST, {
          review: { ...REVIEW_LINK, status: "todo" },
        })?.reviewMayFollow,
      ).toBe(true);
    });

    // 付け直しの再レビューは、修正の後でも始まる。付け直すよう案内すると、済ませたことを、もう一度頼むことになる。
    test.each<[string, boolean, boolean, boolean]>([
      ["a re-label is kept", true, true, true],
      ["no re-label is kept", false, true, false],
      ["the review of pull requests is off", true, false, false],
    ])(
      "tells whether a review follows a request when %s",
      (_case, relabelKept, reviews, expected) => {
        expect(
          outlookOf(QUEUED_REQUEST, {
            review: REVIEW_LINK,
            reviewPullRequest: { ...PULL_REQUEST, relabelKept },
            reviewSettings: { review: reviews },
          })?.reviewMayFollow,
        ).toBe(expected);
      },
    );

    test("never starts a request that is left on a merged pull request", () => {
      expect(
        outlookOf(
          QUEUED_REQUEST,
          { lastReason: "pr_merged" },
          { status: "done" },
        )?.neverStarts,
      ).toBe(true);
    });
  });

  describe("the fix that runs", () => {
    const FIX: Run = {
      ...RUN,
      id: "run-2",
      originRunId: "run-1",
      result: "running",
    };
    const STARTED: ChangeRequest = { ...QUEUED_REQUEST, runId: "run-2" };
    const runningFixOf = (
      status: WorkItem["status"],
      run: Run,
      intake: Parameters<typeof setUp>[5] = {},
    ) =>
      setUp({ ...ITEM, status }, undefined, "succeeded", undefined, [run], {
        started: [STARTED],
        review: REVIEW_LINK,
        ...intake,
      })("id-1")?.runningFix;

    test.each(["running", "paused"] as const)(
      "tells that no review follows a fix of a human that is %s",
      (status) => {
        expect(runningFixOf(status, { ...FIX, result: status })).toEqual({
          reviewMayFollow: false,
        });
      },
    );

    test("tells that a review can follow while a re-label is kept", () => {
      expect(
        runningFixOf("running", FIX, {
          reviewPullRequest: { ...PULL_REQUEST, relabelKept: true },
        }),
      ).toEqual({ reviewMayFollow: true });
    });

    test("tells that a review can follow while it waits to start", () => {
      expect(
        runningFixOf("running", FIX, {
          review: { ...REVIEW_LINK, status: "todo" },
        }),
      ).toEqual({ reviewMayFollow: true });
    });

    test.each<[string, WorkItem["status"], Run]>([
      ["the run is not the one of a request", "running", { ...FIX, id: "x" }],
      ["the item is paused and the run is not", "paused", FIX],
      ["the item is in review", "in_review", { ...FIX, result: "succeeded" }],
      // タスクと実行の結果は、終わった後も同じ値になりうる。
      [
        "the item and the run are canceled",
        "canceled",
        { ...FIX, result: "canceled" },
      ],
    ])("tells of no fix when %s", (_case, status, run) => {
      expect(runningFixOf(status, run)).toBeNull();
    });
  });

  describe("a queued request that holds only review findings", () => {
    const FINDINGS: ChangeRequest = {
      ...QUEUED_REQUEST,
      entries: [
        {
          id: "entry-f",
          kind: "review_finding",
          github: null,
          finding: {
            reviewRunId: "run-review",
            index: 0,
            reviewedHeadSha: "a".repeat(40),
            label: "imo",
            depth: null,
            path: "src/a.ts",
            line: 3,
            title: "Reads twice",
          },
          body: "The second read can be stale.",
          reply: null,
        },
      ],
    };

    function stateOf(intake: Parameters<typeof setUp>[5]) {
      const request = setUp(
        ITEM,
        undefined,
        null,
        FINDINGS,
        [],
        intake,
      )("id-1")?.changeRequest;
      return request?.willStart;
    }

    test("will start once the label was checked and is there", () => {
      expect(stateOf({ findingLabel: "present" })).toBe(true);
    });

    test.each<[string, Parameters<typeof setUp>[5]]>([
      [
        "the switch of the fix is off",
        { findingFix: false, findingLabel: "present" },
      ],
      [
        "the review of pull requests is off",
        {
          reviewSettings: { review: false, posting: true },
          findingLabel: "present",
        },
      ],
      ["the label is gone", { findingLabel: "gone" }],
      ["the label was not checked yet", {}],
    ])("does not start while %s", (_case, intake) => {
      expect(stateOf(intake)).toBe(false);
    });

    test("does not hold a request that a typed entry is queued with", () => {
      const mixed: ChangeRequest = {
        ...FINDINGS,
        entries: [...FINDINGS.entries, ...QUEUED_REQUEST.entries],
      };

      const request = setUp(ITEM, undefined, null, mixed, [], {
        findingFix: false,
        findingLabel: "gone",
      })("id-1")?.changeRequest;

      expect(request?.willStart).toBe(true);
    });
  });

  describe("whether the queued change request will start", () => {
    const AUTOMATIC: ChangeRequest = {
      ...QUEUED_REQUEST,
      entries: [
        {
          id: "entry-a",
          kind: "auto_conflict",
          github: null,
          body: "Resolve.",
          reply: null,
        },
      ],
    };
    const willStart = (
      request: ChangeRequest,
      mark?: Mark,
      automatedIdle?: ReturnType<
        Parameters<typeof createGetWorkItem>[0]["automatedIdle"]
      >,
    ) =>
      setUp(ITEM, mark, null, request, [], { automatedIdle })("id-1")
        ?.changeRequest?.willStart;

    test("tells that a request of the factory starts when nothing holds it", () => {
      expect(willStart(AUTOMATIC)).toBe(true);
    });

    test.each(["auto_run_off", "usage_limited", "usage_threshold"] as const)(
      "tells that a request of the factory does not start while %s",
      (reason) => {
        expect(willStart(AUTOMATIC, undefined, reason)).toBe(false);
      },
    );

    test("tells that a request of the factory does not start while the repository cannot be used", () => {
      expect(
        willStart(AUTOMATIC, { reason: "no_push", repository: "acme/web" }),
      ).toBe(false);
    });

    describe("while the findings of the review are undecided", () => {
      const COMMENT: ChangeRequest["entries"][number] = {
        id: "entry-c",
        kind: "issue_comment",
        github: null,
        body: "Rename it.",
        reply: null,
      };
      const willStartOf = (request: ChangeRequest, reviewHeld: boolean) =>
        setUp(
          { ...ITEM, status: "in_review" },
          undefined,
          "succeeded",
          request,
          [],
          { prNumber: 12, reviewHeld },
        )("id-1")?.changeRequest?.willStart;

      test("tells that a request of only the resolution of the factory does not start, and starts once they are decided", () => {
        expect([
          willStartOf(AUTOMATIC, true),
          willStartOf(AUTOMATIC, false),
        ]).toEqual([false, true]);
      });

      test("tells that a request that a GitHub comment is queued with starts", () => {
        expect(
          willStartOf(
            { ...AUTOMATIC, entries: [...AUTOMATIC.entries, COMMENT] },
            true,
          ),
        ).toBe(true);
      });

      test("tells that a request of a human starts", () => {
        expect(willStartOf(QUEUED_REQUEST, true)).toBe(true);
      });
    });

    test("tells that a request of a human starts whatever holds the automatic work", () => {
      expect(willStart(QUEUED_REQUEST, undefined, "usage_threshold")).toBe(
        true,
      );
    });
  });

  test("says that a waiting Issue item awaits the judgement of the pattern", () => {
    const getWorkItem = setUp({ ...ITEM, source: "github_issue" });

    expect(getWorkItem("id-1")?.patternJudgementPending).toBe(true);
  });

  test("says that an Issue item whose judgement was tried for this text does not await it", () => {
    const getWorkItem = setUp({
      ...ITEM,
      source: "github_issue",
      patternJudgedAt: ITEM.updatedAt,
    });

    expect(getWorkItem("id-1")?.patternJudgementPending).toBe(false);
  });

  test("says that an Issue item canceled in the middle of a run does not await it", () => {
    const getWorkItem = setUp(
      { ...ITEM, source: "github_issue", status: "canceled" },
      undefined,
      "canceled",
    );

    expect(getWorkItem("id-1")?.patternJudgementPending).toBe(false);
  });

  test("decides the cancel from the run that creates the pull request, not from a newer revision run", () => {
    const revision: Run = {
      ...RUN,
      id: "run-2",
      originRunId: "run-1",
      result: "succeeded",
    };
    const getWorkItem = setUp(
      { ...ITEM, status: "canceled" },
      undefined,
      "canceled",
      undefined,
      [revision],
    );

    expect(getWorkItem("id-1")?.canceledMidRun).toBe(true);
  });

  test.each<[string, Partial<Run>]>([
    ["failed", { result: "failed", failureKind: "branch_diverged" }],
    ["canceled", { result: "canceled" }],
  ])(
    "does not take an item in review for canceled when its newest run is a %s revision run",
    (_case, changes) => {
      const revision: Run = {
        ...RUN,
        id: "run-2",
        originRunId: "run-1",
        ...changes,
      };
      const getWorkItem = setUp(
        { ...ITEM, status: "in_review" },
        undefined,
        "succeeded",
        undefined,
        [revision],
      );

      expect([
        getWorkItem("id-1")?.status,
        getWorkItem("id-1")?.canceledMidRun,
      ]).toEqual(["in_review", false]);
    },
  );

  test("tells that an item canceled while it waited for input was canceled mid run", () => {
    const getWorkItem = setUp(
      { ...ITEM, status: "canceled" },
      undefined,
      "failed",
      undefined,
      [],
      { openStop: true },
    );

    expect(getWorkItem("id-1")?.canceledMidRun).toBe(true);
  });

  test("gives the open stop of an item that waits for input, as one that waits for an answer", () => {
    const getWorkItem = setUp(
      { ...ITEM, status: "awaiting_input" },
      undefined,
      "failed",
      undefined,
      [],
      { openStop: true },
    );

    expect(getWorkItem("id-1")?.inputRequest).toEqual({
      ...OPEN_STOP,
      state: "unanswered",
      completable: false,
      stopKind: null,
    });
  });

  describe("completable", () => {
    const START = "a".repeat(40);
    const UNTOUCHED: InputRequestFacts = {
      failedCheck: null,
      fixCount: 0,
      fixLimit: 2,
      activeMs: 1000,
      costUsd: 0.5,
      budgetUsd: 10,
      budgetLow: false,
      fixNotStarted: false,
      headSha: START,
      changes: { files: 0, additions: 0, deletions: 0, paths: [], omitted: 0 },
      uncommitted: { paths: [], omitted: 0 },
      reviewFlags: [],
    };

    function completable(intake: Parameters<typeof setUp>[5]) {
      const getWorkItem = setUp(
        { ...ITEM, status: "awaiting_input" },
        undefined,
        "failed",
        undefined,
        [],
        { openStop: true, ...intake },
      );
      return getWorkItem("id-1")?.inputRequest?.completable;
    }

    test("is true for a stop that waits for an answer and left the work untouched", () => {
      expect(completable({ facts: UNTOUCHED })).toBe(true);
    });

    test("is false for a stop whose facts could not be read", () => {
      expect(completable({})).toBe(false);
    });

    test("is false for a stop whose branch moved from the start commit", () => {
      expect(
        completable({ facts: { ...UNTOUCHED, headSha: "b".repeat(40) } }),
      ).toBe(false);
    });

    test("is false for a stop that left a change that is not committed", () => {
      expect(
        completable({
          facts: { ...UNTOUCHED, uncommitted: { paths: ["a.ts"], omitted: 0 } },
        }),
      ).toBe(false);
    });

    test("is false for a stop that a person answered already", () => {
      expect(completable({ facts: UNTOUCHED, answeredAt: new Date(0) })).toBe(
        false,
      );
    });

    test("is false when the run that stopped has no start commit", () => {
      expect(completable({ facts: UNTOUCHED, startSha: null })).toBe(false);
    });
  });

  test("gives the kind of the stop, as the list does", () => {
    const getWorkItem = setUp(
      { ...ITEM, status: "awaiting_input" },
      undefined,
      "failed",
      undefined,
      [],
      {
        openStop: true,
        brief: {
          kind: "decide",
          headline: "止まった",
          facts: [],
          questions: [],
        },
      },
    );

    expect(getWorkItem("id-1")?.inputRequest?.stopKind).toBe("decide");
  });

  test("gives no kind of a stop that a person answered already, as the list does", () => {
    const getWorkItem = setUp(
      { ...ITEM, status: "awaiting_input" },
      undefined,
      "failed",
      undefined,
      [],
      {
        openStop: true,
        answeredAt: new Date(0),
        brief: {
          kind: "decide",
          headline: "止まった",
          facts: [],
          questions: [],
        },
      },
    );

    expect(getWorkItem("id-1")?.inputRequest?.stopKind).toBeNull();
  });

  test("gives the note and the time of the answer with the stop", () => {
    const answeredAt = new Date("2026-12-03T00:00:00.000Z");
    const getWorkItem = setUp(
      { ...ITEM, status: "awaiting_input" },
      undefined,
      "failed",
      undefined,
      [],
      { openStop: true, answeredAt, note: "Use the second option." },
    );

    expect(getWorkItem("id-1")?.inputRequest).toEqual(
      expect.objectContaining({
        answeredAt,
        note: "Use the second option.",
      }),
    );
  });

  test("gives the open stop that a person answered, as one that waits for a slot", () => {
    const getWorkItem = setUp(
      { ...ITEM, status: "awaiting_input" },
      undefined,
      "failed",
      undefined,
      [],
      { openStop: true, answeredAt: new Date("2026-12-03T00:00:00.000Z") },
    );

    expect(getWorkItem("id-1")?.inputRequest?.state).toBe("queued");
  });

  test("tells why an answered item does not go on yet", () => {
    const getWorkItem = setUp(
      { ...ITEM, status: "awaiting_input" },
      undefined,
      "failed",
      undefined,
      [],
      {
        openStop: true,
        answeredAt: new Date("2026-12-03T00:00:00.000Z"),
        factoryStops: ["update_pending", "busy"],
      },
    );

    expect(getWorkItem("id-1")?.continuationWait).toBe("update_pending");
  });

  test("tells the denied repository before the overlap of an item whose continuation the factory holds", () => {
    const blocks = createStartBlocks();
    blocks.set("id-1", { reason: "no_push", repository: "acme/web" });
    blocks.setWait("id-1", "repository_busy");
    const getWorkItem = setUp(
      { ...ITEM, status: "awaiting_input" },
      undefined,
      "failed",
      undefined,
      [],
      {
        openStop: true,
        answeredAt: new Date("2026-12-03T00:00:00.000Z"),
        factoryStops: ["held"],
        blocks,
      },
    );

    expect(getWorkItem("id-1")?.startBlocker).toBe("no_push");
  });

  test("tells no wait of the factory while nobody answered", () => {
    const getWorkItem = setUp(
      { ...ITEM, status: "awaiting_input" },
      undefined,
      "failed",
      undefined,
      [],
      { openStop: true, factoryStops: ["held"] },
    );

    expect(getWorkItem("id-1")?.continuationWait).toBeNull();
  });

  test.each([
    ["after the resume", NOW, "usage_limited"],
    ["before the resume", null, null],
  ] as const)(
    "tells why a paused item does not go on yet only %s",
    (_case, resumeRequestedAt, expected) => {
      const getWorkItem = setUp(
        { ...ITEM, status: "paused" },
        undefined,
        null,
        undefined,
        [{ ...RUN, result: "paused", pauseReason: "user", resumeRequestedAt }],
        { factoryStops: ["usage_limited"] },
      );

      expect(getWorkItem("id-1")?.continuationWait).toBe(expected);
    },
  );

  test("gives no stop for an item that does not wait for input", () => {
    const getWorkItem = setUp(
      { ...ITEM, status: "canceled" },
      undefined,
      "failed",
      undefined,
      [],
      { openStop: true },
    );

    expect(getWorkItem("id-1")?.inputRequest).toBeNull();
  });

  test("gives no stop for an item that waits for input but has no open stop", () => {
    const getWorkItem = setUp({ ...ITEM, status: "awaiting_input" });

    expect(getWorkItem("id-1")?.inputRequest).toBeNull();
  });

  test.each<[string, RunResult | null, boolean]>([
    ["canceled while running or paused", "canceled", true],
    ["canceled from failed", "failed", false],
    ["canceled without a run", null, false],
  ])(
    "tells whether the item was canceled mid run (%s)",
    (_case, latestRunResult, expected) => {
      const getWorkItem = setUp(
        { ...ITEM, status: "canceled" },
        undefined,
        latestRunResult,
      );

      expect(getWorkItem("id-1")?.canceledMidRun).toBe(expected);
    },
  );

  test("returns undefined for an unknown id", () => {
    const getWorkItem = setUp(ITEM);

    expect(getWorkItem("id-x")).toBeUndefined();
  });

  test.each<[string, Partial<WorkItem>, string | null]>([
    [
      "only repository of the product",
      { productId: PRODUCT.id, effectiveProductId: PRODUCT.id },
      "acme/web",
    ],
    [
      "deleted product",
      { productId: PRODUCT.id, effectiveProductId: null },
      null,
    ],
  ])("fills the repository to use (%s)", (_case, overrides, expected) => {
    const getWorkItem = setUp({ ...ITEM, ...overrides });

    expect(getWorkItem("id-1")?.effectiveRepository).toBe(expected);
  });

  test.each<[string, Partial<WorkItem>, Mark, StartBlocker | null]>([
    ["no product", {}, undefined, "no_product"],
    [
      "a review item with no product",
      { kind: "review", source: "github_pull_request" },
      undefined,
      "no_product",
    ],
    [
      "deleted product",
      { productId: PRODUCT.id, effectiveProductId: null },
      undefined,
      "no_product",
    ],
    [
      "product without repositories",
      { productId: EMPTY_PRODUCT.id, effectiveProductId: EMPTY_PRODUCT.id },
      undefined,
      "no_repository",
    ],
    [
      "several repositories and none chosen",
      { productId: TWO_PRODUCT.id, effectiveProductId: TWO_PRODUCT.id },
      undefined,
      "repository_not_chosen",
    ],
    [
      "ready to start",
      { productId: PRODUCT.id, effectiveProductId: PRODUCT.id },
      undefined,
      null,
    ],
    [
      "missing config",
      { productId: PRODUCT.id, effectiveProductId: PRODUCT.id },
      MISSING_CONFIG,
      "missing_config",
    ],
    [
      "invalid config",
      { productId: PRODUCT.id, effectiveProductId: PRODUCT.id },
      INVALID_CONFIG,
      "invalid_config",
    ],
    [
      "not waiting",
      {
        status: "running",
        productId: PRODUCT.id,
        effectiveProductId: PRODUCT.id,
      },
      MISSING_CONFIG,
      null,
    ],
  ])("fills the start blocker (%s)", (_case, overrides, mark, expected) => {
    const getWorkItem = setUp({ ...ITEM, ...overrides }, mark);

    expect(getWorkItem("id-1")?.startBlocker).toBe(expected);
  });

  test.each<[string, Partial<WorkItem>, Mark, RepoConfigIssues | null]>([
    [
      "invalid config",
      { productId: PRODUCT.id, effectiveProductId: PRODUCT.id },
      INVALID_CONFIG,
      {
        items: [{ kind: "shape", path: "checks.0.run", problem: "empty" }],
        omitted: 3,
      },
    ],
    [
      "missing config",
      { productId: PRODUCT.id, effectiveProductId: PRODUCT.id },
      MISSING_CONFIG,
      null,
    ],
    [
      "repository mark",
      { productId: PRODUCT.id, effectiveProductId: PRODUCT.id },
      { reason: "no_push", repository: "acme/web" },
      null,
    ],
    [
      "no mark",
      { productId: PRODUCT.id, effectiveProductId: PRODUCT.id },
      undefined,
      null,
    ],
    [
      "invalid config mark on a paused item",
      {
        status: "paused",
        productId: PRODUCT.id,
        effectiveProductId: PRODUCT.id,
      },
      INVALID_CONFIG,
      null,
    ],
  ])("fills the config issues (%s)", (_case, overrides, mark, expected) => {
    const getWorkItem = setUp({ ...ITEM, ...overrides }, mark);

    expect(getWorkItem("id-1")?.configIssues).toEqual(expected);
  });
});

describe("commentIntake", () => {
  const IN_REVIEW: WorkItem = { ...ITEM, status: "in_review" };
  const WITH_PR: Run = { ...RUN, result: "succeeded", prNumber: 7 };

  function fromGithub(id: string, runId: string): ChangeRequest {
    return {
      ...QUEUED_REQUEST,
      id,
      runId,
      entries: [
        {
          id: `entry-${id}`,
          kind: "issue_comment",
          github: {
            nodeId: `IC_${id}`,
            databaseId: 1,
            threadNodeId: null,
            path: null,
            line: null,
            originalLine: null,
            startLine: null,
            diffHunk: null,
            commitOid: null,
            outdated: false,
            inForeignThread: false,
            commentedAt: NOW,
          },
          body: "From GitHub",
          reply: null,
        },
      ],
    };
  }

  const AUTOMATED = [
    fromGithub("req-3", "run-4"),
    fromGithub("req-2", "run-3"),
    fromGithub("req-1", "run-2"),
  ];

  function intakeOf(
    stored: WorkItem,
    latest: Run,
    intake: { started?: readonly ChangeRequest[]; hold?: CommentHold } = {},
    queued?: ChangeRequest,
  ) {
    return setUp(stored, undefined, latest.result, queued, [], {
      ...intake,
      prNumber: latest.prNumber,
    })(stored.id)?.commentIntake;
  }

  test("is active for an item in review with a pull request", () => {
    expect(intakeOf(IN_REVIEW, WITH_PR)).toBe("active");
  });

  test("is null for an item that is not in review", () => {
    expect(intakeOf({ ...ITEM, status: "running" }, WITH_PR)).toBeNull();
  });

  test("is null for an item of the setup kind", () => {
    expect(intakeOf({ ...IN_REVIEW, kind: "setup" }, WITH_PR)).toBeNull();
  });

  test("is null when the run has no pull request", () => {
    expect(intakeOf(IN_REVIEW, { ...WITH_PR, prNumber: null })).toBeNull();
  });

  test("is paused by the limit after three runs in a row that no person asked for", () => {
    expect(intakeOf(IN_REVIEW, WITH_PR, { started: AUTOMATED })).toBe(
      "paused_limit",
    );
  });

  test("counts only the requests of the pull request", () => {
    expect(
      intakeOf(IN_REVIEW, WITH_PR, {
        started: AUTOMATED.map((request) => ({
          ...request,
          originRunId: "run-other",
        })),
      }),
    ).toBe("active");
  });

  test("is active again when a person asked in the latest request", () => {
    const typed: ChangeRequest = {
      ...QUEUED_REQUEST,
      id: "req-4",
      runId: "run-5",
    };

    expect(
      intakeOf(IN_REVIEW, WITH_PR, { started: [typed, ...AUTOMATED] }),
    ).toBe("active");
  });

  test("is active while a queued request holds what a person typed", () => {
    expect(
      intakeOf(IN_REVIEW, WITH_PR, { started: AUTOMATED }, QUEUED_REQUEST),
    ).toBe("active");
  });

  test("is paused by the head when the receipt holds the item", () => {
    expect(intakeOf(IN_REVIEW, WITH_PR, { hold: "head" })).toBe("paused_head");
  });

  test("is paused by the overflow when the receipt cannot read the comments", () => {
    expect(intakeOf(IN_REVIEW, WITH_PR, { hold: "overflow" })).toBe(
      "paused_overflow",
    );
  });

  test("tells the limit before the head", () => {
    expect(
      intakeOf(IN_REVIEW, WITH_PR, { started: AUTOMATED, hold: "head" }),
    ).toBe("paused_limit");
  });
});

describe("commentIntakeResumesAtMs", () => {
  const IN_REVIEW: WorkItem = { ...ITEM, status: "in_review" };
  const WITH_PR: Run = { ...RUN, result: "succeeded", prNumber: 7 };
  const AHEAD_MS = NOW.getTime() + 10 * 60 * 1000;

  function resumesAt(
    intake: { hold?: CommentHold; backoffUntilMs?: number },
    stored: WorkItem = IN_REVIEW,
  ) {
    return setUp(stored, undefined, WITH_PR.result, undefined, [], {
      ...intake,
      prNumber: WITH_PR.prNumber,
    })(stored.id)?.commentIntakeResumesAtMs;
  }

  test("is the time when the back-off ends while the intake is active", () => {
    expect(resumesAt({ backoffUntilMs: AHEAD_MS })).toBe(AHEAD_MS);
  });

  test("is null when no back-off was recorded", () => {
    expect(resumesAt({})).toBeNull();
  });

  test("is null when the back-off ended before now", () => {
    expect(resumesAt({ backoffUntilMs: NOW.getTime() - 1 })).toBeNull();
  });

  test("is null when the back-off ends exactly now", () => {
    expect(resumesAt({ backoffUntilMs: NOW.getTime() })).toBeNull();
  });

  test("is null while the head pauses the intake", () => {
    expect(resumesAt({ hold: "head", backoffUntilMs: AHEAD_MS })).toBeNull();
  });

  test("is null while the overflow pauses the intake", () => {
    expect(
      resumesAt({ hold: "overflow", backoffUntilMs: AHEAD_MS }),
    ).toBeNull();
  });

  test("is null for an item that does not receive comments", () => {
    expect(
      resumesAt({ backoffUntilMs: AHEAD_MS }, { ...ITEM, status: "running" }),
    ).toBeNull();
  });
});

describe("an investigation", () => {
  const REPORT: InvestigationReport = {
    overview: "What the cache does.",
    conclusion: "The cache is stale.",
    confidence: "medium",
    confidenceReason: "I read the code.",
    findings: [],
    scope: [],
    unverified: [],
    nextSteps: [],
    unstructured: false,
    truncated: false,
  };
  const REPORTED: WorkItem = {
    ...ITEM,
    kind: "investigation",
    status: "reported",
  };

  test("gives the id of the run to confirm when the result waits", () => {
    const getWorkItem = setUp(REPORTED, undefined, "succeeded", undefined, [], {
      report: REPORT,
    });

    expect(getWorkItem("id-1")?.confirmRunId).toBe(RUN.id);
  });

  test("tells whether the item was split into children", () => {
    const split = setUp(ITEM, undefined, null, undefined, [], {
      splitParent: true,
    });

    expect([
      split("id-1")?.splitParent,
      setUp(ITEM)("id-1")?.splitParent,
    ]).toEqual([true, false]);
  });

  test("gives the split, the children and no parent for a parent split into children", () => {
    const child: SplitChildLink = {
      id: "id-7",
      number: 7,
      title: "Child",
      status: "todo",
      order: 1,
      dependsOn: [],
      deleted: true,
      costUsd: 1.5,
    };
    const getWorkItem = setUp(ITEM, undefined, null, undefined, [], {
      splitParent: true,
      childLinks: [child],
    });

    expect(getWorkItem("id-1")).toEqual(
      expect.objectContaining({
        split: { runId: "run-1", approvedAt: NOW, approvedDigest: "digest-1" },
        parent: null,
        children: [{ ...child, blockedBy: [] }],
        childrenProgress: { done: 0, total: 1, stalled: false, trashed: true },
      }),
    );
  });

  test("tells for each child of a parent which unmerged siblings block it now", () => {
    const link = (
      order: number,
      status: WorkItem["status"],
      dependsOn: readonly number[],
    ): SplitChildLink => ({
      id: `child-${order}`,
      number: order + 10,
      title: `Child ${order}`,
      status,
      order,
      dependsOn,
      deleted: false,
      costUsd: 0,
    });
    const getWorkItem = setUp(ITEM, undefined, null, undefined, [], {
      splitParent: true,
      childLinks: [
        link(1, "done", []),
        link(2, "in_review", [1]),
        link(3, "todo", [1]),
        // マージされた1つ目は、もう止めていないので、挙げない。
        link(4, "todo", [1, 2, 3]),
      ],
    });

    expect(
      getWorkItem("id-1")?.children.map(({ blockedBy }) => blockedBy),
    ).toEqual([[], [], [], [12, 13]]);
  });

  test("gives no split and no children for an item that was not split", () => {
    const getWorkItem = setUp(ITEM, undefined, null, undefined, [], {
      childLinks: [],
    });

    expect(getWorkItem("id-1")).toMatchObject({
      split: null,
      children: [],
      siblingBlocks: null,
    });
  });

  describe("a child that was split from a design", () => {
    const PARENT: WorkItem = {
      ...ITEM,
      id: "id-2",
      number: 2,
      title: "Parent",
      status: "awaiting_children",
    };
    const sibling = (
      order: number,
      status: WorkItem["status"],
      dependsOn: readonly number[],
    ): SplitChildLink => ({
      id: `child-${order}`,
      number: order + 10,
      title: `Child ${order}`,
      status,
      order,
      dependsOn,
      deleted: false,
      costUsd: 0,
    });
    // 3つに分けたうちの、2つ目のサブタスク。前のサブタスクを待ち、後ろのサブタスクを待たせている。
    // 保存先の `findById` は、ごみ箱のタスクも返さないので、親を渡さなければ、ごみ箱の親と同じに読む。
    const child = (others: readonly WorkItem[]) =>
      setUp(ITEM, undefined, null, undefined, [], {
        others,
        splitChild: {
          childId: "id-1",
          parentId: "id-2",
          order: 2,
          dependsOn: [1],
          criteria: [3],
        },
        childLinks: [
          sibling(1, "in_review", []),
          { ...sibling(2, "todo", [1]), id: "id-1" },
          sibling(3, "todo", [2]),
        ],
      })("id-1");

    test("has a link to the parent, with the order of the child", () => {
      expect(child([PARENT])?.parent).toEqual({
        id: "id-2",
        number: 2,
        title: "Parent",
        status: "awaiting_children",
        order: 2,
      });
    });

    test("has no parent when the parent is deleted, also when it is only in the trash", () => {
      expect(child([])?.parent).toBeNull();
    });

    test("is read as an item that was not split when the parent does not list it", () => {
      const getWorkItem = setUp(ITEM, undefined, null, undefined, [], {
        others: [PARENT],
        splitChild: {
          childId: "id-1",
          parentId: "id-2",
          order: 2,
          dependsOn: [1],
          criteria: [3],
        },
        childLinks: [sibling(1, "in_review", [])],
      });

      expect(getWorkItem("id-1")).toMatchObject({
        parent: null,
        siblingBlocks: null,
      });
    });

    test("tells what blocks it and what it blocks, also when the parent is deleted", () => {
      expect(child([])?.siblingBlocks).toEqual({
        blockedBy: [
          {
            id: "child-1",
            number: 11,
            title: "Child 1",
            status: "in_review",
            deleted: false,
            merged: false,
          },
        ],
        blocking: [
          { id: "child-3", number: 13, title: "Child 3", status: "todo" },
        ],
      });
    });
  });

  test("gives no run to confirm when the run has no report", () => {
    const getWorkItem = setUp(REPORTED, undefined, "succeeded");

    expect(getWorkItem("id-1")?.confirmRunId).toBeNull();
  });

  test("gives no run to confirm for an item that is not an investigation", () => {
    const getWorkItem = setUp(
      { ...ITEM, status: "reported" },
      undefined,
      "succeeded",
      undefined,
      [],
      { report: REPORT },
    );

    expect(getWorkItem("id-1")?.confirmRunId).toBeNull();
  });

  test("does not receive the comments of GitHub", () => {
    const getWorkItem = setUp(
      { ...REPORTED, status: "in_review" },
      undefined,
      "succeeded",
      undefined,
      [],
      { prNumber: 7 },
    );

    expect(getWorkItem("id-1")?.commentIntake).toBeNull();
  });

  test("has no conflict mark even when the run id carries one", () => {
    const getWorkItem = setUp(REPORTED, undefined, "succeeded", undefined, [], {
      report: REPORT,
      conflictingRunIds: [RUN.id],
    });

    expect(getWorkItem("id-1")?.pullRequestConflicting).toBe(false);
  });
});

describe("openPointCount", () => {
  const BODY = "## あなたがすること\n\n- a か\n- b か";

  const countOf = (
    status: WorkItem["status"],
    prBody: string | readonly string[] | undefined,
    result: "succeeded" | null = "succeeded",
  ) =>
    setUp({ ...ITEM, status }, undefined, result, undefined, [], { prBody })(
      "id-1",
    )?.openPointCount;

  test("counts the points in the newest body of the pull request", () => {
    const older = "## あなたがすること\n\n- a か\n- b か\n- c か";

    expect(countOf("in_review", [BODY, older])).toBe(2);
  });

  test("is 0 after the pull request left the review", () => {
    expect(countOf("done", BODY)).toBe(0);
  });

  test("is 0 for an item without a run", () => {
    expect(countOf("in_review", BODY, null)).toBe(0);
  });

  test("is 0 when the factory kept no body", () => {
    expect(countOf("in_review", undefined)).toBe(0);
  });
});

describe("pullRequestConflicting", () => {
  test("is true for an item in review whose pull request conflicts", () => {
    const getWorkItem = setUp(
      { ...ITEM, status: "in_review" },
      undefined,
      "succeeded",
      undefined,
      [],
      { conflictingRunIds: ["run-1"] },
    );

    expect(getWorkItem("id-1")?.pullRequestConflicting).toBe(true);
  });

  test("is true when a revision run is newer than the run that made the pull request", () => {
    const getWorkItem = setUp(
      { ...ITEM, status: "in_review" },
      undefined,
      "succeeded",
      undefined,
      [{ ...RUN, id: "run-2", originRunId: "run-1", result: "succeeded" }],
      { conflictingRunIds: ["run-1"] },
    );

    expect(getWorkItem("id-1")?.pullRequestConflicting).toBe(true);
  });

  test("is false for the pull request that was closed and made again", () => {
    const getWorkItem = setUp(
      { ...ITEM, status: "in_review" },
      undefined,
      "succeeded",
      undefined,
      [],
      { conflictingRunIds: ["run-0"] },
    );

    expect(getWorkItem("id-1")?.pullRequestConflicting).toBe(false);
  });

  test("is false for an item in review that has no run", () => {
    const getWorkItem = setUp(
      { ...ITEM, status: "in_review" },
      undefined,
      null,
      undefined,
      [],
      { conflictingRunIds: ["run-1"] },
    );

    expect(getWorkItem("id-1")?.pullRequestConflicting).toBe(false);
  });

  test("is false for an item in review whose pull request does not conflict", () => {
    const getWorkItem = setUp({ ...ITEM, status: "in_review" });

    expect(getWorkItem("id-1")?.pullRequestConflicting).toBe(false);
  });

  test("is false for an item that left review while its conflict mark remains", () => {
    const getWorkItem = setUp(
      { ...ITEM, status: "running" },
      undefined,
      "succeeded",
      undefined,
      [],
      { conflictingRunIds: ["run-1"] },
    );

    expect(getWorkItem("id-1")?.pullRequestConflicting).toBe(false);
  });
});

describe("the links between an item and the review of its pull request", () => {
  const REVIEW_LINK: ReviewLink = {
    id: "id-9",
    number: 9,
    status: "reported",
    findingCount: 2,
    rereviewPending: false,
  };
  const ORIGIN_ITEM_LINK: OriginItemLink = {
    id: "id-2",
    number: 2,
    title: "Add search",
  };
  const REVIEW_ITEM: WorkItem = {
    ...ITEM,
    kind: "review",
    source: "github_pull_request",
  };

  test("gives an item the review of its pull request", () => {
    const getWorkItem = setUp(ITEM, undefined, null, undefined, [], {
      review: REVIEW_LINK,
    });

    expect(getWorkItem("id-1")?.review).toEqual({
      ...REVIEW_LINK,
      findingFixWait: null,
    });
  });

  test("tells what the review of its pull request waits for", () => {
    const getWorkItem = setUp(ITEM, undefined, null, undefined, [], {
      review: REVIEW_LINK,
      findingFixWait: "fix_running",
    });

    expect(getWorkItem("id-1")?.review?.findingFixWait).toBe("fix_running");
  });

  test("gives no review link, and asks for no wait, when the item has none", () => {
    const getWorkItem = setUp(ITEM, undefined, null, undefined, [], {
      findingFixWait: "fix_running",
    });

    expect(getWorkItem("id-1")?.review).toBeNull();
  });

  test("tells the review that its pull request waits for", () => {
    const getWorkItem = setUp(
      { ...ITEM, status: "in_review" },
      undefined,
      null,
      undefined,
      [RUN],
      {
        factoryWait: (_item, runs) =>
          runs()[0]?.id === RUN.id
            ? { reason: "reviewing", reviewNumber: 2 }
            : null,
      },
    );

    expect(getWorkItem("id-1")?.factoryWait).toEqual({
      reason: "reviewing",
      reviewNumber: 2,
    });
  });

  test("tells the conflict of its pull request beside the wait", () => {
    const getWorkItem = setUp(
      { ...ITEM, status: "in_review" },
      undefined,
      "succeeded",
      undefined,
      [],
      {
        conflictingRunIds: ["run-1"],
        factoryWait: () => ({ reason: "reviewing", reviewNumber: 2 }),
      },
    );

    expect(getWorkItem("id-1")).toMatchObject({
      pullRequestConflicting: true,
      openPointCount: 0,
      factoryWait: { reason: "reviewing", reviewNumber: 2 },
    });
  });

  test("gives an item no link to an origin item", () => {
    const getWorkItem = setUp(ITEM, undefined, null, undefined, [], {
      originItem: ORIGIN_ITEM_LINK,
    });

    expect(getWorkItem("id-1")?.originItem).toBeNull();
  });

  test("gives a review item the item that made its pull request", () => {
    const getWorkItem = setUp(REVIEW_ITEM, undefined, null, undefined, [], {
      originItem: ORIGIN_ITEM_LINK,
    });

    expect(getWorkItem("id-1")?.originItem).toEqual(ORIGIN_ITEM_LINK);
  });

  const AUDIT_ITEM: WorkItem = {
    ...ITEM,
    kind: "investigation",
    source: "audit",
  };
  const AUDITED_ITEM: WorkItem = { ...ITEM, id: "audited", number: 18 };
  const AUDITED: Audited = {
    workItemId: "audited",
    pullRequest: {
      repository: "acme/web",
      number: 7,
      url: "https://github.com/acme/web/pull/7",
    },
  };

  test("gives an audit the item that made the pull request it reviews", () => {
    const getWorkItem = setUp(AUDIT_ITEM, undefined, null, undefined, [], {
      audited: AUDITED,
      others: [AUDITED_ITEM],
    });

    expect(getWorkItem("id-1")?.originItem).toEqual({
      id: "audited",
      number: 18,
      title: ITEM.title,
    });
  });

  test("gives an audit no origin item when that item was deleted", () => {
    const getWorkItem = setUp(AUDIT_ITEM, undefined, null, undefined, [], {
      audited: AUDITED,
    });

    expect(getWorkItem("id-1")?.originItem).toBeNull();
  });

  test("gives an audit the pull request it reviews even when the item that made it was deleted", () => {
    const getWorkItem = setUp(AUDIT_ITEM, undefined, null, undefined, [], {
      audited: AUDITED,
    });

    expect(getWorkItem("id-1")?.pullRequest).toEqual(AUDITED.pullRequest);
  });

  test("gives an audit no pull request when its record is gone", () => {
    expect(setUp(AUDIT_ITEM)("id-1")?.pullRequest).toBeNull();
  });

  test("gives no pull request to an investigation that is not an audit", () => {
    const getWorkItem = setUp(
      { ...AUDIT_ITEM, source: "ui" },
      undefined,
      null,
      undefined,
      [],
      { audited: AUDITED },
    );

    expect(getWorkItem("id-1")?.pullRequest).toBeNull();
  });

  test("gives no origin item to an investigation that is not an audit", () => {
    const getWorkItem = setUp(
      { ...AUDIT_ITEM, source: "ui" },
      undefined,
      null,
      undefined,
      [],
      { audited: AUDITED, others: [AUDITED_ITEM] },
    );

    expect(getWorkItem("id-1")?.originItem).toBeNull();
  });

  test("gives a review item no review of its own", () => {
    const getWorkItem = setUp(REVIEW_ITEM, undefined, null, undefined, [], {
      review: REVIEW_LINK,
    });

    expect(getWorkItem("id-1")?.review).toBeNull();
  });
});

describe("the wait of a review for the fix of its findings", () => {
  const REVIEW_ITEM: WorkItem = {
    ...ITEM,
    kind: "review",
    source: "github_pull_request",
    status: "reported",
  };

  test("gives a review item the wait that the reader returns", () => {
    const getWorkItem = setUp(REVIEW_ITEM, undefined, null, undefined, [], {
      findingFixWait: "fix_running",
    });

    expect(getWorkItem("id-1")?.findingFixWait).toBe("fix_running");
  });

  test("gives a review item no wait when the reader returns none", () => {
    const getWorkItem = setUp(REVIEW_ITEM);

    expect(getWorkItem("id-1")?.findingFixWait).toBeNull();
  });

  test("gives an item that is not a review no wait", () => {
    const getWorkItem = setUp(ITEM, undefined, null, undefined, [], {
      findingFixWait: "fix_running",
    });

    expect(getWorkItem("id-1")?.findingFixWait).toBeNull();
  });
});

describe("the links between a bug and the item that caused it", () => {
  const CAUSE: WorkItem = { ...ITEM, id: "id-5", number: 5, status: "done" };
  const BUG: WorkItem = {
    ...ITEM,
    id: "id-7",
    number: 7,
    kind: "bug",
    causedBy: "id-5",
  };
  const DEFECT_LINKS: readonly WorkItemLink[] = [
    { id: "id-7", number: 7, title: "A defect", status: "todo" },
    { id: "id-8", number: 8, title: "Another defect", status: "done" },
  ];

  test("gives a bug the item that caused it", () => {
    const getWorkItem = setUp(BUG, undefined, null, undefined, [], {
      others: [CAUSE],
    });

    expect(getWorkItem("id-7")?.cause).toEqual({
      id: "id-5",
      number: 5,
      title: "Add a work item",
      status: "done",
    });
  });

  test("gives a bug without a cause no link", () => {
    const getWorkItem = setUp({ ...BUG, causedBy: null });

    expect(getWorkItem("id-7")?.cause).toBeNull();
  });

  test("gives an item that has no cause field no link", () => {
    const getWorkItem = setUp(ITEM);

    expect(getWorkItem("id-1")?.cause).toBeNull();
  });

  test("gives a bug no link to a cause that is deleted", () => {
    const getWorkItem = setUp(BUG);

    expect(getWorkItem("id-7")?.cause).toBeNull();
  });

  test("gives a cause the bugs that point at it", () => {
    const getWorkItem = setUp(CAUSE, undefined, null, undefined, [], {
      defects: DEFECT_LINKS,
    });

    expect(getWorkItem("id-5")?.defects).toEqual(DEFECT_LINKS);
  });

  test("gives an item that nobody points at no defects", () => {
    const getWorkItem = setUp(ITEM);

    expect(getWorkItem("id-1")?.defects).toEqual([]);
  });

  test.each(["setup", "investigation", "review"] as const)(
    "gives an item of the %s kind no defects",
    (kind) => {
      const getWorkItem = setUp(
        { ...ITEM, kind },
        undefined,
        null,
        undefined,
        [],
        {
          defects: DEFECT_LINKS,
        },
      );

      expect(getWorkItem("id-1")?.defects).toEqual([]);
    },
  );
});

describe("the CI after the merge", () => {
  const MERGE_CHECKING: WorkItem = { ...ITEM, status: "merge_checking" };
  const RECORD: PostMergeRecord = {
    runId: "run-1",
    mergedAt: NOW,
    ci: null,
  };

  test("says that an item waits for the CI while the CI is not decided", () => {
    const getWorkItem = setUp(
      MERGE_CHECKING,
      undefined,
      "succeeded",
      undefined,
      [],
      {
        postMergeRecord: RECORD,
      },
    );

    expect(getWorkItem("id-1")?.postMerge).toBe("waiting");
  });

  test("says that the CI is pending once three hours have passed", () => {
    const getWorkItem = setUp(
      MERGE_CHECKING,
      undefined,
      "succeeded",
      undefined,
      [],
      {
        postMergeRecord: {
          ...RECORD,
          mergedAt: new Date(NOW.getTime() - 3 * 60 * 60 * 1000),
        },
      },
    );

    expect(getWorkItem("id-1")?.postMerge).toBe("pending");
  });

  test("gives the decided result also after the item is done", () => {
    const getWorkItem = setUp(
      { ...ITEM, status: "done" },
      undefined,
      null,
      undefined,
      [],
      {
        postMergeRecord: { ...RECORD, ci: "failed" },
      },
    );

    expect(getWorkItem("id-1")?.postMerge).toBe("failed");
  });

  test.each([
    ["is not registered any more", ["acme/api"], "failed_unwatched"],
    ["is registered in another letter case", ["Acme/Web"], "failed"],
  ] as const)(
    "tells whether a failed CI is still watched when the repository %s",
    (_case, registered, expected) => {
      const getWorkItem = setUp(
        MERGE_CHECKING,
        undefined,
        "succeeded",
        undefined,
        [],
        { postMergeRecord: { ...RECORD, ci: "failed" }, registered },
      );

      expect(getWorkItem("id-1")?.postMerge).toBe(expected);
    },
  );

  test("gives none for an item without a record of the merge", () => {
    expect(setUp(ITEM)("id-1")?.postMerge).toBeNull();
  });

  test("gives none for a done item whose CI was never decided", () => {
    const getWorkItem = setUp(
      { ...ITEM, status: "done" },
      undefined,
      null,
      undefined,
      [],
      {
        postMergeRecord: RECORD,
      },
    );

    expect(getWorkItem("id-1")?.postMerge).toBeNull();
  });

  test("gives the run to confirm when the CI failed", () => {
    const getWorkItem = setUp(
      MERGE_CHECKING,
      undefined,
      "succeeded",
      undefined,
      [],
      {
        postMergeRecord: { ...RECORD, ci: "failed" },
      },
    );

    expect(getWorkItem("id-1")?.confirmRunId).toBe(RUN.id);
  });

  test("gives no run to confirm while the item only waits", () => {
    const getWorkItem = setUp(
      MERGE_CHECKING,
      undefined,
      "succeeded",
      undefined,
      [],
      {
        postMergeRecord: RECORD,
      },
    );

    expect(getWorkItem("id-1")?.confirmRunId).toBeNull();
  });
});

describe("the audit of the merged pull request", () => {
  const DONE: WorkItem = { ...ITEM, status: "done" };
  const RECORD: PostMergeRecord = { runId: "run-1", mergedAt: NOW, ci: null };
  const AUDIT_ITEM: WorkItem = {
    ...ITEM,
    id: "audit-1",
    number: 9,
    kind: "investigation",
    source: "audit",
    status: "reported",
  };
  const CANDIDATE: AuditLookup = {
    kind: "candidate",
    candidate: {
      runId: "run-1",
      workItemId: "id-1",
      repository: "acme/web",
      prNumber: 7,
      prUrl: null,
      mergeCommitSha: "a".repeat(40),
      mergedAt: NOW,
      changeSummary: null,
    },
  };

  function detail(item: WorkItem, intake: Parameters<typeof setUp>[5] = {}) {
    return setUp(item, undefined, null, undefined, [], {
      postMergeRecord: RECORD,
      ...intake,
    })("id-1");
  }

  test("links the audit item with its number and state", () => {
    const found = detail(DONE, {
      auditLookup: { kind: "audited", workItemId: "audit-1" },
      others: [AUDIT_ITEM],
    });

    expect(found?.audit).toEqual({
      id: "audit-1",
      number: 9,
      status: "reported",
    });
  });

  test("links no audit when the audit item is gone", () => {
    const found = detail(DONE, {
      auditLookup: { kind: "audited", workItemId: "audit-1" },
    });

    expect(found?.audit).toBeNull();
  });

  test("links no audit when the pull request is not audited", () => {
    expect(detail(DONE, { auditLookup: CANDIDATE })?.audit).toBeNull();
  });

  test("allows a request for a done item with a pull request that is not audited", () => {
    expect(detail(DONE, { auditLookup: CANDIDATE })?.auditRequestable).toBe(
      true,
    );
  });

  test("allows no request once the pull request is audited", () => {
    const found = detail(DONE, {
      auditLookup: { kind: "audited", workItemId: "audit-1" },
      others: [AUDIT_ITEM],
    });

    expect(found?.auditRequestable).toBe(false);
  });

  test("allows no request for an item that is not done", () => {
    const found = detail(
      { ...ITEM, status: "merge_checking" },
      { auditLookup: CANDIDATE },
    );

    expect(found?.auditRequestable).toBe(false);
  });

  test("allows no request for an item without a merged pull request", () => {
    expect(setUp(DONE)("id-1")?.auditRequestable).toBe(false);
  });

  test("allows no request when the repository is not registered", () => {
    const found = detail(DONE, {
      auditLookup: CANDIDATE,
      registered: ["acme/api"],
    });

    expect(found?.auditRequestable).toBe(false);
  });
});

describe("the choice about a left open Issue that was made over MCP", () => {
  const decidedOf = (
    decision: LeftoverDecision,
    status: WorkItem["status"] = "done",
  ) =>
    setUp({ ...ITEM, status }, undefined, "succeeded", undefined, [], {
      decision,
    })("id-1")?.issueDecidedOverMcp;

  test.each(["close", "keep"] as const)("is told (%s)", (action) => {
    expect(decidedOf({ action, entry: "mcp" })).toBe(action);
  });

  test.each(["screen", "phone", null] as const)(
    "is not told for a choice from %s",
    (entry) => {
      expect(decidedOf({ action: "close", entry })).toBeNull();
    },
  );

  test("is not told for an item that is not done", () => {
    expect(decidedOf({ action: "close", entry: "mcp" }, "todo")).toBeNull();
  });
});
