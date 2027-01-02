import { describe, expect, test } from "bun:test";

import { z } from "zod";

import type { WorkItemDetail } from "@/server/application/get-work-item";
import type { ListedWorkItem } from "@/server/application/list-work-items";
import { createListedRunFixture } from "@/server/application/run-fixture.test-support";
import { COUNT_LIMIT_KEYS } from "@/server/domain/count-limits";
import { DEFAULT_FACTORY_SETTINGS } from "@/server/domain/factory-settings";
import type { Metrics } from "@/server/domain/metrics";
import { computeStopReasons } from "@/server/domain/metrics-failures";
import type { RepeatedFailures } from "@/server/domain/repeated-failures";
import { STAGE_LIMIT_KEYS } from "@/server/domain/stage-limits";
import {
  factoryStatus,
  githubIntakeState,
  metrics,
  productList,
  repeatedFailures,
  runRecord,
  workItemDetail,
  workItemSummary,
} from "@/server/presentation/mcp-results";
import { toRepeatedFailuresResponse } from "@/server/presentation/repeated-failures-response";
import {
  toFactoryResponse,
  toGithubIntakeResponse,
} from "@/server/presentation/responses/factory";
import { toProductSummaryResponse } from "@/server/presentation/responses/products";
import { toRunResponse } from "@/server/presentation/responses/runs";
import {
  toDetailResponse,
  toSummaryResponse,
} from "@/server/presentation/responses/work-items";

// API が返す項目と、MCP の入口の結果の項目を、突き合わせる。
// API に項目が増えたとき、MCP の入口に出すか、出さないかを、決めずに済ませられないようにする。
// 出さない項目は、ここに、理由を添えて並べる。出す項目は、`mcp-results.ts` の定義に足す。
// 項目が API からなくなったのに、ここに残っている行も、失敗にする。

const AT = new Date("2026-12-04T09:00:00.000Z");

const RUN = createListedRunFixture(AT)({
  id: "run-1",
  workItemId: "item-1",
  repository: "acme/blog",
  startSha: "a".repeat(40),
  phase: "verifying",
  result: "failed",
  failureKind: "checks_failed",
  failureDetail: "detail",
  failedCheck: "lint",
  finishedAt: AT,
  activeMs: 1,
  costUsd: 1,
  sessionId: "session",
  prNumber: 7,
  prUrl: "https://github.com/acme/blog/pull/7",
  extensions: "[]",
  defaultBranch: "main",
});

const LISTED: ListedWorkItem = {
  id: "item-1",
  source: "mcp",
  number: 1,
  title: "Title",
  kind: "feature",
  status: "failed",
  position: 0,
  createdAt: AT,
  effectiveProductId: null,
  finishedAt: null,
  repository: null,
  effectiveRepository: null,
  run: RUN,
  startBlocker: null,
  changeRequestQueued: false,
  pullRequestConflicting: false,
  pullRequestCiFailed: false,
  issueChanged: false,
  postMergeProblem: null,
  childrenProgress: null,
  splitParent: false,
  inputState: null,
  stopKind: null,
  findingFixWait: null,
  continuationWait: null,
  findingFixOrigin: null,
  blockedBy: [],
  factoryWait: null,
  cautioned: false,
  stopResume: "none",
  children: null,
  turn: null,
  parent: null,
  origin: null,
};

const DETAIL: WorkItemDetail = {
  id: "item-1",
  source: "mcp",
  number: 1,
  title: "Title",
  kind: "feature",
  description: "",
  productId: null,
  effectiveProductId: null,
  repository: null,
  effectiveRepository: null,
  startBlocker: null,
  configIssues: null,
  extensionIssues: null,
  canceledMidRun: false,
  patternJudgementPending: false,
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
  review: null,
  audit: null,
  auditRequestable: false,
  rereviewRequestable: false,
  originItem: null,
  cause: null,
  defects: [],
  postMerge: null,
  overview: null,
  images: [],
  imageFailures: [],
  doneReason: null,
  issueClose: null,
  issueDecidedOverMcp: null,
  issueLeftover: null,
  changeRequest: null,
  status: "todo",
  position: 0,
  createdAt: AT,
  updatedAt: AT,
};

