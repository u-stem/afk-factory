import { describe, expect, test } from "bun:test";

import type { CiCheckOutcome } from "@/server/application/check-ci-exposure";
import type { PushTargetOutcome } from "@/server/application/check-push-target";
import type {
  LeakScanResult,
  LeakTextInput,
} from "@/server/application/ports/leak-scanner";
import { createPublishPreparation } from "@/server/application/publish-preparation";
import { createRunControl, RunStopped } from "@/server/application/run-control";
import type { PublishOutcome } from "@/server/application/verify-preparation";
import type { ApprovedConfig, ConfigDraft } from "@/server/domain/config-draft";
import {
  type CommitLeakFinding,
  leakFoundDetail,
  prTextLeakDetail,
  type PrTextLeakFinding,
} from "@/server/domain/leak-findings";
import { preparationPrBody } from "@/server/domain/preparation-pr";
import type { VerificationRecord } from "@/server/domain/preparation-verification";
import {
  newAttempt,
  type Preparation,
} from "@/server/domain/repository-preparation";

const NOW = new Date("2026-12-07T09:00:00.000Z");
const VERIFIED_SHA = "c".repeat(40);
const COMMIT_SHA = "e".repeat(40);
const WORKTREE = "/runs/prep-p1/worktree";

const DRAFT: ConfigDraft = {
  setup: [],
  checks: [
    { name: "test", run: "bun test", source: null, reason: "runs the tests" },
  ],
  prTemplate: null,
  protectedPaths: [],
  excluded: [],
  removedChecks: [],
  reviewPoints: [],
  claudeMd: null,
};

const APPROVAL: ApprovedConfig = {
  setup: [],
  checks: [{ name: "test", run: "bun test" }],
  prTemplate: null,
  protectedPaths: [],
};

const VERIFICATION: VerificationRecord = {
  commands: [{ phase: "checks", name: "test", run: "bun test", ok: true }],
  claudeMd: { kind: "none" },
};

const PREPARATION: Preparation = {
  ...newAttempt({
    id: "p1",
    repository: { githubId: "R_1", fullName: "acme/web" },
    trigger: "auto",
    baseSha: "b".repeat(40),
    now: NOW,
  }),
  state: "verifying",
  draft: DRAFT,
  approval: APPROVAL,
  verifiedSha: VERIFIED_SHA,
  commitSha: COMMIT_SHA,
  verification: VERIFICATION,
};

// 確かめたリポジトリ。名前と ID は、試みと同じ。
const TARGET = {
  fullName: "acme/web",
  githubId: "R_1",
  productIds: ["store", "docs"],
} as const;

const CONFIRMED: PushTargetOutcome = { kind: "confirmed", target: TARGET };

const FILE_FINDING: CommitLeakFinding = {
  kind: "file",
  rule: "aws-access-token",
  file: ".afk-factory/config.json",
  line: 3,
  commit: COMMIT_SHA,
};

const TEXT_FINDING: PrTextLeakFinding = {
  kind: "pr_text",
  rule: "github-pat",
  field: "body",
  line: 5,
};

type CiTarget = {
  readonly productId: string | null;
  readonly fullName: string;
  readonly githubId: string | null;
};

type Options = {
  readonly preparation?: Preparation;
  readonly scan?: LeakScanResult<CommitLeakFinding>;
  readonly scanText?: LeakScanResult<PrTextLeakFinding>;
  /** 1回目のリポジトリの確かめの答え。省くと `CONFIRMED`。 */
  readonly target?: PushTargetOutcome;
  /** push の直前の、2回目の確かめの答え。省くと、1回目と同じ。 */
  readonly again?: PushTargetOutcome;
  /** 製品の ID ごとの CI の答え。省くと `clear`。 */
  readonly ci?: Readonly<Record<string, CiCheckOutcome>>;
  /** 使われているブランチ。 */
  readonly taken?: readonly string[];
  readonly push?: { readonly ok: boolean; readonly detail: string };
  readonly create?:
    | { ok: true; number: number; url: string; reused: boolean }
    | { ok: false; detail: string };
  /** 指定した手順の中で、止める合図を出す。 */
  readonly stopDuring?:
    "target" | "scan" | "ci" | "branch" | "scanText" | "again";
};

