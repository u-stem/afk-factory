import type { LeftoverIssue, WorkItemSummary } from "@/shared/api-types";

/**
 * 一覧の1件の見本。題は ID から作る。
 *
 * @param id タスクの ID。
 * @param overrides 見たい欄。
 */
export function summary(
  id: string,
  overrides: Partial<WorkItemSummary> = {},
): WorkItemSummary {
  return {
    id,
    number: 1,
    kind: "feature",
    title: `Title of ${id}`,
    source: "ui",
    status: "todo",
    productId: "p-1",
    createdAt: "2026-12-01T00:00:00.000Z",
    finishedAt: null,
    run: null,
    repository: null,
    startBlocker: null,
    startAfter: null,
    changeRequestQueued: false,
    pullRequestConflicting: false,
    pullRequestCiFailed: false,
    issueChanged: false,
    postMergeProblem: null,
    childrenProgress: null,
    children: null,
    splitParent: false,
    inputState: null,
    briefKind: null,
    findingFixWait: null,
    continuationWait: null,
    findingFixOrigin: null,
    blockedBy: [],
    factoryWait: null,
    cautioned: false,
    turn: null,
    parent: null,
    origin: null,
    ...overrides,
  };
}

/**
 * 元の Issue が残っているタスクの見本。
 *
 * @param id タスクの ID。
 * @param state 元の Issue の状態。
 */
export function leftover(
  id: string,
  state: LeftoverIssue["issueLeftover"]["state"] = "open",
): LeftoverIssue {
  return {
    id,
    number: 7,
    title: `Title of ${id}`,
    productId: "p-1",
    mergedAt: "2026-12-20T00:00:00.000Z",
    issue: {
      repository: "acme/store",
      number: 3,
      url: "https://github.com/acme/store/issues/3",
    },
    issueLeftover: {
      state,
      closable: true,
      omissions: { kind: "listed", parts: [] },
      pullRequestUrl: "https://github.com/acme/store/pull/4",
    },
  };
}