const LINK = {
  id: "item-2",
  number: 2,
  title: "Cause",
  status: "done",
} as const;

const GITHUB_INTAKE = {
  issues: {
    enabled: true,
    reading: false,
    held: false,
    lastReadAt: AT,
    failed: false,
    failures: [],
  },
  pullRequests: {
    enabled: true,
    reading: false,
    held: false,
    lastReadAt: AT,
    failed: false,
    failures: [],
  },
};

const CODEX_LOGIN = { state: "logged_in", command: "codex login" } as const;

const FACTORY = toFactoryResponse({
  settings: DEFAULT_FACTORY_SETTINGS,
  codexLogin: CODEX_LOGIN,
  login: { loggedIn: true, expiresAt: null, command: "claude auth login" },
  usage: null,
  usageBlockingWindow: null,
  running: false,
  inFlight: false,
  holdUntilMs: null,
  idleReason: null,
  inReviewCount: 0,
  pausedCount: 0,
  awaitingInputCount: 0,
  gateReviewCount: 0,
  inputQueuedCount: 0,
  configsUnread: false,
  usageLimitEndsAtMs: null,
  fixLimit: 2,
  blocked: [],
  attention: [],
  version: { commit: null, tag: null },
  update: { kind: "not-service" },
  githubIntake: {
    issues: {
      enabled: false,
      reading: false,
      held: false,
      lastReadAt: null,
      failed: false,
      failures: [],
    },
    pullRequests: {
      enabled: false,
      reading: false,
      held: false,
      lastReadAt: null,
      failed: false,
      failures: [],
    },
  },
  away: null,
  checkablePullRequests: [],
  hasLastAway: false,
  scheduledChecks: "none",
});

const PRODUCT = toProductSummaryResponse({
  id: "product-1",
  name: "Store",
  repositories: ["acme/web"],
});

const REPEATED: RepeatedFailures = {
  threshold: 3,
  groups: [
    {
      repository: "acme/blog",
      failureKind: "checks_failed",
      failedCheck: "lint",
      runCount: 3,
      workItemCount: 1,
      lastFailedAt: AT,
      claudeCodeVersions: [],
      evidence: [
        { workItemId: "item-1", runId: "run-1", attempt: 1, startedAt: AT },
      ],
    },
  ],
};

const MODEL_CALLS: Metrics["modelCalls"] = {
  launches: 0,
  launchesWithRecords: 0,
  models: [],
  others: null,
  byEffort: { rows: [], others: null },
};

const MODEL_SETTING_HIDDEN =
  "It decides which model and effort the agent runs on, and so what a run costs, so the user changes it on the screen only (docs/development/entries.md).";

const LIMIT_STOP_HIDDEN =
  "Which limit stopped the stage of a document; it only helps the user to change the setting, which this entry neither returns nor changes (docs/development/entries.md).";

const SETTING_HIDDEN =
  "A money or limit setting. The user changes it on the screen only (docs/reference/mcp.md).";

type Case = {
  readonly name: string;
  /** API が返す項目。 */
  readonly api: object;
  /** MCP の入口の結果の項目。 */
  readonly mcp: z.ZodObject;
  /** MCP の入口に出さない項目と、その理由。 */
  readonly hidden: Readonly<Record<string, string>>;
  /** MCP の入口が、API の項目から作って、別の名前で出す項目と、元の API の項目。元のタスクは、`hidden` に入れる。 */
  readonly derived?: Readonly<Record<string, string>>;
};

