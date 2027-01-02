import { describe, expect, test } from "bun:test";

import type {
  Run,
  RunChanges,
} from "@/server/application/ports/run-repository";
import { createResumeWorkItem } from "@/server/application/resume-work-item";
import type { RunDesign } from "@/server/domain/design";
import type { RunRequirements } from "@/server/domain/requirements";
import type { RunResult } from "@/server/domain/run";
import type { WorkItem, WorkItemStatus } from "@/server/domain/work-item";

const NOW = new Date("2026-12-04T09:00:00.000Z");
const EARLIER = new Date("2026-12-04T08:00:00.000Z");

const ITEM: WorkItem = {
  id: "item-1",
  source: "ui",
  number: 12,
  title: "Add search",
  kind: "feature",
  description: "",
  productId: null,
  repository: null,
  status: "paused",
  createdAt: NOW,
  updatedAt: NOW,
  position: 0,
  effectiveProductId: null,
};

const RUN: Run = {
  extensionRepository: null,
  extensionSha: null,
  id: "run-1",
  workItemId: "item-1",
  attempt: 1,
  repository: "acme/web",
  branch: "feature/afk-12",
  startedAt: EARLIER,
  startSha: "a".repeat(40),
  phase: "implementing",
  fixCount: 0,
  result: "paused",
  failureKind: null,
  failureDetail: null,
  failedCheck: null,
  finishedAt: null,
  activeMs: 0,
  costUsd: 0,
  sessionId: "session-1",
  prNumber: null,
  prUrl: null,
  extensions: null,
  pauseReason: "user",
  pausedAt: EARLIER,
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

const DIGEST = "d".repeat(64);

const DESIGN: RunDesign = {
  runId: "run-1",
  summary: "Add search",
  approach: "Add a search box",
  files: [],
  openQuestions: [],
  digest: DIGEST,
  costUsd: 0,
  activeMs: 0,
  createdAt: EARLIER,
  approvedAt: null,
  approvedDigest: null,
  approvedEntry: null,
};

const REQUIREMENTS: RunRequirements = {
  runId: "run-1",
  summary: "Readers can search the posts by title",
  acceptanceCriteria: ["Typing narrows the list to matching titles"],
  constraints: [],
  outOfScope: [],
  openQuestions: [],
  digest: DIGEST,
  costUsd: 0,
  activeMs: 0,
  createdAt: EARLIER,
  approvedAt: null,
  approvedDigest: null,
  approvedEntry: null,
};

type Options = {
  /** null なら、タスクはない。 */
  status?: WorkItemStatus | null;
  /** null なら、実行はない。 */
  runResult?: RunResult | null;
  requestedAt?: Date | null;
  /** 実行の一時停止の理由。省くと、利用者が止めた一時停止。 */
  pauseReason?: Run["pauseReason"];
  /** 実行の設計。省くと、承認していない設計。null なら、設計の記録はない。 */
  design?: Partial<RunDesign> | null;
  /** 実行の要件。省くと、承認していない要件。null なら、要件の記録はない。 */
  requirements?: Partial<RunRequirements> | null;
  /** 止めたコミット。 */
  heldSha?: string | null;
  /** 人が「承認して進める」を押したコミット。 */
  pushAllowedSha?: string | null;
};

function setUp(options: Options = {}) {
  const updates: [string, RunChanges][] = [];
  const nudges = { count: 0 };
  const resume = createResumeWorkItem({
    workItems: {
      findById: () =>
        options.status === null
          ? undefined
          : { ...ITEM, status: options.status ?? "paused" },
    },
    runs: {
      listByWorkItem: () =>
        options.runResult === null
          ? []
          : [
              {
                ...RUN,
                result: options.runResult ?? "paused",
                resumeRequestedAt: options.requestedAt ?? null,
                pauseReason: options.pauseReason ?? "user",
                heldSha: options.heldSha ?? null,
                pushAllowedSha: options.pushAllowedSha ?? null,
              },
            ],
      update: (id, changes) => {
        updates.push([id, changes]);
        return true;
      },
    },
    runDesigns: {
      findByRun: () =>
        options.design === null ? undefined : { ...DESIGN, ...options.design },
    },
    runRequirements: {
      findByRun: () =>
        options.requirements === null
          ? undefined
          : { ...REQUIREMENTS, ...options.requirements },
    },
    clock: { now: () => NOW },
    onMayStart: () => {
      nudges.count += 1;
    },
  });
  return { resume, updates, nudges };
}

describe("createResumeWorkItem", () => {
  test("records the request on the run", () => {
    const { resume, updates } = setUp();

    resume("item-1");

    expect(updates).toEqual([["run-1", { resumeRequestedAt: NOW }]]);
  });

  test("keeps an earlier request", () => {
    const { resume, updates } = setUp({ requestedAt: EARLIER });

    resume("item-1");

    expect(updates).toEqual([]);
  });

  test("asks the factory to check for a start", () => {
    const { resume, nudges } = setUp();

    resume("item-1");

    expect(nudges.count).toBe(1);
  });

  test("succeeds", () => {
    expect(setUp().resume("item-1")).toEqual({ ok: true });
  });

  // CI のファイルの変更で止めた実行は、人が承認したときだけ、「再開」を受け付ける。承認がないのに時刻を書くと、画面が承認したと言ってしまう。
  test("refuses to resume a run paused for ci_files_changed that nobody approved", () => {
    const { resume, updates } = setUp({ pauseReason: "ci_files_changed" });

    expect([resume("item-1"), updates]).toEqual([
      { ok: false, reason: "not_resumable" },
      [],
    ]);
  });

  test("refuses to resume a run paused for ci_files_changed that was approved for another commit", () => {
    const { resume } = setUp({
      pauseReason: "ci_files_changed",
      heldSha: "b".repeat(40),
      pushAllowedSha: "c".repeat(40),
    });

    expect(resume("item-1")).toEqual({ ok: false, reason: "not_resumable" });
  });

  test("accepts the request of a run paused for ci_files_changed that was approved", () => {
    const { resume, updates } = setUp({
      pauseReason: "ci_files_changed",
      heldSha: "b".repeat(40),
      pushAllowedSha: "b".repeat(40),
    });

    expect([resume("item-1"), updates]).toEqual([
      { ok: true },
      [["run-1", { resumeRequestedAt: NOW }]],
    ]);
  });

  test("accepts the request of a run paused for an approved design", () => {
    const { resume, updates } = setUp({
      pauseReason: "design_review",
      design: { approvedAt: NOW, approvedDigest: DIGEST },
    });

    expect([resume("item-1"), updates]).toEqual([
      { ok: true },
      [["run-1", { resumeRequestedAt: NOW }]],
    ]);
  });

  // 承認のない設計の門は、「再開」で何も変えない。承認の節が消えたり、確認待ちの数から外れたりしないため。
  test.each<[string, Options]>([
    ["a design nobody approved", { design: {} }],
    [
      "a design that changed after the approval",
      { design: { approvedDigest: "e".repeat(64) } },
    ],
    ["no design", { design: null }],
  ])("refuses to resume a design gate with %s", (_case, options) => {
    expect(
      setUp({ pauseReason: "design_review", ...options }).resume("item-1"),
    ).toEqual({ ok: false, reason: "not_resumable" });
  });

  test("accepts the request of a run paused for approved requirements", () => {
    const { resume, updates } = setUp({
      pauseReason: "requirements_review",
      requirements: { approvedAt: NOW, approvedDigest: DIGEST },
    });

    expect([resume("item-1"), updates]).toEqual([
      { ok: true },
      [["run-1", { resumeRequestedAt: NOW }]],
    ]);
  });

  // 承認のない要件の門も、設計の門と同じに、「再開」で何も変えない。
  test.each<[string, Options]>([
    ["requirements nobody approved", { requirements: {} }],
    [
      "requirements that changed after the approval",
      { requirements: { approvedDigest: "e".repeat(64) } },
    ],
    ["no requirements", { requirements: null }],
  ])("refuses to resume a requirements gate with %s", (_case, options) => {
    expect(
      setUp({ pauseReason: "requirements_review", ...options }).resume(
        "item-1",
      ),
    ).toEqual({ ok: false, reason: "not_resumable" });
  });

  test("writes nothing and asks for no start when it refuses a design gate", () => {
    const { resume, updates, nudges } = setUp({ pauseReason: "design_review" });

    resume("item-1");

    expect([updates, nudges.count]).toEqual([[], 0]);
  });

  test("answers not found for a missing item", () => {
    expect(setUp({ status: null }).resume("item-1")).toEqual({
      ok: false,
      reason: "not_found",
    });
  });

  test.each<[string, Options]>([
    ["an item that is not paused", { status: "running" }],
    [
      "an item that waits for input",
      { status: "awaiting_input", runResult: "failed" },
    ],
    ["no run", { runResult: null }],
    ["a run that is not paused", { runResult: "canceled" }],
  ])("refuses to resume (%s)", (_case, options) => {
    expect(setUp(options).resume("item-1")).toEqual({
      ok: false,
      reason: "not_resumable",
    });
  });

  test("does not ask for a start when it refuses", () => {
    const { resume, nudges } = setUp({ status: "running" });

    resume("item-1");

    expect(nudges.count).toBe(0);
  });
});