function setUp(options: Options = {}) {
  const calls: string[] = [];
  const ciTargets: CiTarget[] = [];
  const targetChecks: { preparation: Preparation; stop: unknown }[] = [];
  const texts: Omit<LeakTextInput, "signal">[] = [];
  const pushes: unknown[] = [];
  const creates: unknown[] = [];
  const control = createRunControl();
  const stop = control.begin("p1");
  const halt = (step: Options["stopDuring"]) => {
    if (options.stopDuring === step) control.stop("p1");
  };
  const publish = createPublishPreparation({
    checkPushTarget: async (checked, checkedStop) => {
      targetChecks.push({ preparation: checked, stop: checkedStop });
      const first = targetChecks.length === 1;
      calls.push(first ? "target" : "target again");
      halt(first ? "target" : "again");
      return (
        (first ? options.target : (options.again ?? options.target)) ??
        CONFIRMED
      );
    },
    leaks: {
      scan: async (input) => {
        calls.push(`scan ${input.fullName} ${input.from} ${input.to}`);
        halt("scan");
        return options.scan ?? { kind: "clean" };
      },
      scanText: async ({ title, body }) => {
        calls.push("scanText");
        texts.push({ title, body });
        halt("scanText");
        return options.scanText ?? { kind: "clean" };
      },
    },
    checkCiExposure: async (target) => {
      calls.push(`ci ${target.productId}`);
      ciTargets.push(target);
      halt("ci");
      return (
        options.ci?.[target.productId ?? "none"] ?? {
          kind: "clear",
        }
      );
    },
    git: {
      branchTaken: async (fullName, branch) => {
        calls.push(`branchTaken ${fullName} ${branch}`);
        halt("branch");
        return (options.taken ?? []).includes(branch);
      },
    },
    gitTurn: async (task) => {
      calls.push("turn");
      return task();
    },
    pullRequests: {
      push: async (input) => {
        calls.push(`push critical=${!control.canStop("p1")}`);
        pushes.push(input);
        return options.push ?? { ok: true, detail: "" };
      },
      create: async (input) => {
        calls.push("create");
        creates.push(input);
        return (
          options.create ?? {
            ok: true,
            number: 7,
            url: "https://github.com/acme/web/pull/7",
            reused: false,
          }
        );
      },
    },
  });
  const run = () =>
    publish({
      preparation: options.preparation ?? PREPARATION,
      worktree: WORKTREE,
      defaultBranch: "main",
      stop,
    });
  return {
    run,
    calls,
    targetChecks,
    ciTargets,
    texts,
    pushes,
    creates,
    stop,
  };
}

// 投げた値を返す。投げなければ undefined。
async function thrown(promise: Promise<unknown>): Promise<unknown> {
  return promise.then(
    () => undefined,
    (error: unknown) => error,
  );
}

const EXPECTED_TITLE = ".afk-factory/config.json を足す";

const EXPECTED_BODY = preparationPrBody({
  draft: DRAFT,
  approval: APPROVAL,
  verification: VERIFICATION,
});