const CASES: readonly Case[] = [
  {
    name: "a row of the list",
    api: toSummaryResponse(LISTED),
    mcp: workItemSummary,
    hidden: {
      changeRequestQueued:
        "A hint for the row on the screen; the caller reads changeRequestQueued with get_work_item.",
      pullRequestConflicting:
        "A hint for the row on the screen; the caller reads pullRequestConflicting with get_work_item.",
      pullRequestCiFailed:
        "A hint for the row on the screen; the caller reads pull_request_ci_failed in the attention of the factory instead.",
      issueChanged:
        "A hint for the row on the screen; the caller reads issue_changed in the attention of the factory instead.",
      postMergeProblem:
        "A hint for the row on the screen; the caller reads post_merge_problem in the attention of the factory instead.",
      blockedBy:
        "The numbers of the siblings that a child waits for, for its row on the screen; the caller reads predecessor_unmerged in startBlocker, and each sibling through the parent.",
      childrenProgress:
        "A hint for the row on the screen about the children of a split item; the caller tells such a parent by its status and reads each child as an item of its own.",
      splitParent:
        "A hint for the row on the screen, which opens the children of an item that was split, and for the completion of the CLI to leave out its retry; the MCP entry tells it by refusing retry_work_item with split_not_retryable.",
      stopKind:
        "A hint for the row on the screen about what the stop that the user answers needs; while answers are delegated, get_waiting_result returns it with the stop (docs/development/entries.md).",
      inputState:
        "A hint for the row on the screen about whether the stop was answered; get_waiting_result returns a stop only while it waits for an answer (docs/development/entries.md).",
      continuationWait:
        "Why the factory does not start the continuation of an item yet, a hint for the row on the screen; the caller reads the status of the item (docs/development/entries.md).",
      findingFixWait:
        "Whether a reported review waits for the fix of its findings, which decides where the row stands on the screen; the caller reads review_reported in the attention of the factory, which leaves out such a review.",
      findingFixOrigin:
        "A hint for the row on the screen about the item whose fix a reported review waits for; it goes with findingFixWait, which the MCP entry does not carry.",
      factoryWait:
        "Whether a pull request in review waits for the factory to move its review or its change request, which decides where the row stands on the screen; the caller reads the status of the item.",
      cautioned:
        "Whether the pull request has a change that needs caution, a hint for the row on the screen; the factory records it for the person who reviews the pull request.",
      turn: "Whether the item waits for the user, which decides where the row stands on the screen; the caller reads the attention of the factory instead.",
      children:
        "The links to the sub-items of a waiting parent, which the screen lists under the row of the parent; the caller reads the numbers of the sub-items with get_work_item.",
      parent:
        "The item that a sub-item was split from, which decides where the row stands on the screen; the caller reads parentNumber with get_work_item.",
      origin:
        "The item that made the pull request of a review or an audit, which decides where the row stands on the screen and in the CLI; the MCP entry returns the result of a review only while it waits to be confirmed, with get_waiting_result (docs/reference/mcp.md).",
    },
  },
  {
    name: "the latest run in a row of the list",
    api: toSummaryResponse(LISTED).run ?? {},
    mcp: workItemSummary.shape.run.unwrap(),
    hidden: {
      originRunId:
        "A hint for the row on the screen; the caller reads originRunId in the runs of the item instead.",
      limitStop: LIMIT_STOP_HIDDEN,
    },
  },
  {
    name: "an item",
    api: toDetailResponse(DETAIL),
    mcp: workItemDetail,
    derived: { parentNumber: "parent", changeRequestQueued: "changeRequest" },
    hidden: {
      changeRequest:
        "A request that the user wrote, on the screen or on GitHub, with the replies of the agent to it; the MCP entry does not return its text, and changeRequestQueued tells whether one waits (docs/development/entries.md).",
      commentIntake:
        "A hint for the screen about the receipt of GitHub comments; the MCP entry does not return change requests (docs/development/entries.md).",
      commentIntakeResumesAt:
        "A hint for the screen about the wait of the receipt of GitHub comments; the MCP entry does not return change requests (docs/development/entries.md).",
      confirmRunId:
        "The run that a person confirms; get_waiting_result returns it as result.runId while answers are delegated (docs/development/entries.md).",
      splitParent:
        "A hint for the screen to leave out the retry of an item that was split into children; the MCP entry tells it by refusing retry_work_item with split_not_retryable.",
      splitChild:
        "A hint for the edit dialog of the screen: the factory never chooses the pattern of a child that was split from a design. The caller reads parentNumber.",
      parent:
        "The link to the parent of a child; the MCP entry returns its number only (parentNumber), and the caller reads the parent with get_work_item.",
      siblingBlocks:
        "The links to the siblings that block a child and to the ones that wait for it, for the screen and the CLI; the caller reads predecessor_unmerged in startBlocker, and each sibling through the parent.",
      children:
        "The links to the children of a parent; the MCP entry returns their numbers only (split.childNumbers), and the caller reads each child with get_work_item.",
      childrenProgress:
        "The progress of the children of a parent, for the heading on the screen; the caller counts the children it reads with get_work_item and the trashed ones in split.trashedChildCount, which also tells why the parent does not complete by itself.",
      ciRepairs:
        "A hint for the notice on the screen; the caller reads pull_request_ci_failed in the attention of the factory instead.",
      openPointCount:
        "A hint for the screen beside the link of the pull request; the points are in the text of the pull request, which the MCP entry does not carry (docs/development/entries.md).",
      patternJudgementPending:
        "A hint for the edit dialog of the screen: whether the factory still has to judge the pattern. The MCP entry cannot hand the choice back to the factory, so it has no use for it (docs/development/entries.md).",
      patternHardToUndo:
        "Whether the factory judged the change hard to undo. The screen tells with it why the run stopped at the gate of the design, which only a person passes there (docs/development/entries.md).",
      patternReason:
        "The reason that the factory gave for choosing the pattern. The agent of the factory wrote it, so the MCP entry carries only who chose (patternChosenBy), not the text (docs/development/entries.md).",
      inputRequest:
        "The stop that waits for input, with its id, facts and the last message of the agent; get_waiting_result returns them while answers are delegated, without the summary of the message and the note (docs/development/entries.md). The id of the stop also appears in the key of the input_needed attention (docs/reference/mcp.md).",
      issue:
        "The link to the Issue that the item came from, for the screen and the CLI; the caller reads source to tell that an item came from an Issue.",
      pullRequest:
        "The link to the pull request that the review item came from or that the audit looks at, for the screen and the CLI; the caller reads source to tell that an item came from a pull request or is an audit.",
      cancelReason:
        "Why the factory canceled the item, for the screen and the CLI; the caller reads the status of the item.",
      relabelKept:
        "Whether a reported review item keeps a re-label that waits for the post, for the screen and the CLI; the caller reads the status of the item.",
      rereviewPending:
        "Which re-review a waiting review item waits for, for the screen and the CLI; the caller reads the status of the item.",
      findingFixWait:
        "Whether a reported review item waits for the fix of its findings or the re-review after it, for the screen and the CLI; the caller reads review_reported in the attention of the factory, which leaves out such an item.",
      continuationWait:
        "Why the factory does not start the continuation of an item yet, for the screen and the CLI; the caller reads the status of the item (docs/development/entries.md).",
      factoryWait:
        "Whether a pull request in review waits for the factory to move its review or its change request, for the screen and the CLI; the caller reads the status of the item.",
      pullRequestWait:
        "What a pull request in review waits for in its review and its change request, what stops it and who moves it next, for the screen and the CLI; a caller that reads without waiting needs only the count of the pull requests in review and the items (docs/development/entries.md).",
      runningFix:
        "Whether a review can start after the fix that runs, for the line of afktory show about what happens next; the MCP entry does not return change requests (docs/development/entries.md).",
      doneReason:
        "Why the item was completed (without a change, or because its pull request ended), for the screen and the CLI; the caller reads the status of the item, and the caller that completed it knows why (docs/development/entries.md).",
      issueClose:
        "What happens to the Issue of an item that was completed without a change, for the screen and the CLI; the caller reads the Issue on GitHub (docs/development/entries.md).",
      issueDecidedOverMcp:
        "Whether this entry chose to close or to keep the Issue left open after a merge, a record for the user on the screen and in the CLI; the caller made that choice with decide_leftover_issue (docs/development/entries.md).",
      issueLeftover:
        "Whether the source Issue stayed open after the merge, with the parts that the agent left out of the pull request, for the screen and the CLI. The MCP entry returns them with list_leftover_issues only while the writes to GitHub are delegated, not with the item (docs/development/entries.md).",
      review:
        "The link from an item whose pull request the factory made to the review of that pull request, with its state and the number of findings, for the screen and the CLI; the MCP entry returns the result of a review only while it waits to be confirmed, with get_waiting_result (docs/reference/mcp.md).",
      audit:
        "The link from an item whose pull request the factory made to the audit of the merged pull request, with its state, for the screen and the CLI; the MCP entry returns the result of an audit only while it waits to be confirmed, with get_waiting_result (docs/reference/mcp.md).",
      finishedAt:
        "When the item was completed or canceled, for the attributes of the screen; the list of the finished items already gives this time to the MCP entry (docs/development/entries.md).",
      originItem:
        "The link from a review item to the item that made the reviewed pull request, for the screen and the CLI; the MCP entry returns the result of a review only while it waits to be confirmed, with get_waiting_result (docs/reference/mcp.md).",
      postMerge:
        "Which problem (a failed CI) followed the merge of the pull request, and whether it is seen, for the screen and the CLI; the caller reads post_merge_problem in the attention of the factory, and get_waiting_result returns the problem while it waits to be confirmed (docs/development/entries.md).",
      overview:
        "The overview of the description, written by an agent for a person who reads the screen; the caller reads the description itself (docs/development/entries.md).",
      images:
        "The images attached to the item, for the screen; no MCP entry takes or returns an image (docs/development/entries.md).",
      imageFailures:
        "How many images of the Issue could not be taken in, for the screen; the user makes up for them there (docs/development/entries.md).",
    },
  },
  {
    name: "the link from a bug to the item that caused it",
    api: toDetailResponse({ ...DETAIL, cause: LINK }).cause ?? {},
    mcp: workItemDetail.shape.cause.unwrap(),
    hidden: {
      title:
        "The title of the linked item, for the screen and the CLI; the caller reads it with get_work_item of the linked item.",
    },
  },
  {
    name: "the link from an item to a bug that was found in it",
    api: toDetailResponse({ ...DETAIL, defects: [LINK] }).defects[0] ?? {},
    mcp: workItemDetail.shape.defects.element,
    hidden: {
      title:
        "The title of the linked item, for the screen and the CLI; the caller reads it with get_work_item of the linked item.",
    },
  },
  {
    name: "a run",
    api: toRunResponse(RUN),
    mcp: runRecord,
    hidden: {
      failureDetail:
        "Written by the agent or the repository; it could carry instructions.",
      failedCheck:
        "A name from the repository's config; written by the repository.",
      sessionId: "The session of the agent; not for the caller.",
      limitStop: LIMIT_STOP_HIDDEN,
      extensions:
        "Names of the repository's extensions; written by the repository.",
      recording:
        "Whether the operation of the screen was recorded, or why not; it only goes with the video, which only the screen plays (docs/development/entries.md).",
      screenshots:
        "Whether the screens were captured, with the names that the agent wrote, or why not; it only goes with the images, which only the screen shows (docs/development/entries.md).",
      efforts:
        "The effort that was asked for and the one that was used, for the screen and the CLI; the asked one is a value of the settings, which this entry does not return, and the caller has no operation that depends on it (docs/reference/mcp.md).",
      placeKind:
        "Where the commands of the run ran, for the CLI; the caller has no operation that depends on it (docs/reference/mcp.md).",
      costBreakdown:
        "The cost of each step with the model and the effort that it ran on, for the screen and the CLI; it carries the effort, which this entry does not return, and the caller reads the total in costUsd (docs/reference/mcp.md).",
      changeRequest:
        "A request that the user wrote, on the screen or on GitHub, with the replies of the agent to it; the MCP entry does not return change requests (docs/development/entries.md).",
      noCommitEnding:
        "A hint for the mark of a revision run on the screen; the caller reads the replies, which the MCP entry does not carry (docs/development/entries.md).",
      resolvesConflict:
        "A hint for the row of a run on the screen; the caller has no operation that depends on it (docs/development/entries.md).",
      report:
        "The report of an investigation, written by the agent from the repository; it could carry instructions. get_waiting_result returns it only while it waits and answers are delegated, and otherwise the user reads it on the screen (docs/reference/mcp.md).",
      reportUnreadable:
        "Whether the stored report of an investigation could not be read; such a result cannot be confirmed here, and the user reads the notice on the screen (docs/reference/mcp.md).",
      reviewReport:
        "The report of a review, written by the agent from the pull request; it could carry instructions. get_waiting_result returns it only while it waits and answers or writes to GitHub are delegated, and otherwise the user reads it on the screen (docs/reference/mcp.md).",
      reviewReportUnreadable:
        "Whether the stored report of a review could not be read; such a result cannot be confirmed here, and the user reads the notice on the screen (docs/reference/mcp.md).",
      handoff:
        "Whether the findings of a review went to the item that made the pull request, with the count; the findings are text of another agent, which the caller reads only while the review waits to be confirmed (docs/development/entries.md).",
      findingFixes:
        "The state of each finding of a review (being fixed, fixed, declined, failed), with the reason that the agent gave for declining; the findings are text of another agent and the MCP entry does not carry them (docs/development/entries.md).",
      fixRereview:
        "Whether the review ran again after the fix of its findings, or why it did not; it goes with the findings, which the MCP entry does not carry (docs/development/entries.md).",
      closeEntry:
        "Which entry closed the pull request, a record for the user on the screen and in the CLI; the caller reads closeReason and prClosed (docs/development/entries.md).",
      pushAllowedEntry:
        "Which entry allowed the push of CI file changes, a record for the user on the screen and in the CLI; the caller that approves them learns the outcome from approve_workflow_changes (docs/development/entries.md).",
      reviewPost:
        "The details of how the result of a review was posted to GitHub: the reason, the link and what the agent read; the caller reads reviewPostState, the state word (docs/reference/mcp.md).",
      inputRequest:
        "The stop at which the run waited for input; it carries the last message of the agent, so get_waiting_result returns the open stop only while answers are delegated (docs/development/entries.md).",
      continuesInputRequest:
        "The note given to the run that continued a stop; written by a person or by a delegated agent, and no operation of the MCP entry needs it (docs/development/entries.md).",
      requirementsRedo:
        "The note that the user gave to redo the requirements; written by a person, and the MCP entry has no operation to redo requirements (docs/development/entries.md).",
      requirementsRedone:
        "Whether the user asked to redo the requirements of the run; it goes with the note, which the MCP entry does not carry (docs/development/entries.md).",
      requirementsRedoDigestAtDesign:
        "The digest that the screen sends to redo the requirements at the gate of the design; the MCP entry has no operation to redo requirements (docs/development/entries.md).",
      designRedo:
        "The note that the user gave to redo a design; written by a person, and the MCP entry has no operation to redo a design (docs/development/entries.md).",
      mockupRevisions:
        "The notes that the user gave to redo the mockup of the screens, the places in the mockup, and the reasons that the agent wrote; the MCP entry has no operation to redo a mockup (docs/development/entries.md).",
      designRedone:
        "Whether the user asked to redo the design of the run; it goes with the note, which the MCP entry does not carry (docs/development/entries.md).",
    },
  },
  {
    name: "the state of the factory",
    api: FACTORY,
    mcp: factoryStatus,
    hidden: {
      usage:
        "Usage figures of the Claude account; the user reads them on the screen.",
      usageBlockingWindow:
        "The usage window that holds back new work; the user reads it on the screen.",
      configsUnread:
        "A hint for the screen to keep refreshing until the config files are read; no use for the caller.",
      inputQueuedCount:
        "A hint for the screen to keep refreshing while answered stops wait for a slot; no use for the caller.",
      fixLimit: SETTING_HIDDEN,
      limitDefaults:
        "The defaults and the ranges of the limits of the stages; they only go with the settings, which this entry does not return (docs/development/entries.md).",
      countLimitDefaults:
        "The defaults of the limits on the counts; they only go with the settings, which this entry does not return (docs/development/entries.md).",
      issueLabelSuffix:
        "The fixed end of the Issue label; it only goes with the setting, which is for the screen.",
      defaultCommitSignature:
        "The default of the commit signature; it only goes with the setting, which this entry does not return (docs/development/entries.md).",
      blocked:
        "Start blocks carry repository details; the caller reads startBlocker of an item instead.",
      update:
        "Whether a newer release exists, for the version row of the settings screen; updating the server is done on the Mac with afktory update, and the MCP entry has no operation for it (docs/development/entries.md).",
      away: "The away curtain is a screen state; going away turns the auto-run on, which no MCP entry does (docs/development/entries.md).",
      hasLastAway:
        "Tells the screen whether a summary of the last away can be opened again; no use for the caller.",
      scheduledChecks:
        "A hint for the screen to keep refreshing while a scheduled check is on or runs; the MCP entry has no operation for the scheduled checks (docs/development/entries.md).",
      checkablePullRequests:
        "Pull requests that a person can check now, for afktory wait on the Mac; the caller reads inReviewCount and the items in review instead.",
      githubIntake:
        "The state of the reads of the labeled Issues and pull requests, for the GitHub page of the settings screen; the caller gets it from read_github_now, which asks for the read.",
    },
  },
  {
    name: "a read of the labeled Issues or pull requests",
    api: toGithubIntakeResponse(GITHUB_INTAKE).issues,
    mcp: githubIntakeState.shape.issues,
    hidden: {
      enabled:
        "Whether Issue intake or the pull request review is on. The state of the factory returns no setting but the auto-run (docs/reference/mcp.md).",
    },
  },
  {
    name: "the settings of the factory",
    api: FACTORY.settings,
    mcp: factoryStatus.shape.settings,
    hidden: {
      keepAwake: SETTING_HIDDEN,
      mcpDocumentApproval: SETTING_HIDDEN,
      mcpResultAnswers: SETTING_HIDDEN,
      mcpWorkRequests: SETTING_HIDDEN,
      mcpGithubWrites: SETTING_HIDDEN,
      mcpWorkflowApproval: SETTING_HIDDEN,
      issueIntake:
        "Turning it on lets work start without a person adding an item, so the user changes it on the screen only (docs/development/entries.md).",
      pullRequestReview:
        "Turning it on lets work start without a person adding an item, so the user changes it on the screen only (docs/development/entries.md).",
      pullRequestReviewPosting:
        "Turning it on lets the factory write to GitHub under the login of the user, so the user changes it on the screen only (docs/development/entries.md).",
      reviewDraft:
        "It decides whether a posted review is a draft or is sent at once; it goes with the posting setting, which is for the screen.",
      reviewFindingFix:
        "Turning it on lets fix runs start from the findings of a review without a person asking, and turning it off would let the caller stop it silently, so the user changes it on the screen only (docs/development/entries.md).",
      prePrReview:
        "Turning it on makes every implementation run spend extra money on a review before its pull request, and turning it off would let the caller stop it silently, so the user changes it on the screen only (docs/development/entries.md).",
      mergedAudit:
        "Turning it on makes the factory start an investigation of a merged pull request every day and spend money on it, and turning it off would let the caller stop it silently, so the user changes it on the screen only (docs/development/entries.md).",
      autoUpdate:
        "Turning it on lets the server replace its own code with a new release without a person pressing update, and turning it off would let the caller stop it silently, so the user changes it on the screen only (docs/development/entries.md).",
      autoUpdateIntervalHours:
        "It decides how long the automatic update waits, so a caller that could change it would hurry or delay the update silently, and the user changes it on the screen only (docs/development/entries.md).",
      timeLimitMinutes: SETTING_HIDDEN,
      budgetUsd: SETTING_HIDDEN,
      ...Object.fromEntries(
        STAGE_LIMIT_KEYS.map((key) => [key, SETTING_HIDDEN]),
      ),
      ...Object.fromEntries(
        COUNT_LIMIT_KEYS.map((key) => [key, SETTING_HIDDEN]),
      ),
      usageThresholdPercent: SETTING_HIDDEN,
      weeklyUsageThresholdPercent: SETTING_HIDDEN,
      reviewBacklogLimit: SETTING_HIDDEN,
      parallelRuns: SETTING_HIDDEN,
      parallelWrites: SETTING_HIDDEN,
      parallelDockerRuns: SETTING_HIDDEN,
      canceledWorkDays:
        "A shorter time removes the work that the user kept, for good, so the user changes it on the screen only (docs/development/entries.md).",
      issueLabelPrefix:
        "The prefix of the Issue label. It decides which Issues the factory adds, so the user changes it on the screen only (docs/reference/mcp.md).",
      auditItemDestination:
        "It decides where the work items made from audit proposals go. Accepting a proposal is for the screen, so the user changes it on the screen only (docs/development/entries.md).",
      agentModel: MODEL_SETTING_HIDDEN,
      agentEffort: MODEL_SETTING_HIDDEN,
      reviewEffort: MODEL_SETTING_HIDDEN,
      planModel: MODEL_SETTING_HIDDEN,
      reviewModel: MODEL_SETTING_HIDDEN,
      textModel: MODEL_SETTING_HIDDEN,
      readinessModel: MODEL_SETTING_HIDDEN,
      commitSignature:
        "The factory tells its own commits from those of a person by the signature, so an agent must not choose it (docs/development/entries.md).",
    },
  },
  {
    name: "the login of the factory",
    api: FACTORY.login,
    mcp: factoryStatus.shape.login,
    hidden: {
      command:
        "The login command carries a local path (docs/reference/mcp.md).",
    },
  },
  {
    name: "the codex login of the factory",
    api: CODEX_LOGIN,
    mcp: factoryStatus.shape.codexLogin.unwrap(),
    hidden: {
      command:
        "The login command carries a local path (docs/reference/mcp.md).",
    },
  },
  {
    name: "the model calls of the metrics",
    api: MODEL_CALLS,
    mcp: metrics.shape.modelCalls,
    hidden: {
      byEffort:
        "The calls split by the actual effort, for the screen and the CLI; the MCP entry does not return the effort that was used, and the caller reads the calls by model in models (docs/reference/mcp.md).",
    },
  },
  {
    name: "the reasons of the runs that stopped",
    api: computeStopReasons([]),
    mcp: metrics.shape.stopReasons,
    hidden: {
      items:
        "The titles of work items, for the list behind a reason on the screen; get_metrics promises numbers only, and the titles are text of a human or another session (docs/reference/mcp.md).",
    },
  },
  {
    name: "a group of repeated failures",
    api: toRepeatedFailuresResponse(REPEATED).groups[0] ?? {},
    mcp: repeatedFailures.shape.groups.element,
    hidden: {
      failedCheck:
        "A name from the repository's config; written by the repository. The MCP entry groups by repository and failure kind only (docs/reference/repeated-failures.md).",
    },
  },
  {
    name: "a product",
    api: PRODUCT,
    mcp: productList.shape.items.element,
    hidden: {},
  },
];

describe("the fields of the MCP results against the fields of the API", () => {
  test.each(CASES)(
    "exposes every field of $name that is not hidden, and no other",
    ({ api, mcp, hidden, derived = {} }) => {
      const shown = Object.keys(api).filter(
        (key) => !Object.hasOwn(hidden, key),
      );
      const made = Object.entries(derived).flatMap(([key, from]) =>
        Object.hasOwn(api, from) && Object.hasOwn(hidden, from) ? [key] : [],
      );

      expect(Object.keys(mcp.shape).toSorted()).toEqual(
        [...shown, ...made].toSorted(),
      );
    },
  );

  test.each(CASES)(
    "lists as hidden only fields that $name still has in the API",
    ({ api, hidden }) => {
      const stale = Object.keys(hidden).filter(
        (key) => !Object.hasOwn(api, key),
      );

      expect(stale).toEqual([]);
    },
  );
});