describe("createPublishPreparation", () => {
  test("publishes the commit as a pull request", async () => {
    const { run } = setUp();
    expect(await run()).toEqual({
      kind: "published",
      branch: "chore/afk-config",
      prNumber: 7,
      prUrl: "https://github.com/acme/web/pull/7",
    });
  });

  test("runs the steps in order", async () => {
    const { run, calls } = setUp();
    await run();
    expect(calls).toEqual([
      "target",
      `scan acme/web ${VERIFIED_SHA} ${COMMIT_SHA}`,
      "ci store",
      "ci docs",
      "turn",
      "branchTaken acme/web chore/afk-config",
      "scanText",
      "target again",
      "push critical=true",
      "create",
    ]);
  });

  test.each<[string, Options, string[]]>([
    [
      "the repository is refused",
      {
        target: {
          kind: "refused",
          reason: "access_no_push",
          detail: null,
        },
      },
      ["target"],
    ],
    [
      "the commit scan finds a secret",
      { scan: { kind: "found", findings: [FILE_FINDING] } },
      ["target", `scan acme/web ${VERIFIED_SHA} ${COMMIT_SHA}`],
    ],
    [
      "the commit scan fails",
      { scan: { kind: "failed", detail: "gitleaks exited with 2" } },
      ["target", `scan acme/web ${VERIFIED_SHA} ${COMMIT_SHA}`],
    ],
    [
      "the CI is blocked",
      { ci: { store: { kind: "needs_decision", repositoryId: "r1" } } },
      ["target", `scan acme/web ${VERIFIED_SHA} ${COMMIT_SHA}`, "ci store"],
    ],
    [
      "the text scan finds a secret",
      { scanText: { kind: "found", findings: [TEXT_FINDING] } },
      [
        "target",
        `scan acme/web ${VERIFIED_SHA} ${COMMIT_SHA}`,
        "ci store",
        "ci docs",
        "turn",
        "branchTaken acme/web chore/afk-config",
        "scanText",
      ],
    ],
    [
      "the second check of the repository refuses",
      {
        again: { kind: "refused", reason: "access_renamed", detail: null },
      },
      [
        "target",
        `scan acme/web ${VERIFIED_SHA} ${COMMIT_SHA}`,
        "ci store",
        "ci docs",
        "turn",
        "branchTaken acme/web chore/afk-config",
        "scanText",
        "target again",
      ],
    ],
    [
      "the push fails",
      { push: { ok: false, detail: "rejected" } },
      [
        "target",
        `scan acme/web ${VERIFIED_SHA} ${COMMIT_SHA}`,
        "ci store",
        "ci docs",
        "turn",
        "branchTaken acme/web chore/afk-config",
        "scanText",
        "target again",
        "push critical=true",
      ],
    ],
  ])("goes no further when %s", async (_case, options, expected) => {
    const { run, calls } = setUp(options);
    await run();
    expect(calls).toEqual(expected);
  });

  test.each<[string, Options]>([
    [
      "the commit scan",
      { stopDuring: "scan", scan: { kind: "failed", detail: "aborted" } },
    ],
    [
      "the text scan",
      {
        stopDuring: "scanText",
        scanText: { kind: "failed", detail: "aborted" },
      },
    ],
  ])(
    "reports a stop rather than a failed scan when stopped during %s",
    async (_case, options) => {
      const { run } = setUp(options);
      expect(await thrown(run())).toBeInstanceOf(RunStopped);
    },
  );

  test.each<[string, LeakScanResult<CommitLeakFinding>, PublishOutcome]>([
    [
      "found",
      { kind: "found", findings: [FILE_FINDING] },
      {
        kind: "failed",
        reason: "leak_found",
        detail: leakFoundDetail([FILE_FINDING], 7, { agentRetry: false }),
        branch: null,
      },
    ],
    [
      "failed",
      { kind: "failed", detail: "gitleaks exited with 2" },
      {
        kind: "failed",
        reason: "leak_scan_failed",
        detail: "gitleaks exited with 2",
        branch: null,
      },
    ],
  ])("fails when the commit scan %s", async (_case, scan, outcome) => {
    const { run } = setUp({ scan });
    expect(await run()).toEqual(outcome);
  });

  test("does not say that the agent writes new commits on a retry", async () => {
    const { run } = setUp({
      scan: {
        kind: "found",
        findings: [{ kind: "header", rule: "github-pat", commit: COMMIT_SHA }],
      },
    });

    const outcome = await run();

    expect(
      outcome.kind === "failed" ? outcome.detail?.split("\n").at(-1) : null,
    ).toBe(
      "findings in commit messages cannot be allowed through .gitleaksignore",
    );
  });

  test("pushes nothing when the commit scan finds a secret", async () => {
    const { run, pushes } = setUp({
      scan: { kind: "found", findings: [FILE_FINDING] },
    });
    await run();
    expect(pushes).toEqual([]);
  });

  test("checks the repository of the attempt with the stop signal of the flow", async () => {
    const { run, targetChecks, stop } = setUp();
    await run();
    expect(targetChecks[0]).toEqual({ preparation: PREPARATION, stop });
  });

  test.each<[string, PushTargetOutcome, PublishOutcome]>([
    [
      "the repository is refused",
      { kind: "refused", reason: "access_no_push", detail: null },
      { kind: "failed", reason: "access_no_push", detail: null, branch: null },
    ],
    [
      "the repository cannot be checked",
      { kind: "refused", reason: "access_unchecked", detail: "gh_network" },
      {
        kind: "failed",
        reason: "access_unchecked",
        detail: "gh_network",
        branch: null,
      },
    ],
  ])("fails when %s", async (_case, target, outcome) => {
    const { run } = setUp({ target });
    expect(await run()).toEqual(outcome);
  });

  test("scans nothing and pushes nothing when the repository is refused", async () => {
    const { run, pushes, calls } = setUp({
      target: { kind: "refused", reason: "access_archived", detail: null },
    });
    await run();
    expect([pushes, calls.some((call) => call.startsWith("scan"))]).toEqual([
      [],
      false,
    ]);
  });

  test("checks the repository again just before the push", async () => {
    const { run, targetChecks } = setUp();
    await run();
    expect(targetChecks).toHaveLength(2);
  });

  test.each<[string, PushTargetOutcome, PublishOutcome]>([
    [
      "refuses",
      { kind: "refused", reason: "access_unchecked", detail: "gh_timeout" },
      {
        kind: "failed",
        reason: "access_unchecked",
        detail: "gh_timeout",
        branch: null,
      },
    ],
    [
      "answers another name",
      {
        kind: "confirmed",
        target: { ...TARGET, fullName: "acme/other" },
      },
      { kind: "failed", reason: "access_renamed", detail: null, branch: null },
    ],
    [
      "answers another ID",
      { kind: "confirmed", target: { ...TARGET, githubId: "R_9" } },
      { kind: "failed", reason: "access_renamed", detail: null, branch: null },
    ],
    [
      "answers a product that was not checked before",
      {
        kind: "confirmed",
        target: { ...TARGET, productIds: ["store", "docs", "blog"] },
      },
      { kind: "failed", reason: "access_renamed", detail: null, branch: null },
    ],
    [
      "answers fewer products",
      { kind: "confirmed", target: { ...TARGET, productIds: ["store"] } },
      { kind: "failed", reason: "access_renamed", detail: null, branch: null },
    ],
    [
      "answers another product in the same place",
      {
        kind: "confirmed",
        target: { ...TARGET, productIds: ["store", "blog"] },
      },
      { kind: "failed", reason: "access_renamed", detail: null, branch: null },
    ],
  ])("fails when the second check %s", async (_case, again, outcome) => {
    const { run } = setUp({ again });
    expect(await run()).toEqual(outcome);
  });

  test("pushes nothing and opens no pull request when the second check fails", async () => {
    const { run, pushes, creates } = setUp({
      again: { kind: "refused", reason: "access_renamed", detail: null },
    });
    await run();
    expect([pushes, creates]).toEqual([[], []]);
  });

  test("checks the CI of the confirmed repository in every live product that registers it", async () => {
    const { run, ciTargets } = setUp({
      target: {
        kind: "confirmed",
        target: { ...TARGET, fullName: "acme/web-renamed" },
      },
      again: {
        kind: "confirmed",
        target: { ...TARGET, fullName: "acme/web-renamed" },
      },
    });
    await run();
    expect(ciTargets).toEqual([
      { productId: "store", fullName: "acme/web-renamed", githubId: "R_1" },
      { productId: "docs", fullName: "acme/web-renamed", githubId: "R_1" },
    ]);
  });

  test("checks the CI without a product when no live product registers the repository", async () => {
    const { run, ciTargets } = setUp({
      target: { kind: "confirmed", target: { ...TARGET, productIds: [null] } },
    });
    await run();
    expect(ciTargets).toEqual([
      { productId: null, fullName: "acme/web", githubId: "R_1" },
    ]);
  });

  test.each<[string, CiCheckOutcome, string | null]>([
    ["needs a decision", { kind: "needs_decision", repositoryId: "r3" }, null],
    [
      "cannot be checked",
      { kind: "failed", failure: "gh_network" },
      "could not check the CI: gh_network",
    ],
  ])("fails when the CI %s", async (_case, answer, detail) => {
    const { run } = setUp({ ci: { docs: answer } });
    expect(await run()).toEqual({
      kind: "failed",
      reason: "ci_blocked",
      detail,
      branch: null,
    });
  });

  test("stops checking the CI at the first product that is not clear", async () => {
    const { run, ciTargets } = setUp({
      ci: { store: { kind: "needs_decision", repositoryId: "r1" } },
    });
    await run();
    expect(ciTargets.map((target) => target.productId)).toEqual(["store"]);
  });

  test("pushes nothing when the CI is blocked", async () => {
    const { run, pushes } = setUp({
      ci: { store: { kind: "needs_decision", repositoryId: "r1" } },
    });
    await run();
    expect(pushes).toEqual([]);
  });

  test("picks the first free branch", async () => {
    const { run } = setUp({
      taken: ["chore/afk-config", "chore/afk-config-2"],
    });
    expect(await run()).toMatchObject({ branch: "chore/afk-config-3" });
  });

  test("pushes to the branch of the attempt when it has one", async () => {
    const { run, pushes } = setUp({
      preparation: { ...PREPARATION, branch: "chore/afk-config-2" },
      taken: ["chore/afk-config", "chore/afk-config-2"],
    });
    await run();
    expect(pushes).toMatchObject([{ branch: "chore/afk-config-2" }]);
  });

  test("does not look for a free branch when the attempt has one", async () => {
    const { run, calls } = setUp({
      preparation: { ...PREPARATION, branch: "chore/afk-config-2" },
    });
    await run();
    expect(calls.some((call) => call.startsWith("branchTaken"))).toBe(false);
  });

  test("scans the fixed title and the built body", async () => {
    const { run, texts } = setUp();
    await run();
    expect(texts).toEqual([{ title: EXPECTED_TITLE, body: EXPECTED_BODY }]);
  });

  test("names both files in the title when the CLAUDE.md was added", async () => {
    const { run, texts } = setUp({
      preparation: {
        ...PREPARATION,
        verification: { ...VERIFICATION, claudeMd: { kind: "added" } },
      },
    });
    await run();
    expect(texts.map(({ title }) => title)).toEqual([
      ".afk-factory/config.json と CLAUDE.md を足す",
    ]);
  });

  test("builds the body from the stored CLAUDE.md outcome", async () => {
    const verification: VerificationRecord = {
      ...VERIFICATION,
      claudeMd: { kind: "exists", path: "AGENTS.md" },
    };
    const { run, texts } = setUp({
      preparation: { ...PREPARATION, verification },
    });
    await run();
    expect(texts.map(({ body }) => body)).toEqual([
      preparationPrBody({ draft: DRAFT, approval: APPROVAL, verification }),
    ]);
  });

  test.each<[string, LeakScanResult<PrTextLeakFinding>, PublishOutcome]>([
    [
      "found",
      { kind: "found", findings: [TEXT_FINDING] },
      {
        kind: "failed",
        reason: "text_leak",
        detail: prTextLeakDetail([TEXT_FINDING], { agentRetry: false }),
        branch: null,
      },
    ],
    [
      "failed",
      { kind: "failed", detail: "gitleaks timed out" },
      {
        kind: "failed",
        reason: "leak_scan_failed",
        detail: "gitleaks timed out",
        branch: null,
      },
    ],
  ])("fails when the text scan %s", async (_case, scanText, outcome) => {
    const { run } = setUp({ scanText });
    expect(await run()).toEqual(outcome);
  });

  test("does not say that the agent writes the pull request text again on a retry", async () => {
    const { run } = setUp({
      scanText: { kind: "found", findings: [TEXT_FINDING] },
    });

    const outcome = await run();

    expect(
      outcome.kind === "failed" ? outcome.detail?.split("\n").at(-1) : null,
    ).toBe("the pull request text cannot be allowed through .gitleaksignore");
  });

  test("pushes nothing when the text scan finds a secret", async () => {
    const { run, pushes } = setUp({
      scanText: { kind: "found", findings: [TEXT_FINDING] },
    });
    await run();
    expect(pushes).toEqual([]);
  });

  describe("when the confirmed name differs from the name of the attempt", () => {
    const RENAMED_TARGET: PushTargetOutcome = {
      kind: "confirmed",
      target: { ...TARGET, fullName: "acme/web-renamed" },
    };

    test("pushes to the confirmed name", async () => {
      const { run, pushes } = setUp({ target: RENAMED_TARGET });
      await run();
      expect(pushes).toMatchObject([{ fullName: "acme/web-renamed" }]);
    });

    test("opens the pull request in the confirmed name", async () => {
      const { run, creates } = setUp({ target: RENAMED_TARGET });
      await run();
      expect(creates).toMatchObject([{ fullName: "acme/web-renamed" }]);
    });

    test("scans the clone of the attempt", async () => {
      const { run, calls } = setUp({ target: RENAMED_TARGET });
      await run();
      expect(calls).toContain(`scan acme/web ${VERIFIED_SHA} ${COMMIT_SHA}`);
    });
  });

  test("pushes the commit to the branch from the worktree", async () => {
    const { run, pushes } = setUp();
    await run();
    expect(pushes).toEqual([
      {
        fullName: "acme/web",
        worktree: WORKTREE,
        branch: "chore/afk-config",
        sha: COMMIT_SHA,
      },
    ]);
  });

  test("fails when the push fails", async () => {
    const { run } = setUp({ push: { ok: false, detail: "rejected" } });
    expect(await run()).toEqual({
      kind: "failed",
      reason: "push_failed",
      detail: "rejected",
      branch: null,
    });
  });

  test("opens no pull request when the push fails", async () => {
    const { run, creates } = setUp({ push: { ok: false, detail: "x" } });
    await run();
    expect(creates).toEqual([]);
  });

  test("opens the pull request against the default branch", async () => {
    const { run, creates } = setUp();
    await run();
    expect(creates).toEqual([
      {
        fullName: "acme/web",
        head: "chore/afk-config",
        sha: COMMIT_SHA,
        base: "main",
        title: EXPECTED_TITLE,
        body: EXPECTED_BODY,
      },
    ]);
  });

  test("fails when the pull request cannot be opened", async () => {
    const { run } = setUp({ create: { ok: false, detail: "HTTP 422" } });
    expect(await run()).toEqual({
      kind: "failed",
      reason: "pr_failed",
      detail: "HTTP 422",
      branch: "chore/afk-config",
    });
  });

  test("publishes a pull request that was already open on the branch", async () => {
    const { run } = setUp({
      create: { ok: true, number: 9, url: "https://x/9", reused: true },
    });
    expect(await run()).toEqual({
      kind: "published",
      branch: "chore/afk-config",
      prNumber: 9,
      prUrl: "https://x/9",
    });
  });

  test.each(["target", "scan", "ci", "branch", "scanText", "again"] as const)(
    "stops after a stop signal during %s",
    async (step) => {
      const { run } = setUp({ stopDuring: step });
      expect(await thrown(run())).toBeInstanceOf(RunStopped);
    },
  );

  test.each(["target", "scan", "ci", "branch", "scanText", "again"] as const)(
    "pushes nothing after a stop signal during %s",
    async (step) => {
      const { run, pushes } = setUp({ stopDuring: step });
      await run().catch(() => undefined);
      expect(pushes).toEqual([]);
    },
  );

  test.each([
    ["verified commit", { verifiedSha: null }],
    ["commit", { commitSha: null }],
    ["approval", { approval: null }],
    ["draft", { draft: null }],
    ["verification", { verification: null }],
  ] as const)("throws when the attempt has no %s", async (_case, change) => {
    const { run } = setUp({ preparation: { ...PREPARATION, ...change } });
    expect(await thrown(run())).toHaveProperty(
      "message",
      expect.stringContaining("The attempt to publish has no"),
    );
  });
});
